// Publica o APK mais novo no servidor de licenças (só no PC do dono).
// Depois disso, agentes.stockline.com.br/android baixa o app. Quando houver PLAY_STORE_URL
// no servidor-de-licencas/wrangler.toml, o mesmo link passa a abrir a Play Store.
// Uso: dois cliques em "publicar-apk.cmd".
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const LIC = path.join(DIR, "servidor-de-licencas");
const BUILDS = path.join(DIR, "instaladores");
const PART = 20 * 1024 * 1024;
if (!process.env.CLOUDFLARE_API_TOKEN && process.platform === "win32") {
  const t = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(DIR, "carregar-token-cloudflare.ps1")], { encoding: "utf8", windowsHide: true });
  if (t.status === 0 && String(t.stdout || "").trim().length > 20) process.env.CLOUDFLARE_API_TOKEN = String(t.stdout).trim();
}
const wrangler = (args) => spawnSync("npx --yes wrangler " + args.join(" "), [], { cwd: LIC, encoding: "utf8", shell: true, timeout: 600000 });
const qa = (s) => `"${String(s).replace(/"/g, "")}"`;
const fail = (m) => { console.log("  [!!] " + m); process.exitCode = 1; };

function latestApk() {
  if (!fs.existsSync(BUILDS)) return null;
  const files = fs.readdirSync(BUILDS).filter(f => /\.apk$/i.test(f)).map(f => ({ f, t: fs.statSync(path.join(BUILDS, f)).mtimeMs })).sort((a, b) => b.t - a.t);
  return files.length ? path.join(BUILDS, files[0].f) : null;
}
function apkVersion() {
  try { const g = fs.readFileSync(path.join(DIR, "mobile-android", "app", "build.gradle"), "utf8"); const m = g.match(/versionName\s*=?\s*["']([^"']+)["']/); if (m) return m[1]; } catch {}
  return new Date().toISOString().slice(0, 10).replace(/-/g, ".");
}

console.log("\n== Publicando o app Android para download ==");
const file = latestApk();
if (!file) { fail("Nenhum APK na pasta instaladores. Gere o APK antes (compilar-apk)."); }
else {
  const version = apkVersion();
  const buf = fs.readFileSync(file);
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const parts = Math.ceil(buf.length / PART);
  const name = `Central-de-Agentes-${version}.apk`;
  console.log(`  APK ${path.basename(file)} -> versão ${version} (${(buf.length / 1048576).toFixed(1)} MB)`);
  console.log("  Atualizando o servidor (rota /android)…");
  const d = wrangler(["deploy"]);
  if (d.status !== 0) fail("Não consegui publicar o servidor: " + String(d.stderr || d.stdout).trim().split("\n").slice(-2).join(" | ").slice(0, 300));
  else {
    let old = null;
    const g = wrangler(["kv", "key", "get", "apk:meta", "--binding", "LICENSES", "--remote", "--text"]);
    try { old = JSON.parse(String(g.stdout || "").trim().split("\n").filter(l => l.startsWith("{")).pop() || "null"); } catch {}
    const tmp = path.join(BUILDS, "_partes-apk"); fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
    let ok = true;
    for (let i = 0; i < parts && ok; i++) {
      const p = path.join(tmp, `parte-${i}.bin`); fs.writeFileSync(p, buf.subarray(i * PART, (i + 1) * PART));
      console.log(`  Enviando parte ${i + 1} de ${parts}…`);
      const r = wrangler(["kv", "key", "put", qa(`apk:${version}:${i}`), "--binding", "LICENSES", "--remote", "--path", qa(p)]);
      if (r.status !== 0) { ok = false; fail("Não consegui enviar a parte " + (i + 1) + ": " + String(r.stderr || r.stdout).trim().split("\n").slice(-2).join(" | ").slice(0, 300)); }
    }
    if (ok) {
      const meta = { version, sha256, size: buf.length, parts, file: name, at: Date.now() };
      const mp = path.join(tmp, "meta.json"); fs.writeFileSync(mp, JSON.stringify(meta));
      const r = wrangler(["kv", "key", "put", "apk:meta", "--binding", "LICENSES", "--remote", "--path", qa(mp)]);
      if (r.status !== 0) fail("Não consegui publicar o APK: " + String(r.stderr || r.stdout).trim().split("\n").pop());
      else {
        if (old?.version && old.version !== version) for (let i = 0; i < (old.parts || 0); i++) wrangler(["kv", "key", "delete", qa(`apk:${old.version}:${i}`), "--binding", "LICENSES", "--remote"]);
        console.log(`  [OK] App ${version} publicado.`);
        console.log("       Link para os clientes: https://agentes.stockline.com.br/android");
      }
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
