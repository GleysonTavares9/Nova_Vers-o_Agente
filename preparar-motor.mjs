// Prepara a Central depois de baixar o código do GitHub (ou antes de gerar o instalador):
//  1) confere o Node; 2) instala os componentes da Central (WhatsApp, voz, QR, controle de tela); 3) confere os arquivos do pacote.
// Pode rodar quantas vezes quiser: o que já está pronto é pulado.
// Uso: node preparar-motor.mjs            (prepara e confere)
//      node preparar-motor.mjs --conferir (só confere, sem instalar nada)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const MOTOR = path.join(DIR, "motor");
const ONLY_CHECK = process.argv.includes("--conferir");
const REQUIRED_FILES = ["bootstrap.mjs", "servidor.mjs", "atualizador.mjs", "motor.mjs", "canais.mjs", "remoto.mjs", "navegador.mjs", "cerebro.mjs",
  "marca.mjs", "xlsx.mjs", "index.html", "overlay-desktop.ps1", "native-host.cmd",
  "suporte.mjs", "leitor-planilha.mjs", "conhecimento.mjs", "marca.json", "gerar-instalador.mjs", "publicar-versao.mjs", "motor/package.json", "motor/package-lock.json"];
const REQUIRED_DIRS = [];

const ok = (m) => console.log("  [OK] " + m);
const bad = (m) => console.log("  [!!] " + m);
const info = (m) => console.log("  ... " + m);
let failures = 0;

function findNpm() {
  if (process.platform !== "win32") return "npm";
  for (const c of [path.join(path.dirname(process.execPath), "npm.cmd"), path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs", "npm.cmd"), path.join(process.env.LOCALAPPDATA || "", "Programs", "nodejs", "npm.cmd")]) {
    try { if (fs.existsSync(c)) return c; } catch {}
  }
  return "npm.cmd";
}
function run(cmd, args, opts = {}) {
  let r;
  if (process.platform === "win32" && /\.cmd$/i.test(cmd)) {
    const line = [cmd, ...args].map(x => /[\s"]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x).join(" ");
    r = spawnSync("cmd.exe", ["/d", "/s", "/c", '"' + line + '"'], { stdio: "inherit", windowsHide: true, windowsVerbatimArguments: true, ...opts });
  } else r = spawnSync(cmd, args, { stdio: "inherit", windowsHide: true, ...opts });
  return r.status === 0;
}
console.log("\n== Preparando a Central de Agentes ==\n");

// 1) Node
const v = process.versions.node.split(".").map(Number);
const nodeOk = (v[0] === 24 && (v[1] > 22 || (v[1] === 22 && v[2] >= 1))) || (v[0] === 26 && (v[1] > 12 || (v[1] === 12 && v[2] >= 1))) || v[0] > 26;
if (nodeOk) ok("Node " + process.versions.node);
else { bad(`Node ${process.versions.node}: o motor precisa do Node 24.22.1 ou mais novo (24.x) ou 26.12.1+. Instale em https://nodejs.org e rode de novo.`); failures++; }

// 2) Componentes próprios da Central (WhatsApp, voz, QR code). O agente anterior não vai mais no pacote.
const COMP = path.join(DIR, "componentes");
const COMP_DEPS = { "baileys": "7.0.0-rc14", "qrcode": "1.5.4", "node-edge-tts": "1.2.10", "@trycua/cua-driver": "0.32.0", "rastermill": "0.4.0" };
const compVer = (n) => { try { return JSON.parse(fs.readFileSync(path.join(COMP, "node_modules", n, "package.json"), "utf8")).version; } catch { return ""; } };
const compOk = () => Object.entries(COMP_DEPS).every(([n, v]) => compVer(n) === v);
if (nodeOk) {
  if (!compOk()) {
    if (ONLY_CHECK) { bad("Componentes da Central incompletos. Rode preparar-motor.cmd."); failures++; }
    else {
      info("Instalando os componentes da Central (WhatsApp, voz, QR code, controle da tela)…");
      fs.mkdirSync(COMP, { recursive: true });
      fs.writeFileSync(path.join(COMP, "package.json"), JSON.stringify({ name: "central-componentes", private: true, version: "1.0.0", type: "module", dependencies: COMP_DEPS }, null, 2));
      run(findNpm(), ["install", "--omit=dev", "--no-fund", "--no-audit", "--ignore-scripts"], { cwd: COMP });
    }
  }
  if (compOk()) ok("Componentes: " + Object.keys(COMP_DEPS).map(n => n + " " + compVer(n)).join(", "));
  else if (!ONLY_CHECK) { bad("Os componentes não ficaram instalados (internet, antivírus ou permissão da pasta)."); failures++; }
}

// 4) Arquivos do pacote
const missing = REQUIRED_FILES.filter(f => !fs.existsSync(path.join(DIR, f))).concat(REQUIRED_DIRS.filter(d => !fs.existsSync(path.join(DIR, d))));
if (missing.length) { bad("Faltam arquivos: " + missing.join(", ")); failures++; } else ok(`Arquivos do pacote (${REQUIRED_FILES.length + REQUIRED_DIRS.length})`);

console.log("");
if (failures) { console.log("[!!] Ainda falta algo (veja acima). Corrija e rode de novo.\n"); process.exitCode = 1; }
else console.log("[OK] Tudo pronto: componentes e arquivos. Pode abrir a Central ou gerar o instalador.\n");
