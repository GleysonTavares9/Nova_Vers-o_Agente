// Endereço fixo para usar a Central pelo celular (ex.: central.seudominio.com.br). Só no PC do dono.
// Rode com dois cliques em "configurar-celular.cmd", com a Central aberta.
// Requisito: o domínio já precisa estar na sua conta Cloudflare (DNS gerenciado pela Cloudflare).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import readline from "node:readline/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ok = (t) => console.log("  [OK] " + t), bad = (t) => console.log("  [!!] " + t), title = (t) => console.log("\n== " + t + " ==");
const cfCandidates = [
  path.join(DIR, "motor", "bin", process.platform === "win32" ? "cloudflared.exe" : "cloudflared"),
  path.join(process.env.LOCALAPPDATA || "", "Programs", "Central-de-Agentes", "motor", "bin", "cloudflared.exe")
];
const CF = cfCandidates.find(p => fs.existsSync(p)) || cfCandidates[0];
const NAME = "central-pc";
let base = "http://127.0.0.1:4178";
const api = async (p, body) => {
  const tryPorts = [process.env.PORT, 4178, 4173].filter(Boolean);
  let lastErr = null;
  for (const pt of tryPorts) {
    try {
      const r = await fetch(`http://127.0.0.1:${pt}` + p, { method: body ? "POST" : "GET", headers: { "x-central": "1", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { base = `http://127.0.0.1:${pt}`; return j; }
      lastErr = new Error(j.error || r.status);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("Não consegui conectar à Central.");
};
const cf = (args, opts = {}) => spawnSync(CF, args, { encoding: "utf8", timeout: 300000, ...opts });

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
let host = process.argv[2] || (await rl.question("Endereço para o celular [central.stockline.com.br]: ")).trim() || "central.stockline.com.br";
host = host.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
rl.close();

title("1. Conferindo a Central");
let st; try { st = await api("/api/remote"); ok("Central aberta."); } catch { bad("Abra a Central (iniciar.cmd) e rode de novo."); process.exit(1); }
if (!st.hasPassword) { bad("Crie antes a senha de acesso em Configurações > Plataforma > Acesso de outro lugar."); process.exit(1); }
if (!fs.existsSync(CF)) { bad("O conector da Cloudflare ainda não foi baixado. Ligue uma vez o 'Acesso de outro lugar' na Central e rode de novo."); process.exit(1); }

title("2. Entrando na sua conta Cloudflare");
const cert = path.join(os.homedir(), ".cloudflared", "cert.pem");
if (!fs.existsSync(cert)) {
  console.log("  O navegador vai abrir: escolha o domínio " + host.split(".").slice(-3).join(".") + " e clique em Authorize.");
  const r = cf(["tunnel", "login"], { stdio: "inherit" });
  if (r.status !== 0 || !fs.existsSync(cert)) { bad("O login na Cloudflare não terminou."); process.exit(1); }
}
ok("Conectado à Cloudflare.");

title("3. Criando o túnel fixo");
const list = cf(["tunnel", "list", "--output", "json"]);
let exists = false;
try {
  exists = JSON.parse(list.stdout || "[]").some(t => t.name === NAME && (!t.deleted_at || String(t.deleted_at).startsWith("0001")));
} catch {}
if (!exists) {
  const c = cf(["tunnel", "create", NAME]);
  const combined = String(c.stderr || "") + String(c.stdout || "");
  if (c.status !== 0 && !combined.includes("already exists")) {
    bad("Não consegui criar o túnel: " + combined.trim().split("\n").pop());
    process.exit(1);
  }
  if (combined.includes("already exists")) exists = true;
}
ok("Túnel " + NAME + (exists ? " já existia." : " criado."));
const route = cf(["tunnel", "route", "dns", "--overwrite-dns", NAME, host]);
if (route.status !== 0) { bad("Não consegui apontar " + host + ": " + (route.stderr || route.stdout).trim().split("\n").pop()); console.log("  Confira se o domínio está na sua conta Cloudflare (DNS ativo)."); process.exit(1); }
ok(host + " apontando para o túnel.");

title("4. Ligando na Central");
const tok = cf(["tunnel", "token", NAME]);
const token = String(tok.stdout || "").trim().split(/\s+/).pop();
if (tok.status !== 0 || !token || token.length < 50) { bad("Não consegui ler o token do túnel."); process.exit(1); }
try {
  await api("/api/remote", { action: "fixed", host, token });
  const r = await api("/api/remote", { action: "on" });
  r.state === "on" ? ok("Pronto: https://" + host + " (abra no celular e entre com a sua senha)") : bad("O túnel ainda está conectando: " + (r.detail || r.state));
} catch (e) { bad("A Central não aceitou: " + e.message); process.exit(1); }
process.exit(0);
