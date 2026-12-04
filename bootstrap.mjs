#!/usr/bin/env node
// Bootstrap único da Central: valida runtime, instala dependências de forma reproduzível
// e inicia o servidor. Não baixa dependências "latest" nem apaga uma instalação funcional.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MOTOR = path.join(ROOT, "motor");
const LOCK = path.join(MOTOR, ".bootstrap.lock");
const MIN = [22, 0, 0];
const args = new Set(process.argv.slice(2));
const logFile = path.join(ROOT, "dados", "logs", `bootstrap-${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
fs.mkdirSync(path.dirname(logFile), { recursive: true });
const log = (msg) => { const line = `[${new Date().toISOString()}] ${msg}`; console.log(line); try { fs.appendFileSync(logFile, line + "\n", { mode: 0o600 }); } catch {} };
const version = () => process.versions.node.split(".").map(Number);
const ge = (a, b) => a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] >= b[2])));
const command = (bin, argv, opts = {}) => spawnSync(bin, argv, { encoding: "utf8", stdio: opts.stdio || "pipe", cwd: opts.cwd || ROOT, windowsHide: true });
function findNode() {
  const candidates = process.platform === "win32"
    ? [process.execPath, path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs", "node.exe"), path.join(process.env.LOCALAPPDATA || "", "Programs", "nodejs", "node.exe")]
    : [process.execPath, "/usr/local/bin/node", "/usr/bin/node", path.join(os.homedir(), ".local", "bin", "node")];
  return candidates.find(p => p && fs.existsSync(p)) || process.execPath;
}
function tryInstallNode() {
  log(`Node incompatível (${process.versions.node}); tentando preparar Node ${MIN.join(".")}+ automaticamente.`);
  const isWin = process.platform === "win32";
  const attempts = isWin
    ? [["winget", ["install", "-e", "--id", "OpenJS.NodeJS.LTS", "--accept-source-agreements", "--accept-package-agreements"]]]
    : [["brew", ["install", "node@24"]], ["apt-get", ["update"]], ["apt-get", ["install", "-y", "nodejs", "npm"]], ["dnf", ["install", "-y", "nodejs", "npm"]], ["pacman", ["-Sy", "--noconfirm", "nodejs", "npm"]]];
  for (const [bin, av] of attempts) {
    if (command(process.platform === "win32" ? "where" : "sh", process.platform === "win32" ? [bin] : ["-c", `command -v ${bin}`]).status !== 0) continue;
    const r = command(bin, av, { stdio: "inherit" });
    if (r.status === 0) return true;
  }
  return false;
}
function isPidRunning(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function acquireLock() {
  fs.mkdirSync(MOTOR, { recursive: true });
  try { fs.writeFileSync(LOCK, JSON.stringify({ pid: process.pid, at: Date.now(), host: os.hostname() }), { flag: "wx", mode: 0o600 }); return true; }
  catch {
    try {
      const old = JSON.parse(fs.readFileSync(LOCK, "utf8"));
      if (!isPidRunning(old.pid) || (old.at && Date.now() - old.at > 60000)) {
        fs.rmSync(LOCK, { force: true });
        return acquireLock();
      }
    } catch {
      try { fs.rmSync(LOCK, { force: true }); return acquireLock(); } catch {}
    }
    return false;
  }
}
function releaseLock() { try { fs.rmSync(LOCK, { force: true }); } catch {} }

// Localiza o npm mesmo quando o PATH ainda não foi atualizado após instalar o Node
function findNpm() {
  if (process.platform !== "win32") return "npm";
  const candidates = [
    // Mesmo diretório do node atual
    path.join(path.dirname(process.execPath), "npm.cmd"),
    // Instalações padrão do Node no Windows
    path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs", "npm.cmd"),
    path.join(process.env.LOCALAPPDATA || "", "Programs", "nodejs", "npm.cmd"),
    // Rota via AppData/Roaming/npm (nvm, fnm)
    path.join(process.env.APPDATA || "", "npm", "npm.cmd"),
    // PATH normal como último recurso
    "npm.cmd",
  ];
  for (const c of candidates) {
    try { if (c === "npm.cmd" || fs.existsSync(c)) return c; } catch {}
  }
  return "npm.cmd";
}

function runNpm(npm, args, cwd) {
  // Captura stdout+stderr para logar no arquivo em caso de erro
  const r = spawnSync(npm, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], cwd, windowsHide: true });
  const out = ((r.stdout || "") + (r.stderr || "")).trim();
  if (out) {
    for (const line of out.split("\n")) log("  npm: " + line.trimEnd());
  }
  if (r.error) log("  npm erro de sistema: " + r.error.message);
  return r;
}

function ensureDeps() {
  const pkg = path.join(MOTOR, "package.json"); const lock = path.join(MOTOR, "package-lock.json");
  if (!fs.existsSync(pkg)) throw new Error("motor/package.json ausente — reinstale a Central.");
  if (args.has("--diagnose")) return;
  const marker = path.join(MOTOR, "node_modules", "openclaw", "package.json");
  if (fs.existsSync(marker)) { log("Dependências do motor já instaladas."); return; }
  // Central nova: usa os componentes próprios (o agente anterior não é mais instalado).
  const COMP = path.join(ROOT, "componentes");
  if (fs.existsSync(path.join(COMP, "node_modules", "baileys"))) { log("Componentes da Central prontos."); return; }
  if (fs.existsSync(path.join(COMP, "package.json"))) {
    const rc = runNpm(findNpm(), ["install", "--omit=dev", "--no-fund", "--no-audit", "--ignore-scripts"], COMP);
    if (fs.existsSync(path.join(COMP, "node_modules", "baileys"))) { log("Componentes da Central instalados."); return; }
    log("Não consegui instalar os componentes da Central (status " + rc.status + ").");
    return;
  }
  // O agente antigo não é mais instalado (nem no PC nem na nuvem).
  log("Componentes da Central ausentes: reinstale a Central."); return;

  const npm = findNpm();
  log(`Instalando dependências do motor (npm: ${npm})...`);

  // Tenta npm ci se houver package-lock.json (instalação reproduzível)
  if (fs.existsSync(lock)) {
    log("Tentando npm ci (versões fixadas)...");
    const r = runNpm(npm, ["ci", "--omit=dev", "--no-fund", "--no-audit"], MOTOR);
    if ((r.status === 0 || r.status === null && !r.error) && fs.existsSync(marker)) {
      log("Dependências instaladas com sucesso (npm ci).");
      return;
    }
    log("npm ci não funcionou; tentando npm install como alternativa...");
  }

  // Fallback: npm install (mais tolerante a problemas de ambiente)
  const r2 = runNpm(npm, ["install", "--omit=dev", "--no-fund", "--no-audit", "--prefer-offline"], MOTOR);
  if (fs.existsSync(marker)) {
    log("Dependências instaladas com sucesso (npm install).");
    return;
  }

  // Ambos falharam: gera mensagem de erro com diagnóstico
  const npmVer = runNpm(npm, ["--version"], MOTOR);
  const verStr = (npmVer.stdout || "").trim() || "não encontrado";
  throw new Error(
    `Não foi possível instalar as dependências do motor.\n` +
    `  npm usado: ${npm}\n` +
    `  versão npm: ${verStr}\n` +
    `  Node: ${process.versions.node}\n` +
    `  Verifique a conexão com a internet e tente abrir a Central novamente.\n` +
    `  Log completo: ${logFile}`
  );
}
function main() {
  log(`Bootstrap ${process.platform}/${process.arch}; Node ${process.versions.node}; raiz ${ROOT}`);
  if (args.has("--diagnose")) {
    log(ge(version(), MIN) ? "Node compatível." : `Node incompatível: necessário ${MIN.join(".")}+.`);
    const npm = findNpm();
    const npmVer = runNpm(npm, ["--version"], ROOT);
    log(`npm: ${npm} (versão: ${(npmVer.stdout || "").trim() || "não encontrado"})`);
    log(fs.existsSync(path.join(MOTOR, "package.json")) ? "package.json encontrado." : "package.json ausente.");
    log(fs.existsSync(path.join(MOTOR, "package-lock.json")) ? "package-lock.json encontrado." : "package-lock.json ausente.");
    log(fs.existsSync(path.join(MOTOR, "node_modules", "openclaw", "package.json")) ? "Motor do agente instalado." : "Motor do agente ainda não instalado.");
    return;
  }
  if (!ge(version(), MIN)) {
    if (!args.has("--no-install") && tryInstallNode()) {
      const node = findNode();
      if (node !== process.execPath && fs.existsSync(node)) { log(`Reexecutando com ${node}`); const r = spawnSync(node, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: "inherit", cwd: ROOT, windowsHide: false }); process.exit(r.status ?? 1); }
    }
    throw new Error(`Node ${MIN.join(".")}+ é necessário para o motor do agente; encontrado ${process.versions.node}. Instale o Node LTS 24 e tente novamente.`);
  }
  if (!acquireLock()) throw new Error("Outra instalação/atualização já está em andamento nesta Central.");
  try {
    ensureDeps();
    const child = spawn(process.execPath, [path.join(ROOT, "servidor.mjs")], { cwd: ROOT, stdio: "inherit", env: process.env, windowsHide: false });
    child.on("exit", (code, sig) => { releaseLock(); process.exit(code ?? (sig ? 1 : 0)); });
  } catch (e) { releaseLock(); log(`ERRO: ${e.message}`); process.exit(2); }
}
main();
