// Publica o instalador mais novo no servidor de licenças (só no PC do dono).
// Depois disso: o botão "Baixar" do site entrega esta versão, e as Centrais dos clientes se atualizam sozinhas.
// Uso: dois cliques em "publicar-versao.cmd" (ou é chamado no fim do configurar-tudo).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const LIC = path.join(DIR, "servidor-de-licencas");
const BUILDS = path.join(DIR, "instaladores");
const PART = 20 * 1024 * 1024; // o KV aceita até 25 MB por item
// Token do Cloudflare: o login automático do Wrangler parou de funcionar; usa o token que o dono guardou
// (guardar-token-cloudflare.cmd, criptografado só para o usuário dele). Nunca fica escrito em arquivo aberto.
if (!process.env.CLOUDFLARE_API_TOKEN && process.platform === "win32") {
  const t = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(path.dirname(fileURLToPath(import.meta.url)), "carregar-token-cloudflare.ps1")], { encoding: "utf8", windowsHide: true });
  if (t.status === 0 && String(t.stdout || "").trim().length > 20) process.env.CLOUDFLARE_API_TOKEN = String(t.stdout).trim();
}
const wrangler = (args) => spawnSync("npx --yes wrangler " + args.join(" "), [], { cwd: LIC, encoding: "utf8", shell: true, timeout: 600000 });
const qa = (s) => `"${String(s).replace(/"/g, "")}"`;
const wranglerErr = (r) => {
  const txt = `${r.stderr || ""}\n${r.stdout || ""}`.trim();
  const lines = txt.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const errLine = lines.find(l => /\[ERROR\]|Authentication error|Invalid API Token/i.test(l));
  return (errLine || lines.slice(-3).join(" | ")).slice(0, 300);
};

export function latestInstaller() {
  if (!fs.existsSync(BUILDS)) return null;
  const files = fs.readdirSync(BUILDS).filter(f => /-instalador-\d+\.\d+\.\d+\.exe$/i.test(f)).map(f => ({ f, t: fs.statSync(path.join(BUILDS, f)).mtimeMs })).sort((a, b) => b.t - a.t);
  if (!files.length) return null;
  const f = files[0].f;
  return { file: path.join(BUILDS, f), name: f, version: f.match(/(\d+\.\d+\.\d+)\.exe$/i)[1] };
}

export async function publishVersion({ log = console.log, paraLoja = false } = {}) {
  const inst = latestInstaller();
  if (!inst) throw new Error("Nenhum instalador encontrado na pasta instaladores. Gere o instalador antes.");
  const buf = fs.readFileSync(inst.file);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const parts = Math.ceil(buf.length / PART);
  log(`  Instalador ${inst.name} (${(buf.length / 1048576).toFixed(1)} MB, ${parts} parte(s))`);
  // Versão que estava publicada antes (para apagar as partes antigas no fim).
  let old = null;
  const g = wrangler(["kv", "key", "get", "dl:meta", "--binding", "LICENSES", "--remote", "--text"]);
  try { old = JSON.parse(String(g.stdout || "").trim().split("\n").filter(l => l.startsWith("{")).pop() || "null"); } catch {}
  const tmp = path.join(BUILDS, "_partes"); fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
  for (let i = 0; i < parts; i++) {
    const p = path.join(tmp, `parte-${i}.bin`); fs.writeFileSync(p, buf.subarray(i * PART, (i + 1) * PART));
    log(`  Enviando parte ${i + 1} de ${parts}…`);
    const r = wrangler(["kv", "key", "put", qa(`dl:${inst.version}:${i}`), "--binding", "LICENSES", "--remote", "--path", qa(p)]);
    if (r.status !== 0) throw new Error("Não consegui enviar a parte " + (i + 1) + ": " + wranglerErr(r));
  }
  const meta = { version: inst.version, sha256, size: buf.length, parts, file: inst.name, at: Date.now() };
  const mp = path.join(tmp, "meta.json"); fs.writeFileSync(mp, JSON.stringify(meta));
  // Endereço fixo desta versão (/baixar/v/<versão>/<arquivo>): usado pela Microsoft Store.
  const rv = wrangler(["kv", "key", "put", qa(`dl:meta:${inst.version}`), "--binding", "LICENSES", "--remote", "--path", qa(mp)]);
  if (rv.status !== 0) throw new Error("Não consegui gravar o endereço fixo da versão: " + wranglerErr(rv));
  const r = wrangler(["kv", "key", "put", "dl:meta", "--binding", "LICENSES", "--remote", "--path", qa(mp)]);
  if (r.status !== 0) throw new Error("Não consegui publicar a versão: " + wranglerErr(r));
  // Versões enviadas à Microsoft Store ficam guardadas (a loja baixa sempre do mesmo endereço).
  let loja = [];
  const gl = wrangler(["kv", "key", "get", "dl:loja", "--binding", "LICENSES", "--remote", "--text"]);
  try { loja = JSON.parse(String(gl.stdout || "").trim().split("\n").filter(l => l.startsWith("[")).pop() || "[]"); } catch {}
  if (paraLoja) {
    loja = [inst.version, ...loja.filter(v => v !== inst.version)].slice(0, 3);
    const lp = path.join(tmp, "loja.json"); fs.writeFileSync(lp, JSON.stringify(loja));
    const rl = wrangler(["kv", "key", "put", "dl:loja", "--binding", "LICENSES", "--remote", "--path", qa(lp)]);
    if (rl.status !== 0) throw new Error("Não consegui marcar a versão da loja: " + wranglerErr(rl));
  }
  if (old?.version && old.version !== inst.version && !loja.includes(old.version)) {
    for (let i = 0; i < (old.parts || 0); i++) wrangler(["kv", "key", "delete", qa(`dl:${old.version}:${i}`), "--binding", "LICENSES", "--remote"]);
    wrangler(["kv", "key", "delete", qa(`dl:meta:${old.version}`), "--binding", "LICENSES", "--remote"]);
  }
  meta.urlFixo = `https://agentes.stockline.com.br/baixar/v/${inst.version}/${inst.name}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  return meta;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  console.log("\n== Publicando a versão nova para download e atualização automática ==");
  try {
    const paraLoja = process.argv.includes("--loja");
    const m = await publishVersion({ paraLoja });
    console.log(`  [OK] Versão ${m.version} publicada.`);
    console.log(`       Endereço fixo desta versão: ${m.urlFixo}`);
    if (paraLoja) console.log("       Guardada para a Microsoft Store: cole o endereço acima no Partner Center (Pacotes) e use o modo silencioso: /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOJA");
    console.log("       Download no site: botão Baixar (agentes.stockline.com.br/baixar).");
    console.log("       As Centrais dos clientes baixam sozinhas e instalam na próxima vez que abrirem (ou no botão Atualizar agora).");
  } catch (e) { console.log("  [!!] " + e.message); process.exitCode = 1; }
}
