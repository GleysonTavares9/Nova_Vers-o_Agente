// Gera o pacote da extensão para a Chrome Web Store a partir da pasta extensao-chrome.
// A pasta mantém a "key" (para a versão sem loja ter sempre o mesmo ID); a loja não aceita "key", então o zip sai sem ela.
// Uso: gerar-extensao-loja.cmd  → instaladores\extensao-central-<versão>.zip
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(DIR, "extensao-chrome");
const man = JSON.parse(fs.readFileSync(path.join(SRC, "manifest.json"), "utf8"));
const TMP = path.join(DIR, "instaladores", "_extensao");
fs.rmSync(TMP, { recursive: true, force: true });
fs.cpSync(SRC, TMP, { recursive: true, filter: (s) => !/LEIA-ME|\.pem$/i.test(path.basename(s)) });
const loja = { ...man }; delete loja.key; delete loja.update_url;
fs.writeFileSync(path.join(TMP, "manifest.json"), JSON.stringify(loja, null, 2));
const out = path.join(DIR, "instaladores", `extensao-central-${man.version}.zip`);
fs.rmSync(out, { force: true });
const r = spawnSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${TMP}\\*' -DestinationPath '${out}'`], { stdio: "inherit" });
fs.rmSync(TMP, { recursive: true, force: true });
if (r.status !== 0 || !fs.existsSync(out)) { console.log("\n[!!] Não consegui gerar o zip."); process.exit(1); }
console.log(`\n[OK] ${out}\n  Envie em: Chrome Web Store (painel do desenvolvedor) → Central de Agentes - Navegador → Pacote → Enviar novo pacote.\n  Lembre de subir a "version" no extensao-chrome\\manifest.json a cada envio.\n`);
