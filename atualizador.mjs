// Atualização automática da versão de cliente (Windows).
// Confere no servidor de licenças se há versão nova, baixa o instalador em segundo plano, confere o
// SHA-256 e deixa pronto. Instala quando o cliente clica em "Atualizar agora" ou na próxima vez que
// a Central abrir. O instalador roda em modo silencioso, fecha a Central, troca os arquivos (os dados
// do cliente ficam) e abre a Central de novo.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

export const newer = (a, b) => {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
};

export function createUpdater({ dir, version, server, enabled, log = () => {} }) {
  // Fica fora da pasta do programa: o instalador fecha tudo o que roda de dentro dela.
  const DIR = dir;
  const META = path.join(DIR, "pronta.json");
  const st = { state: "off", version: "", detail: "" };
  let busy = false, timer = null;
  const readyMeta = () => { try { const m = JSON.parse(fs.readFileSync(META, "utf8")); return m.file && fs.existsSync(m.file) && newer(m.version, version) ? m : null; } catch { return null; } };
  const sha = (f) => new Promise((ok, bad) => { const h = crypto.createHash("sha256"); fs.createReadStream(f).on("data", d => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", bad); });

  async function check() {
    if (!enabled() || busy) return status();
    const srv = server(); if (!srv) return status();
    busy = true;
    try {
      const r = await fetch(srv + "/versao", { signal: AbortSignal.timeout(15000) });
      if (!r.ok) { st.state = "ok"; return status(); }
      const v = await r.json();
      if (!v.version || !newer(v.version, version)) { st.state = "ok"; st.version = ""; return status(); }
      const ready = readyMeta();
      if (ready && ready.version === v.version && ready.sha256 === v.sha256) { Object.assign(st, { state: "ready", version: v.version, detail: "" }); return status(); }
      Object.assign(st, { state: "downloading", version: v.version, detail: "" });
      fs.mkdirSync(DIR, { recursive: true });
      const file = path.join(DIR, `instalador-${v.version}.exe`), tmp = file + ".parcial";
      const d = await fetch(srv + "/baixar", { signal: AbortSignal.timeout(30 * 60000) });
      if (!d.ok || !d.body) throw new Error("download " + d.status);
      const out = fs.createWriteStream(tmp);
      for await (const chunk of d.body) { if (!out.write(chunk)) await new Promise(r => out.once("drain", r)); }
      await new Promise((ok, bad) => out.end(err => err ? bad(err) : ok()));
      if (v.sha256 && (await sha(tmp)) !== v.sha256) { fs.rmSync(tmp, { force: true }); throw new Error("arquivo baixado não confere"); }
      fs.renameSync(tmp, file);
      for (const f of fs.readdirSync(DIR)) if (f.endsWith(".exe") && path.join(DIR, f) !== file) fs.rmSync(path.join(DIR, f), { force: true });
      fs.writeFileSync(META, JSON.stringify({ version: v.version, sha256: v.sha256, file }));
      Object.assign(st, { state: "ready", version: v.version, detail: "" });
      log(`Atualização ${v.version} baixada e pronta.`);
    } catch (e) {
      Object.assign(st, { state: "error", detail: String(e.message || e) });
      log("Atualização: " + st.detail);
    } finally { busy = false; }
    return status();
  }

  // Roda o instalador em modo silencioso, separado da Central (ele fecha a Central e abre de novo no fim).
  function apply() {
    const m = readyMeta(); if (!m) throw new Error("Nenhuma atualização pronta.");
    if (process.platform !== "win32") throw new Error("Atualização automática só no Windows.");
    st.state = "installing";
    log(`Instalando a versão ${m.version}…`);
    const p = spawn(m.file, ["/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/SP-"], { detached: true, stdio: "ignore", windowsHide: true });
    p.unref();
    return status();
  }

  function start() {
    if (!enabled()) return;
    const m = readyMeta();
    // Atualização que já estava pronta: instala ao abrir a Central (o cliente acabou de abrir, nada em andamento).
    if (m && process.platform === "win32") { setTimeout(() => { try { apply(); } catch {} }, 5000); return; }
    // Limpa sobras de versões já instaladas.
    try { if (fs.existsSync(DIR) && !m) fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
    setTimeout(check, 2 * 60000);
    timer = setInterval(check, 6 * 3600e3);
  }

  const status = () => ({ state: st.state, version: st.version, detail: st.detail, current: version });
  return { start, check, apply, status, stop: () => clearInterval(timer) };
}
