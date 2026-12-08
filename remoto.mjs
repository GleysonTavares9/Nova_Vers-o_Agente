// Acesso de outro lugar: abre um endereço https público (Cloudflare) para a Central e exige senha.
// Pedidos que chegam pelo endereço público só passam com uma sessão válida; no próprio PC nada muda.
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const COOKIE = "cda_s";
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const SESSION_DAYS = 30;

const TUNNEL_SECRET_KEY = crypto.scryptSync("central-de-agentes-cloudflare-tunnel-v1", "cda_salt_fixed", 32);

export function encryptTunnelToken(token) {
  if (!token) return "";
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-gcm", TUNNEL_SECRET_KEY, iv);
  let enc = cipher.update(token, "utf8", "hex");
  enc += cipher.final("hex");
  const tag = cipher.getAuthTag().toString("hex");
  return `${iv.toString("hex")}:${tag}:${enc}`;
}

export function decryptTunnelToken(blob) {
  if (!blob || !blob.includes(":")) return blob || "";
  try {
    const [ivHex, tagHex, encHex] = blob.split(":");
    const iv = Buffer.from(ivHex, "hex");
    const tag = Buffer.from(tagHex, "hex");
    const decipher = crypto.createDecipheriv("aes-256-gcm", TUNNEL_SECRET_KEY, iv);
    decipher.setAuthTag(tag);
    let dec = decipher.update(encHex, "hex", "utf8");
    dec += decipher.final("utf8");
    return dec;
  } catch {
    return "";
  }
}

export function createRemote({ port, cfg, saveConfig, ensureCloudflared, onChange, log = () => {}, dir = process.cwd(), brand = () => ({ name: "Central de Agentes", logo: false }) }) {
  cfg.remote ||= { enabled: false, pass: null, sessions: {} };
  const R = cfg.remote;
  R.sessions ||= {};
  const T = { proc: null, url: "", qrDataUrl: "", state: "off", detail: "", restarts: 0, stopping: false };
  const fails = new Map(); // ip -> { n, until }

  let qrCodeMod = null;
  async function computeQr(url) {
    if (!url) { T.qrDataUrl = ""; return; }
    try {
      if (!qrCodeMod) {
        const proprio = path.join(dir, "componentes", "node_modules", "qrcode", "lib", "index.js");
        const p = fs.existsSync(proprio) ? proprio : path.join(dir, "motor", "node_modules", "qrcode", "lib", "index.js");
        if (fs.existsSync(p)) qrCodeMod = (await import("file://" + p.replace(/\\/g, "/"))).default;
      }
      if (qrCodeMod && qrCodeMod.toDataURL) {
        T.qrDataUrl = await qrCodeMod.toDataURL(url, { width: 168, margin: 1 });
      }
    } catch { T.qrDataUrl = ""; }
  }

  const pub = () => ({
    enabled: !!R.enabled, hasPassword: !!R.pass, state: T.state, url: T.url, qrDataUrl: T.qrDataUrl || "", detail: T.detail,
    fixed: R.fixed?.host ? { host: R.fixed.host } : null,
    devices: Object.values(R.sessions).map(s => ({ id: s.id, ua: s.ua, name: s.dev ? "App · " + (s.nome || "celular") : "", created: s.created, lastSeen: s.lastSeen })).sort((a, b) => b.lastSeen - a.lastSeen),
  });
  const changed = () => { try { onChange?.(pub()); } catch {} };

  // ---- Senha (scrypt) ----
  function hashPass(pw, salt = crypto.randomBytes(16).toString("hex")) {
    return { salt, hash: crypto.scryptSync(pw, salt, 64).toString("hex") };
  }
  function checkPass(pw) {
    if (!R.pass) return false;
    const h = crypto.scryptSync(String(pw), R.pass.salt, 64);
    const want = Buffer.from(R.pass.hash, "hex");
    return h.length === want.length && crypto.timingSafeEqual(h, want);
  }
  function setPassword(pw) {
    pw = String(pw || "");
    if (pw.length < 8) throw new Error("A senha precisa de pelo menos 8 caracteres.");
    R.pass = hashPass(pw);
    R.sessions = {}; // senha nova derruba os aparelhos conectados
    saveConfig(); changed();
    return pub();
  }

  // ---- Quem está pedindo ----
  const LOCAL_HOSTS = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  function isRemote(req) {
    if (req.headers["cf-connecting-ip"] || req.headers["cf-ray"]) return true;
    return !LOCAL_HOSTS.has(String(req.headers.host || "").toLowerCase());
  }
  const clientIp = (req) => String(req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "?");
  const tokenHash = (t) => crypto.createHash("sha256").update(t).digest("hex");
  // O app do celular se identifica com um código fixo do aparelho e o nome do modelo
  const appInfo = (ua) => { const m = /CentralMobileApp\/[\d.]+ \(dev=([A-Za-z0-9-]{8,64}); nome=([^)]{0,60})\)/.exec(ua || ""); return m ? { dev: m[1], nome: m[2].trim() } : {}; };
  function readCookie(req) {
    const m = String(req.headers.cookie || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{20,})`));
    return m ? m[1] : null;
  }
  function session(req) {
    const t = readCookie(req); if (!t) return null;
    const s = R.sessions[tokenHash(t)]; if (!s) return null;
    if (Date.now() - s.created > SESSION_DAYS * 864e5) { delete R.sessions[tokenHash(t)]; saveConfig(); return null; }
    if (Date.now() - s.lastSeen > 60000) { s.lastSeen = Date.now(); saveConfig(); }
    return s;
  }

  // ---- Páginas e rotas públicas ----
  const loginPage = (msg = "") => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(brand().name)} · Entrar</title>${brand().logo ? `<link rel="icon" href="/marca/logo.png">` : ""}
<meta name="robots" content="noindex"><style>
:root{--bg:#f8f8f7;--fg:#1a1a19;--muted:#6b6b66;--line:#e4e4e0;--card:#fff;--ink:#1a1a19;--bad:#c2372b}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--fg:#ecece8;--muted:#9a9a94;--line:#2d2d2b;--card:#1f1f1e;--ink:#ecece8}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:16px}
form{width:100%;max-width:360px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:28px;display:flex;flex-direction:column;gap:14px}
.logo{width:48px;height:48px;object-fit:contain;border-radius:12px;background:var(--ink);color:var(--bg);display:grid;place-items:center;font-weight:700;font-size:20px}
h1{font-size:20px;margin:0}p{margin:0;color:var(--muted);font-size:14px}
input{font:inherit;padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:transparent;color:inherit}
button{font:inherit;font-weight:600;padding:12px;border:0;border-radius:10px;background:var(--ink);color:var(--bg);cursor:pointer}
.err{color:var(--bad);font-size:14px}</style></head><body>
<form method="post" action="/entrar">${brand().logo ? `<img class="logo" src="/marca/logo.png" alt="">` : `<div class="logo">${esc(brand().name.trim()[0] || "C")}</div>`}<h1>${esc(brand().name)}</h1><p>Digite a senha de acesso que você criou no computador.</p>
<input type="password" name="senha" autocomplete="current-password" placeholder="Senha" autofocus required minlength="8">
${msg ? `<div class="err">${msg}</div>` : ""}<button type="submit">Entrar</button></form></body></html>`;

  async function readForm(req) {
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > 4096) break; chunks.push(c); }
    return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
  }
  const html = (res, code, body, headers = {}) => { res.writeHead(code, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer", ...headers }); res.end(body); };

  // Returns true when the request was handled (blocked or login), false to let the Central serve it.
  async function guard(req, res, u) {
    if (!isRemote(req)) return false;
    if (u.pathname.startsWith("/webhook/")) return false; // Webhooks da Meta sao publicos e assinados via HMAC
    if (u.pathname === "/conector-retorno" && req.method === "GET") return false; // volta do login de conector (validada pelo "state" aleatório do pedido)
    if (!R.enabled || !R.pass) { html(res, 403, "Acesso de outro lugar está desligado."); return true; }
    if (u.pathname === "/entrar" && req.method === "POST") {
      const ip = clientIp(req); const f = fails.get(ip);
      if (f && f.until > Date.now()) { html(res, 429, loginPage("Muitas tentativas. Espere 15 minutos.")); return true; }
      const form = await readForm(req);
      if (!checkPass(form.get("senha") || "")) {
        const n = (f?.n || 0) + 1; fails.set(ip, { n, until: n >= 5 ? Date.now() + 15 * 60000 : 0 });
        log(`Acesso remoto: senha errada de ${ip}`);
        html(res, 401, loginPage(n >= 5 ? "Muitas tentativas. Espere 15 minutos." : "Senha incorreta.")); return true;
      }
      fails.delete(ip);
      const t = crypto.randomBytes(32).toString("base64url");
      const id = crypto.randomBytes(6).toString("hex");
      const fullUa = String(req.headers["user-agent"] || ""); const app = appInfo(fullUa);
      // Mesmo celular entrando de novo: substitui a entrada antiga em vez de criar outro "aparelho".
      // Aparelhos sem uso há mais de 30 dias também saem da lista.
      for (const [k, s0] of Object.entries(R.sessions)) {
        if ((app.dev && s0.dev === app.dev) || Date.now() - (s0.lastSeen || 0) > 30 * 864e5) delete R.sessions[k];
      }
      R.sessions[tokenHash(t)] = { id, ua: fullUa.slice(0, 160), ip, created: Date.now(), lastSeen: Date.now(), ...(app.dev ? { dev: app.dev, nome: app.nome } : {}) };
      saveConfig(); changed(); log(`Acesso remoto: novo aparelho conectado (${ip})`);
      res.writeHead(303, { location: "/", "set-cookie": `${COOKIE}=${t}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}`, "cache-control": "no-store" });
      res.end(); return true;
    }
    if (u.pathname === "/sair") {
      const t = readCookie(req); if (t) { delete R.sessions[tokenHash(t)]; saveConfig(); changed(); }
      res.writeHead(303, { location: "/entrar", "set-cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` }); res.end(); return true;
    }
    if (session(req)) return false;
    if (u.pathname.startsWith("/api/")) { res.writeHead(401, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "faça login de novo", code: "login" })); return true; }
    html(res, 200, loginPage()); return true;
  }

  // ---- Endereço público ----
  // O conector roda separado da Central (processo próprio): reiniciar ou fechar a Central não derruba o link.
  // A cada minuto o link é testado de fora; se cair, o conector é reaberto sozinho.
  const LOG = path.join(dir, "motor", "tunel.log");
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  async function reachable(url) {
    if (process.env.CENTRAL_TUNNEL_BIN) return true; // testes: o endereço falso não existe na internet
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
    try { const r = await fetch(url + "/entrar", { signal: ctl.signal, redirect: "manual" }); return r.status < 500; } catch { return false; } finally { clearTimeout(t); }
  }

  function readUrl() { try { const m = fs.readFileSync(LOG, "utf8").match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g); return m ? m[m.length - 1] : ""; } catch { return ""; } }
  let health = null, downs = 0;
  function watch() {
    clearInterval(health);
    health = setInterval(async () => {
      if (!R.enabled || !T.url) return;
      const ok = alive(R.tunnel?.pid) && (R.fixed ? true : await reachable(T.url));
      if (ok) { downs = 0; if (T.state !== "on") { T.state = "on"; T.detail = ""; changed(); } return; }
      downs++;
      if (downs >= 2) { log("Acesso remoto: link caiu, reabrindo…"); downs = 0; kill(); T.url = ""; start().catch(e => log("Acesso remoto: " + e.message)); }
    }, 60000);
  }
  function kill() { const pid = R.tunnel?.pid; if (pid && alive(pid)) { try { process.kill(pid); } catch {} } R.tunnel = null; saveConfig(); }
  async function start() {
    if (!R.pass) throw new Error("Crie a senha de acesso primeiro.");
    R.enabled = true; saveConfig();
    // Já existe um conector rodando (de antes de reiniciar a Central)? Reaproveita o mesmo link.
    if (R.tunnel?.pid && alive(R.tunnel.pid) && R.tunnel.url) {
      T.url = R.tunnel.url; await computeQr(T.url); T.state = "on"; T.detail = ""; changed(); watch();
      if (await reachable(T.url)) return pub();
      kill(); T.url = ""; T.qrDataUrl = "";
    }
    let bin;
    try { bin = process.env.CENTRAL_TUNNEL_BIN || await ensureCloudflared(); }
    catch (e) { T.state = "error"; T.detail = e.message; changed(); throw e; }
    function resolveToken() {
      if (R.fixed?.tokenEnc) return decryptTunnelToken(R.fixed.tokenEnc);
      if (R.fixed?.token) return R.fixed.token;
      return "";
    }
    const resolvedTok = resolveToken();
    // Endereço fixo no seu domínio (túnel nomeado da Cloudflare): o link nunca muda.
    if (resolvedTok && R.fixed?.host) {
      T.state = "starting"; T.detail = "Conectando o endereço fixo…"; changed();
      fs.mkdirSync(path.dirname(LOG), { recursive: true }); try { fs.writeFileSync(LOG, ""); } catch {}
      const p = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`, "--logfile", LOG, "--loglevel", "info", "run"], { windowsHide: true, detached: true, stdio: "ignore", env: { ...process.env, TUNNEL_TOKEN: resolvedTok } });
      p.unref();
      const url = "https://" + R.fixed.host;
      R.tunnel = { pid: p.pid, url, at: Date.now(), fixed: true }; saveConfig();
      for (let i = 0; i < 45; i++) { await new Promise(r => setTimeout(r, 1000)); if (!alive(p.pid)) break; if (i > 3 && await reachable(url)) break; }
      if (!alive(p.pid)) { T.state = "error"; T.detail = "O túnel fixo não conectou. Confira o token do túnel."; changed(); kill(); throw new Error(T.detail); }
      T.url = url; await computeQr(T.url); T.state = "on"; T.detail = ""; changed(); log("Acesso remoto (fixo): " + url); watch();
      return pub();
    }
    T.state = "starting"; T.detail = "Abrindo o endereço…"; changed();
    fs.mkdirSync(path.dirname(LOG), { recursive: true }); try { fs.writeFileSync(LOG, ""); } catch {}
    const p = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`, "--logfile", LOG, "--loglevel", "info"], { windowsHide: true, detached: true, stdio: "ignore" });
    p.unref();
    R.tunnel = { pid: p.pid, url: "", at: Date.now() }; saveConfig();
    for (let i = 0; i < 60 && !T.url; i++) {
      await new Promise(r => setTimeout(r, 1000));
      const u = readUrl(); if (u) { T.url = u; await computeQr(T.url); R.tunnel.url = u; saveConfig(); }
      if (!alive(p.pid)) break;
    }
    if (!T.url) { T.state = "error"; T.detail = "O conector não abriu o endereço. Tente de novo."; changed(); kill(); throw new Error(T.detail); }
    T.state = "on"; T.detail = ""; changed(); log("Acesso remoto: " + T.url); watch();
    return pub();
  }
  // Liga/desliga o endereço fixo. O token fica só no config.json deste computador.
  async function setFixed({ host, token, clear }) {
    if (clear) { R.fixed = null; }
    else {
      host = String(host || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      token = String(token || "").trim();
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new Error("Endereço inválido (ex.: central.seudominio.com.br).");
      if (token.length < 50) throw new Error("Token do túnel inválido.");
      R.fixed = { host, tokenEnc: encryptTunnelToken(token) };
    }
    saveConfig();
    if (R.enabled) { kill(); T.url = ""; T.qrDataUrl = ""; return await start(); }
    changed(); return pub();
  }
  function stop() { R.enabled = false; clearInterval(health); kill(); T.state = "off"; T.url = ""; T.qrDataUrl = ""; changed(); return pub(); }
  function forgetDevices() { R.sessions = {}; saveConfig(); changed(); return pub(); }
  function forgetDevice(id) { for (const [k, s] of Object.entries(R.sessions)) if (s.id === id) delete R.sessions[k]; saveConfig(); changed(); return pub(); }
  function boot() { if (R.enabled && R.pass) start().catch(e => log("Acesso remoto: " + e.message)); }
  // Fechar ou reiniciar a Central não derruba o link: o conector continua e é reaproveitado na próxima partida.
  function shutdown() { clearInterval(health); }

  return { guard, isRemote, status: pub, setPassword, setFixed, start, stop, forgetDevices, forgetDevice, boot, shutdown };
}
