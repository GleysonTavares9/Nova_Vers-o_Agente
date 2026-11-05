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
const wrangler = (args) => spawnSync("npx --yes wrangler " + args.join(" "), [], { cwd: LIC, encoding: "utf8", shell: true, timeout: 600000 });
const qa = (s) => `"${String(s).replace(/"/g, "")}"`;

export function latestInstaller() {
  if (!fs.existsSync(BUILDS)) return null;
  const files = fs.readdirSync(BUILDS).filter(f => /-instalador-\d+\.\d+\.\d+\.exe$/i.test(f)).map(f => ({ f, t: fs.statSync(path.join(BUILDS, f)).mtimeMs })).sort((a, b) => b.t - a.t);
  if (!files.length) return null;
  const f = files[0].f;
  return { file: path.join(BUILDS, f), name: f, version: f.match(/(\d+\.\d+\.\d+)\.exe$/i)[1] };
}

export async function publishVersion({ log = console.log } = {}) {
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
    if (r.status !== 0) throw new Error("Não consegui enviar a parte " + (i + 1) + ": " + String(r.stderr || r.stdout).trim().split("\n").slice(-2).join(" | ").slice(0, 300));
  }
  const meta = { version: inst.version, sha256, size: buf.length, parts, file: inst.name, at: Date.now() };
  const mp = path.join(tmp, "meta.json"); fs.writeFileSync(mp, JSON.stringify(meta));
  const r = wrangler(["kv", "key", "put", "dl:meta", "--binding", "LICENSES", "--remote", "--path", qa(mp)]);
  if (r.status !== 0) throw new Error("Não consegui publicar a versão: " + String(r.stderr || r.stdout).trim().split("\n").pop());
  if (old?.version && old.version !== inst.version) for (let i = 0; i < (old.parts || 0); i++) wrangler(["kv", "key", "delete", qa(`dl:${old.version}:${i}`), "--binding", "LICENSES", "--remote"]);
  fs.rmSync(tmp, { recursive: true, force: true });
  return meta;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  console.log("\n== Publicando a versão nova para download e atualização automática ==");
  try {
    const m = await publishVersion();
    console.log(`  [OK] Versão ${m.version} publicada.`);
    console.log("       Download no site: botão Baixar (agentes.stockline.com.br/baixar).");
    console.log("       As Centrais dos clientes baixam sozinhas e instalam na próxima vez que abrirem (ou no botão Atualizar agora).");
  } catch (e) { console.log("  [!!] " + e.message); process.exitCode = 1; }
}
