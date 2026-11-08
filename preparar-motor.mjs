// Prepara a Central depois de baixar o código do GitHub (ou antes de gerar o instalador):
//  1) confere o Node; 2) instala o motor na versão travada (motor/package-lock.json);
//  3) instala o plugin do WhatsApp na versão certa; 4) confere se todos os arquivos do pacote existem.
// Pode rodar quantas vezes quiser: o que já está pronto é pulado.
// Uso: node preparar-motor.mjs            (prepara e confere)
//      node preparar-motor.mjs --conferir (só confere, sem instalar nada)
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const MOTOR = path.join(DIR, "motor");
const HOME = path.join(MOTOR, "casa");
const STATE = path.join(HOME, ".openclaw");
const ONLY_CHECK = process.argv.includes("--conferir");
const WA_VERSION = "2026.10.9";        // mesma versão do motor (motor/package.json)
const REQUIRED_FILES = ["bootstrap.mjs", "servidor.mjs", "atualizador.mjs", "motor.mjs", "canais.mjs", "remoto.mjs", "navegador.mjs", "cerebro.mjs",
  "marca.mjs", "xlsx.mjs", "index.html", "overlay-desktop.ps1", "instalar-extensao-chrome.cmd", "native-host.mjs", "native-host.cmd",
  "ai.openclaw.browser_bootstrap.json", "suporte.mjs", "leitor-planilha.mjs", "conhecimento.mjs", "marca.json", "gerar-instalador.mjs", "publicar-versao.mjs", "motor/package.json", "motor/package-lock.json"];
const REQUIRED_DIRS = ["extensao-chrome"];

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
const motorPkg = () => { try { return JSON.parse(fs.readFileSync(path.join(MOTOR, "package.json"), "utf8")); } catch { return {}; } };
const wantedMotor = () => String(motorPkg().dependencies?.openclaw || "").replace(/^[^\d]*/, "");
function installedMotor() { try { return JSON.parse(fs.readFileSync(path.join(MOTOR, "node_modules", "openclaw", "package.json"), "utf8")).version; } catch { return ""; } }
function motorEntry() {
  try {
    const dir = path.join(MOTOR, "node_modules", "openclaw"); const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    const bin = typeof pkg.bin === "string" ? pkg.bin : (pkg.bin?.openclaw || Object.values(pkg.bin || {})[0]);
    return bin ? path.join(dir, bin) : "";
  } catch { return ""; }
}
function whatsappPlugin() {
  try {
    const projects = path.join(STATE, "npm", "projects");
    for (const p of fs.readdirSync(projects).filter(n => /^openclaw-whatsapp-/.test(n))) {
      const f = path.join(projects, p, "node_modules", "@openclaw", "whatsapp", "package.json");
      if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, "utf8")).version || "?";
    }
  } catch {}
  return "";
}

console.log("\n== Preparando a Central de Agentes ==\n");

// 1) Node
const v = process.versions.node.split(".").map(Number);
const nodeOk = (v[0] === 24 && (v[1] > 22 || (v[1] === 22 && v[2] >= 1))) || (v[0] === 26 && (v[1] > 12 || (v[1] === 12 && v[2] >= 1))) || v[0] > 26;
if (nodeOk) ok("Node " + process.versions.node);
else { bad(`Node ${process.versions.node}: o motor precisa do Node 24.22.1 ou mais novo (24.x) ou 26.12.1+. Instale em https://nodejs.org e rode de novo.`); failures++; }

// 2) Motor
if (nodeOk) {
  if (installedMotor() !== wantedMotor()) {
    if (ONLY_CHECK) { bad(`Motor ${installedMotor() || "não instalado"} (esperado ${wantedMotor()}). Rode preparar-motor.cmd.`); failures++; }
    else {
      info(`Instalando o motor ${wantedMotor()} (pode levar alguns minutos)…`);
      const npm = findNpm();
      if (!run(npm, ["ci", "--omit=dev", "--no-fund", "--no-audit"], { cwd: MOTOR })) { info("npm ci falhou; tentando npm install…"); run(npm, ["install", "--omit=dev", "--no-fund", "--no-audit"], { cwd: MOTOR }); }
    }
  }
  if (installedMotor() === wantedMotor()) ok("Motor " + installedMotor()); else if (!ONLY_CHECK) { bad("O motor não ficou instalado. Veja as mensagens acima (internet, antivírus ou permissão da pasta)."); failures++; }
}

// 3) Plugin do WhatsApp (vai junto no instalador dos clientes)
if (nodeOk && installedMotor()) {
  if (!whatsappPlugin()) {
    if (ONLY_CHECK) { bad("Plugin do WhatsApp não instalado. Rode preparar-motor.cmd."); failures++; }
    else {
      info(`Instalando o plugin do WhatsApp ${WA_VERSION}…`);
      fs.mkdirSync(STATE, { recursive: true });
      const env = { ...process.env, OPENCLAW_HOME: HOME, OPENCLAW_STATE_DIR: STATE, OPENCLAW_CONFIG_PATH: path.join(STATE, "openclaw.json"), OPENCLAW_NO_ONBOARD: "1", NO_COLOR: "1" };
      run(process.execPath, [motorEntry(), "plugins", "install", `@openclaw/whatsapp@${WA_VERSION}`, "--pin", "--accept-capabilities"], { cwd: MOTOR, env, timeout: 20 * 60000 });
    }
  }
  if (whatsappPlugin()) ok("Plugin do WhatsApp " + whatsappPlugin()); else if (!ONLY_CHECK) { bad("O plugin do WhatsApp não ficou instalado. Sem ele o WhatsApp do número (QR) não funciona no instalador."); failures++; }
}

// 4) Arquivos do pacote
const missing = REQUIRED_FILES.filter(f => !fs.existsSync(path.join(DIR, f))).concat(REQUIRED_DIRS.filter(d => !fs.existsSync(path.join(DIR, d))));
if (missing.length) { bad("Faltam arquivos: " + missing.join(", ")); failures++; } else ok(`Arquivos do pacote (${REQUIRED_FILES.length + REQUIRED_DIRS.length})`);

console.log("");
if (failures) { console.log("[!!] Ainda falta algo (veja acima). Corrija e rode de novo.\n"); process.exitCode = 1; }
else console.log("[OK] Tudo pronto: motor, plugin do WhatsApp e arquivos. Pode abrir a Central ou gerar o instalador.\n");
