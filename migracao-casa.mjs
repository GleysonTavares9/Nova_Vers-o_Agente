// Central de Agentes — muda a pasta interna do agente para o nome da Central (motor\casa\.central).
// Roda ao abrir a Central, antes de tudo. Só o que a Central usa vai para a pasta nova:
// área de trabalho (instruções, ferramentas, habilidades), configuração, perfil do navegador e mídias recebidas.
// O resto (dados do agente anterior) vira um arquivo compactado de histórico, alguns minutos depois.
import fs from "node:fs";
import path from "node:path";
import { execSync, execFile } from "node:child_process";

const TEXTO = /\.(md|ps1|psm1|mjs|cjs|js|json|txt|cmd|bat|py|yaml|yml|csv)$/i;

export function caminhosCasa(DATA) {
  const casa = path.join(DATA, "motor", "casa");
  return { casa, antiga: path.join(casa, ".openclaw"), nova: path.join(casa, ".central") };
}

function mover(src, dst, log) {
  if (!fs.existsSync(src) || fs.existsSync(dst)) return false;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try { fs.renameSync(src, dst); return true; }
  catch (e) {
    // algum arquivo preso: copia o que der e deixa o resto para o arquivo de histórico
    try { fs.cpSync(src, dst, { recursive: true, force: false, errorOnExist: false }); log(`pasta interna: copiei ${path.basename(src)} (${e.code || e.message})`); return true; }
    catch (e2) { log(`pasta interna: não consegui mover ${src}: ${e2.message}`); return false; }
  }
}
function trocarNomes(txt) {
  return txt.replace(/\.openclaw(?=[\\/"'])/g, ".central").replace(/openclaw\.json/g, "central.json");
}
function reescreverTextos(dir, log) {
  let n = 0;
  const andar = (d, nivel) => {
    let itens = []; try { itens = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const it of itens) {
      const f = path.join(d, it.name);
      if (it.isDirectory()) { if (nivel < 8 && !/^(node_modules|\.git|temp)$/i.test(it.name)) andar(f, nivel + 1); continue; }
      if (!TEXTO.test(it.name)) continue;
      try {
        if (fs.statSync(f).size > 3_000_000) continue;
        const t = fs.readFileSync(f, "utf8"); const u = trocarNomes(t);
        if (u !== t) { fs.writeFileSync(f, u, "utf8"); n++; }
      } catch {}
    }
  };
  andar(dir, 0);
  if (n) log(`pasta interna: ${n} arquivo(s) de instruções/ferramentas atualizados com o caminho novo`);
}

// Passo rápido (antes de a Central montar os caminhos).
export function migrarCasa(DATA, log = () => {}) {
  const { antiga, nova } = caminhosCasa(DATA);
  if (!fs.existsSync(antiga)) return { feito: false };
  fs.mkdirSync(nova, { recursive: true });
  // o navegador do agente pode estar aberto com o perfil antigo: fecha para poder mover
  if (process.platform === "win32") {
    try { execSync(`powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter \\"name='chrome.exe' or name='msedge.exe'\\" | Where-Object { $_.CommandLine -like '*\\.openclaw\\browser*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`, { windowsHide: true, timeout: 20000, stdio: "ignore" }); } catch {}
  }
  const moveu = [];
  for (const [de, para] of [["workspace", "workspace"], [path.join("browser", "openclaw", "user-data"), "navegador"], ["npm", "npm"], ["media", "midia-anterior"]]) {
    if (mover(path.join(antiga, de), path.join(nova, para), log)) moveu.push(para);
  }
  // configuração (conectores, canais, chaves): copia com o nome novo e caminhos novos
  const cfgA = path.join(antiga, "openclaw.json"), cfgN = path.join(nova, "central.json");
  if (fs.existsSync(cfgA) && !fs.existsSync(cfgN)) { try { fs.writeFileSync(cfgN, trocarNomes(fs.readFileSync(cfgA, "utf8")), "utf8"); moveu.push("central.json"); } catch (e) { log("pasta interna: configuração: " + e.message); } }
  reescreverTextos(path.join(nova, "workspace"), log);
  log("pasta interna da Central pronta (" + (moveu.join(", ") || "nada a mover") + ")");
  return { feito: true };
}

// Passo lento (em segundo plano): guarda o resto da pasta antiga num .zip de histórico e apaga a pasta.
export function arquivarCasaAntiga(DATA, log = () => {}) {
  const { casa, antiga } = caminhosCasa(DATA);
  if (!fs.existsSync(antiga)) return Promise.resolve(false);
  for (const lixo of ["cache", "tmp"]) { try { fs.rmSync(path.join(antiga, lixo), { recursive: true, force: true }); } catch {} }
  const zip = path.join(casa, "historico-anterior.zip"), parcial = zip + ".parcial.zip";
  try { fs.rmSync(parcial, { force: true }); } catch {} // sobra de uma compactação interrompida
  return new Promise((resolve) => {
    const apagar = () => { try { fs.rmSync(antiga, { recursive: true, force: true }); } catch {} const ok = !fs.existsSync(antiga); log(ok ? "pasta interna antiga guardada em historico-anterior.zip e removida" : "pasta interna antiga: alguns arquivos presos ficaram para a próxima abertura"); resolve(ok); };
    if (fs.existsSync(zip) || process.platform !== "win32") return apagar();
    // compacta num arquivo provisório e só dá o nome final quando terminou certo
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `Compress-Archive -Path '${antiga.replace(/'/g, "''")}\\*' -DestinationPath '${parcial.replace(/'/g, "''")}' -CompressionLevel Optimal -Force`], { windowsHide: true, timeout: 30 * 60000 }, (e) => {
      if (e || !fs.existsSync(parcial) || fs.statSync(parcial).size < 1000) {
        // não deu para compactar (algum arquivo preso ou fora do padrão): só troca o nome da pasta, sem apagar nada
        try { fs.rmSync(parcial, { force: true }); } catch {}
        const destino = path.join(casa, "historico-anterior");
        try { if (!fs.existsSync(destino)) { fs.renameSync(antiga, destino); log("pasta interna antiga guardada como historico-anterior (sem compactar)"); return resolve(true); } } catch (e2) { log("pasta interna antiga: " + e2.message); }
        return resolve(false);
      }
      try { fs.renameSync(parcial, zip); } catch (e2) { log("pasta interna antiga: " + e2.message); return resolve(false); }
      apagar();
    });
  });
}
