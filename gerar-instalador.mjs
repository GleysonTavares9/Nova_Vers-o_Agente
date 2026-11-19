// Gera o instalador do Windows isoladamente (sem precisar do configurar-tudo.cmd completo).
// Uso: node gerar-instalador.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBrand } from "./marca.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = path.join(DIR, "config.json");

// Cria config.json mínimo se não existir
if (!fs.existsSync(CONFIG)) {
  fs.writeFileSync(CONFIG, JSON.stringify({ license: { installedAt: Date.now() } }, null, 2));
  console.log("config.json criado (mínimo).");
}

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CONFIG, "utf8")); } catch {}
const saveConfig = () => fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));
const version = (fs.readFileSync(path.join(DIR, "servidor.mjs"), "utf8").match(/const VERSION = "([^"]+)"/) || [])[1] || "1.0.0";

// Antes de montar: confere (e prepara, se faltar) o motor, o plugin do WhatsApp e os arquivos. Pacote incompleto não sai.
{
  const { spawnSync } = await import("node:child_process");
  console.log("\n== Conferindo o pacote antes de gerar ==");
  const pr = spawnSync(process.execPath, [path.join(DIR, "preparar-motor.mjs")], { stdio: "inherit", cwd: DIR });
  if (pr.status !== 0) { console.log("[!!] Instalador NÃO gerado: o pacote está incompleto (veja acima)."); process.exit(1); }
}
// Ajudante do "Acesso com o PC bloqueado": compila AQUI (no PC de quem gera a versão) e manda pronto para o cliente.
// Compilar no PC do cliente (PowerShell chamando o csc) é o tipo de coisa que antivírus estranham.
{
  const { spawnSync } = await import("node:child_process");
  const src = path.join(DIR, "central-acesso.cs"), exe = path.join(DIR, "CentralAcesso.exe"), verArq = path.join(DIR, "CentralAcesso.versao");
  const ver = (fs.readFileSync(src, "utf8").match(/VERSAO\s*=\s*"([^"]+)"/) || [])[1] || "";
  console.log("\n== Ajudante do PC bloqueado (CentralAcesso.exe) versão " + (ver || "?") + " ==");
  if (process.platform === "win32") {
    const win = process.env.WINDIR || "C:\\Windows";
    const csc = [path.join(win, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), path.join(win, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe")].find((f) => fs.existsSync(f));
    if (!csc) { console.log("[!!] Compilador do .NET Framework 4 não encontrado. Instalador NÃO gerado."); process.exit(1); }
    const tmp = path.join(DIR, "tmp", "CentralAcesso-novo.exe"); fs.mkdirSync(path.dirname(tmp), { recursive: true }); fs.rmSync(tmp, { force: true });
    const r = spawnSync(csc, ["/nologo", "/optimize+", "/target:exe", "/platform:anycpu", "/out:" + tmp, "/r:System.ServiceProcess.dll", "/r:System.Drawing.dll", src], { encoding: "utf8" });
    if (!fs.existsSync(tmp)) { console.log("[!!] Falha ao compilar o ajudante:\n" + (r.stdout || "") + (r.stderr || "")); process.exit(1); }
    fs.copyFileSync(tmp, exe); fs.rmSync(tmp, { force: true });
    // Assinatura opcional: se existir "assinar.cmd" na pasta do projeto, ele é chamado com o caminho do .exe
    // (ex.: signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f certificado.pfx /p SENHA %1).
    const assinar = path.join(DIR, "assinar.cmd");
    if (fs.existsSync(assinar)) {
      const a = spawnSync("cmd.exe", ["/c", assinar, exe], { encoding: "utf8", windowsHide: true });
      console.log(a.status === 0 ? "   Assinado." : "[!!] assinar.cmd falhou: " + String(a.stdout || a.stderr).trim().split("\n").pop());
      if (a.status !== 0) process.exit(1);
    } else console.log("   (sem assinar.cmd: o .exe vai sem assinatura digital)");
    fs.writeFileSync(verArq, ver);
    console.log("   Compilado: " + exe);
  } else if (!fs.existsSync(exe) || (fs.existsSync(verArq) ? fs.readFileSync(verArq, "utf8").trim() : "") !== ver) {
    console.log("[!!] Gere o instalador no Windows: o CentralAcesso.exe precisa ser compilado na versão " + ver + "."); process.exit(1);
  }
}
const brand = createBrand({ dir: DIR, cfg, saveConfig, version });

console.log("\n== Gerando instalador do Windows ==");
console.log("   Versão:", version);
console.log("   App:", brand.appName() || "Central de Agentes");
console.log("   Node:", process.execPath);
console.log("");

let st = brand.buildNow();
console.log("Estado inicial:", st.state, "-", st.detail);

// Aguarda conclusão (polling a cada 2s por até 5 minutos)
let dots = 0;
await new Promise((resolve) => {
  const timer = setInterval(() => {
    st = brand.buildStatus();
    if (dots++ % 30 === 0) console.log(" ...", st.detail || st.state);
    if (st.state === "done" || st.state === "error") {
      clearInterval(timer);
      resolve();
    }
    // Se ainda instando Inno Setup, dá mais tempo
  }, 2000);
  setTimeout(() => { clearInterval(timer); resolve(); }, 45 * 60000); // instalador grande: a compressão pode levar 20+ minutos
});

console.log("");
if (st.state === "done") {
  console.log("[OK] Instalador gerado com sucesso!");
  console.log("     Arquivo:", st.file);
  const size = fs.existsSync(st.file) ? (fs.statSync(st.file).size / 1048576).toFixed(1) + " MB" : "?";
  console.log("     Tamanho:", size);
  console.log("");
  console.log("Abra a pasta instaladores para encontrar o .exe.");
} else {
  console.log("[!!] Falhou:", st.detail || st.state);
  if (st.log) {
    console.log("\n--- Log do compilador ---");
    console.log(st.log.split("\n").slice(-20).join("\n"));
  }
  process.exitCode = 1;
}
// Sai na hora (a marca deixa timers ligados; sem isto a janela ficava parada e a publicação não começava).
process.exit(process.exitCode || 0);
