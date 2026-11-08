// Portal da versão na nuvem: login dos clientes e um "computador na nuvem" isolado para cada um.
// O cliente entra pelo navegador ou celular; o portal liga o computador dele, encaminha tudo e desliga quando fica parado.
// Escala: vários servidores (HOSTS) com Docker; o portal escolhe o que tiver vaga. Sem dependências: só Node 22+.
//
// Variáveis (arquivo .env):
//   PORTAL_SECRET   segredo entre o portal e os computadores (obrigatório, longo e aleatório)
//   SESSION_SECRET  segredo para assinar o login (obrigatório)
//   APP_NAME        nome da sua marca
//   DRIVER          docker (produção) | processo (teste em uma máquina só, sem Docker)
//   IMAGE           imagem do app (padrão cda-app:latest)
//   HOSTS           JSON: [{"nome":"s1","docker":"unix:///var/run/docker.sock","max":6}]  (ip: "10.0.0.2" para servidores extras)
//   NETWORK         rede Docker compartilhada com o portal (padrão cda)
//   IDLE_MIN        minutos parado até desligar o computador do cliente (padrão 30)
//   MEMORIA_MB      memória de cada computador (padrão 1536)   CPUS (padrão 1)
//   CADASTRO        aberto | fechado (padrão aberto)
//   ADMIN_TOKEN     senha da página /portal/admin (opcional)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = (k, d = "") => (process.env[k] ?? d);
const PORT = Number(env("PORT", "8080"));
const DATA = path.resolve(env("DATA_DIR", path.join(HERE, "dados")));
const PORTAL_SECRET = env("PORTAL_SECRET");
const SESSION_SECRET = env("SESSION_SECRET");
const APP = env("APP_NAME", "Central de Agentes");
const DRIVER = env("DRIVER", "docker");
const IMAGE = env("IMAGE", "cda-app:latest");
const NETWORK = env("NETWORK", "cda");
const IDLE_MIN = Number(env("IDLE_MIN", "30"));
const MEM_MB = Number(env("MEMORIA_MB", "1536"));
const CPUS = Number(env("CPUS", "1"));
const CADASTRO = env("CADASTRO", "aberto");
const ADMIN_TOKEN = env("ADMIN_TOKEN");
const APP_DIR = path.resolve(env("APP_DIR", path.join(HERE, "..", "app")));
let HOSTS; try { HOSTS = JSON.parse(env("HOSTS", "") || "null"); } catch { HOSTS = null; }
HOSTS ||= [{ nome: "principal", docker: "unix:///var/run/docker.sock", max: Number(env("MAX_POR_SERVIDOR", "6")) }];
if (PORTAL_SECRET.length < 24 || SESSION_SECRET.length < 24) { console.error("Defina PORTAL_SECRET e SESSION_SECRET (24+ caracteres aleatórios) no .env"); process.exit(1); }
fs.mkdirSync(DATA, { recursive: true });
const log = (...a) => console.log(new Date().toISOString(), ...a);

/* ---------------- Banco (SQLite embutido no Node) ---------------- */
const { DatabaseSync } = await import("node:sqlite");
const db = new DatabaseSync(path.join(DATA, "portal.db"));
db.exec(`CREATE TABLE IF NOT EXISTS usuarios (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, nome TEXT, hash TEXT NOT NULL, salt TEXT NOT NULL,
  criado INTEGER, host TEXT, ultimo_uso INTEGER, sempre_ligado INTEGER DEFAULT 0, bloqueado INTEGER DEFAULT 0)`);
const q = {
  byEmail: db.prepare("SELECT * FROM usuarios WHERE email = ?"),
  byId: db.prepare("SELECT * FROM usuarios WHERE id = ?"),
  insert: db.prepare("INSERT INTO usuarios (id, email, nome, hash, salt, criado) VALUES (?, ?, ?, ?, ?, ?)"),
  setHost: db.prepare("UPDATE usuarios SET host = ? WHERE id = ?"),
  touch: db.prepare("UPDATE usuarios SET ultimo_uso = ? WHERE id = ?"),
  all: db.prepare("SELECT id, email, nome, criado, host, ultimo_uso, sempre_ligado, bloqueado FROM usuarios ORDER BY criado DESC"),
  setFlag: db.prepare("UPDATE usuarios SET sempre_ligado = ?, bloqueado = ? WHERE id = ?"),
  alwaysOn: db.prepare("SELECT id FROM usuarios WHERE sempre_ligado = 1 AND bloqueado = 0"),
};
const hashPass = (pass, salt) => crypto.scryptSync(String(pass), salt, 64).toString("hex");
const checkPass = (u, pass) => { const a = Buffer.from(hashPass(pass, u.salt), "hex"), b = Buffer.from(u.hash, "hex"); return a.length === b.length && crypto.timingSafeEqual(a, b); };

/* ---------------- Sessão (cookie assinado) ---------------- */
const b64 = (x) => Buffer.from(x).toString("base64url");
const sign = (x) => crypto.createHmac("sha256", SESSION_SECRET).update(x).digest("base64url");
function makeSession(uid) { const p = b64(JSON.stringify({ uid, exp: Date.now() + 30 * 864e5 })); return p + "." + sign(p); }
function readSession(req) {
  const c = String(req.headers.cookie || "").split(/;\s*/).find(x => x.startsWith("cda_s="));
  if (!c) return null;
  const [p, s] = c.slice(6).split(".");
  if (!p || !s) return null;
  const a = Buffer.from(sign(p)), b = Buffer.from(s);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const d = JSON.parse(Buffer.from(p, "base64url").toString()); if (d.exp < Date.now()) return null; const u = q.byId.get(d.uid); return u && !u.bloqueado ? u : null; } catch { return null; }
}
const secureCookie = (req) => (req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "");
const setCookie = (req, res, v, maxAge) => res.setHeader("set-cookie", `cda_s=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secureCookie(req)}`);

/* ---------------- Proteção contra tentativas de senha ---------------- */
const tries = new Map();
function limited(ip) { const t = tries.get(ip) || { n: 0, at: Date.now() }; if (Date.now() - t.at > 15 * 60000) { t.n = 0; t.at = Date.now(); } return t.n >= 10; }
function failed(ip) { const t = tries.get(ip) || { n: 0, at: Date.now() }; t.n++; tries.set(ip, t); }
const ipOf = (req) => String(req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();

/* ---------------- Computadores na nuvem (drivers) ---------------- */
// Docker: conversa com a API do Docker de cada servidor (socket local ou rede privada).
function dockerApi(host, method, p, body) {
  return new Promise((resolve, reject) => {
    const u = String(host.docker || "unix:///var/run/docker.sock");
    const opts = u.startsWith("unix://") ? { socketPath: u.slice(7) } : (() => { const x = new URL(u); return { hostname: x.hostname, port: x.port || 2375 }; })();
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const r = http.request({ ...opts, method, path: "/v1.43" + p, headers: { "content-type": "application/json", ...(data ? { "content-length": data.length } : {}) }, timeout: 60000 }, (res) => {
      let t = ""; res.on("data", (c) => t += c); res.on("end", () => { let j = null; try { j = t ? JSON.parse(t) : null; } catch {} resolve({ status: res.statusCode, body: j, text: t }); });
    });
    r.on("error", reject); r.on("timeout", () => r.destroy(new Error("docker sem resposta")));
    if (data) r.write(data); r.end();
  });
}
const CFG_HASH = crypto.createHash("sha256").update([PORTAL_SECRET, IMAGE, env("IMAGE_VERSAO"), MEM_MB, CPUS].join("|")).digest("hex").slice(0, 16);
const instEnv = (u) => [`CDA_NUVEM=1`, `CDA_DATA=/dados`, `CDA_HOST=0.0.0.0`, `PORT=4173`, `NO_OPEN=1`, `CDA_PORTAL_SECRET=${PORTAL_SECRET}`, `CDA_MACHINE=${u.id}`];
const docker = {
  name: (u) => "cda-" + u.id,
  async running(host) { const r = await dockerApi(host, "GET", `/containers/json?filters=${encodeURIComponent(JSON.stringify({ label: ["cda=1"], status: ["running"] }))}`); return Array.isArray(r.body) ? r.body.length : 0; },
  async pickHost(u) {
    if (u.host) { const h = HOSTS.find(x => x.nome === u.host); if (h) return h; }
    let best = null, free = -1;
    for (const h of HOSTS) { try { const n = await docker.running(h); const f = (h.max || 6) - n; if (f > free) { free = f; best = h; } } catch (e) { log("servidor sem resposta:", h.nome, e.message); } }
    if (!best) throw new Error("Nenhum servidor disponível agora.");
    if (free <= 0) throw new Error("Todos os servidores estão cheios. Tente em alguns minutos.");
    q.setHost.run(best.nome, u.id); return best;
  },
  async start(u) {
    const h = await docker.pickHost(u); const name = docker.name(u);
    // Configuração mudou (segredo, versão do app, memória)? Recria o computador; os dados ficam no volume.
    const ins = await dockerApi(h, "GET", `/containers/${name}/json`);
    if (ins.status === 200 && ins.body?.Config?.Labels?.["cda.cfg"] !== CFG_HASH) { await dockerApi(h, "DELETE", `/containers/${name}?force=true`); log("computador recriado com a configuração nova:", u.email); }
    let r = await dockerApi(h, "POST", `/containers/${name}/start`);
    if (r.status === 404) {
      const body = {
        Image: IMAGE, Hostname: "computador", Env: instEnv(u), Labels: { cda: "1", "cda.uid": u.id, "cda.cfg": CFG_HASH }, ExposedPorts: { "4173/tcp": {} },
        HostConfig: {
          Binds: [`cda-${u.id}:/dados`], NetworkMode: h.ip ? "bridge" : NETWORK, Memory: MEM_MB * 1048576, NanoCpus: Math.round(CPUS * 1e9),
          PidsLimit: 1024, ShmSize: 512 * 1048576, SecurityOpt: ["no-new-privileges"], CapDrop: ["ALL"], RestartPolicy: { Name: "no" },
          ...(h.ip ? { PortBindings: { "4173/tcp": [{ HostIp: h.ip, HostPort: "" }] } } : {}),
        },
      };
      const c = await dockerApi(h, "POST", `/containers/create?name=${name}`, body);
      if (c.status >= 300) throw new Error("Não consegui criar o computador: " + (c.body?.message || c.status));
      r = await dockerApi(h, "POST", `/containers/${name}/start`);
    }
    if (r.status >= 300 && r.status !== 304) throw new Error("Não consegui ligar o computador: " + (r.body?.message || r.status));
    return docker.url(u, h);
  },
  async url(u, h) {
    if (!h.ip) return `http://${docker.name(u)}:4173`;
    const i = await dockerApi(h, "GET", `/containers/${docker.name(u)}/json`);
    const port = i.body?.NetworkSettings?.Ports?.["4173/tcp"]?.[0]?.HostPort;
    if (!port) throw new Error("computador sem porta");
    return `http://${h.ip}:${port}`;
  },
  async stop(u) { const h = HOSTS.find(x => x.nome === u.host) || HOSTS[0]; await dockerApi(h, "POST", `/containers/${docker.name(u)}/stop?t=15`); },
  async remove(u) { const h = HOSTS.find(x => x.nome === u.host) || HOSTS[0]; await dockerApi(h, "DELETE", `/containers/${docker.name(u)}?force=true`); },
};
// Processo: para testar numa máquina só, sem Docker (cada cliente vira um processo com portas próprias).
const procs = new Map(); let nextBase = 0;
const processo = {
  async start(u) {
    const cur = procs.get(u.id); if (cur && cur.child.exitCode === null) return cur.url;
    const k = nextBase++; const port = 20000 + k * 10;
    const dir = path.join(DATA, "clientes", u.id); fs.mkdirSync(dir, { recursive: true });
    const e = { ...process.env, ...Object.fromEntries(instEnv(u).map(x => [x.split("=")[0], x.slice(x.indexOf("=") + 1)])), CDA_DATA: dir, CDA_HOST: "127.0.0.1", PORT: String(port), CDA_MOTOR_PORT: String(port + 1), CDA_CDP_PORT: String(port + 2), CDA_WEBHOOK_PORT: String(port + 3) };
    const child = spawn(process.execPath, [path.join(APP_DIR, "servidor.mjs")], { cwd: APP_DIR, env: e, stdio: ["ignore", "ignore", "ignore"] });
    const url = `http://127.0.0.1:${port}`; procs.set(u.id, { child, url });
    child.on("exit", () => { if (procs.get(u.id)?.child === child) procs.delete(u.id); });
    return url;
  },
  async stop(u) { const p = procs.get(u.id); if (p) { p.child.kill(); procs.delete(u.id); } },
  async remove(u) { await processo.stop(u); },
};
const D = DRIVER === "processo" ? processo : docker;

// Estado dos computadores: liga sob demanda e espera ficar pronto.
const live = new Map(); // uid -> { url, ready, starting, seen }
function ping(url) {
  return new Promise((resolve) => {
    const x = new URL(url);
    const r = http.request({ hostname: x.hostname, port: x.port, path: "/marca/logo.png", method: "GET", headers: { "x-cda-portal": PORTAL_SECRET, host: `127.0.0.1:${x.port}` }, timeout: 2000 }, (res) => { res.resume(); resolve(true); });
    r.on("error", () => resolve(false)); r.on("timeout", () => { r.destroy(); resolve(false); }); r.end();
  });
}
async function ensure(u) {
  let s = live.get(u.id);
  if (s?.ready) { s.seen = Date.now(); return s; }
  if (s?.starting) return s;
  if (s?.error && Date.now() - s.errAt < 20000) return s; // mostra o erro por um tempo antes de tentar de novo
  s = { ready: false, seen: Date.now(), starting: null };
  live.set(u.id, s);
  s.starting = (async () => {
    try {
      s.url = await D.start(u);
      for (let i = 0; i < 180; i++) { if (await ping(s.url)) { s.ready = true; log("computador pronto:", u.email); return; } await new Promise(r => setTimeout(r, 1000)); }
      throw new Error("o computador demorou demais para ligar");
    } catch (e) { s.error = e.message; s.errAt = Date.now(); log("erro ao ligar", u.email, e.message); }
    finally { s.starting = null; }
  })();
  return s;
}
// Desliga quem ficou parado (os dados continuam no volume; liga de novo no próximo acesso).
setInterval(async () => {
  const keep = new Set(q.alwaysOn.all().map(r => r.id));
  for (const [uid, s] of live) {
    if (!s.ready || keep.has(uid) || Date.now() - s.seen < IDLE_MIN * 60000) continue;
    const u = q.byId.get(uid); live.delete(uid);
    try { await D.stop(u); log("desligado por inatividade:", u.email); } catch (e) { log("erro ao desligar", uid, e.message); }
  }
}, 60000);
// Clientes "sempre ligados" (rotinas e canais 24 h) sobem junto com o portal.
setTimeout(() => { for (const r of q.alwaysOn.all()) { const u = q.byId.get(r.id); if (u) ensure(u); } }, 5000);

/* ---------------- Encaminhamento para o computador do cliente ---------------- */
function proxy(req, res, s) {
  const x = new URL(s.url);
  const headers = { ...req.headers, host: `127.0.0.1:${x.port}`, "x-cda-portal": PORTAL_SECRET };
  for (const h of Object.keys(headers)) if (/^(cf-|x-forwarded-|cookie$)/i.test(h)) delete headers[h];
  const up = http.request({ hostname: x.hostname, port: x.port, path: req.url, method: req.method, headers }, (r) => {
    const h = { ...r.headers }; delete h["set-cookie"];
    res.writeHead(r.statusCode, h); r.pipe(res);
  });
  up.on("error", (e) => { log("proxy:", e.message); live.delete(s.uid); if (!res.headersSent) { res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "O seu computador na nuvem reiniciou. Tente de novo em instantes." })); } else res.end(); });
  req.pipe(up);
  res.on("close", () => { if (!res.writableFinished) up.destroy(); });
}

/* ---------------- Páginas do portal ---------------- */
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const LOGO = [path.join(HERE, "logo.png"), path.join(APP_DIR, "marca", "logo.png")].find(f => fs.existsSync(f));
function page(title, body) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover"><meta name="theme-color" content="#121e19"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><title>${esc(title)} · ${esc(APP)}</title><link rel="manifest" href="/manifest.webmanifest">${LOGO ? `<link rel="icon" href="/portal/logo.png"><link rel="apple-touch-icon" href="/portal/logo.png">` : ""}
<style>:root{--bg:#f6f5f2;--card:#fff;--tx:#1a1a19;--mute:#6b6b66;--line:#e4e2dc;--pri:#1f4e3d;--bad:#c2372b}@media (prefers-color-scheme:dark){:root{--bg:#141413;--card:#1f1f1d;--tx:#ecebe6;--mute:#a3a29c;--line:#34332f}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;background:var(--bg);color:var(--tx);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:max(16px,env(safe-area-inset-top,16px)) 16px max(16px,env(safe-area-inset-bottom,16px))}
.card{width:100%;max-width:380px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:28px}.brand{display:flex;align-items:center;gap:10px;margin-bottom:18px}.brand img{width:36px;height:36px;border-radius:9px}.brand b{font-size:18px}
h1{font-size:20px;margin:0 0 6px}p{color:var(--mute);margin:0 0 16px;font-size:14px}label{display:block;font-size:13px;font-weight:600;margin:12px 0 4px}input{width:100%;font:inherit;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:transparent;color:inherit}
button{width:100%;margin-top:18px;font:inherit;font-weight:600;padding:12px;border:0;border-radius:10px;background:var(--pri);color:#fff;cursor:pointer}.err{color:var(--bad);font-size:14px;margin-top:10px}.alt{text-align:center;margin-top:16px;font-size:14px}a{color:var(--pri)}
.spin{width:36px;height:36px;border:3px solid var(--line);border-top-color:var(--pri);border-radius:50%;animation:s 1s linear infinite;margin:8px auto 16px}@keyframes s{to{transform:rotate(360deg)}}</style><script>if('serviceWorker' in navigator){window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{});});}</script></head>
<body><main class="card"><div class="brand">${LOGO ? `<img src="/portal/logo.png" alt="">` : ""}<b>${esc(APP)}</b></div>${body}</main></body></html>`;
}
const html = (res, code, h, extra = {}) => { res.writeHead(code, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "same-origin", ...extra }); res.end(h); };
const json = (res, code, o) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(o)); };
async function form(req) { let t = ""; for await (const c of req) { t += c; if (t.length > 20000) break; } return Object.fromEntries(new URLSearchParams(t)); }
const loginPage = (err = "", email = "") => page("Entrar", `<h1>Entrar</h1><p>Acesse o seu ${esc(APP)}.</p><form method="post" action="/entrar"><label for="e">E-mail</label><input id="e" name="email" type="email" autocomplete="email" required value="${esc(email)}"><label for="p">Senha</label><input id="p" name="senha" type="password" autocomplete="current-password" required>${err ? `<div class="err">${esc(err)}</div>` : ""}<button>Entrar</button></form>${CADASTRO === "aberto" ? `<div class="alt">Ainda não tem conta? <a href="/criar-conta">Criar conta grátis</a></div>` : ""}`);
const signupPage = (err = "", email = "", nome = "") => page("Criar conta", `<h1>Criar conta</h1><p>Comece o teste grátis. Não precisa instalar nada.</p><form method="post" action="/criar-conta"><label for="n">Seu nome</label><input id="n" name="nome" autocomplete="name" required value="${esc(nome)}"><label for="e">E-mail</label><input id="e" name="email" type="email" autocomplete="email" required value="${esc(email)}"><label for="p">Senha (8 ou mais caracteres)</label><input id="p" name="senha" type="password" autocomplete="new-password" minlength="8" required>${err ? `<div class="err">${esc(err)}</div>` : ""}<button>Criar conta</button></form><div class="alt">Já tem conta? <a href="/entrar">Entrar</a></div>`);
const startingPage = () => page("Ligando", `<div class="spin"></div><h1 style="text-align:center">Ligando o seu computador na nuvem…</h1><p style="text-align:center">Na primeira vez leva até um minuto. A página abre sozinha.</p><script>(async function w(){try{const r=await fetch("/portal/estado",{cache:"no-store"});const j=await r.json();if(j.pronto)return location.reload();if(j.erro){document.querySelector("h1").textContent="Não deu para ligar agora";document.querySelector("p").textContent=j.erro+" Vou tentar de novo sozinho.";document.querySelector(".spin").style.display="none";setTimeout(()=>location.reload(),20000);return}}catch(e){}setTimeout(w,1500)})()</script>`);

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x"); const p = u.pathname;
  try {
    if (p === "/saude") return json(res, 200, { ok: true, computadores: [...live.values()].filter(s => s.ready).length });
    if (p === "/portal/logo.png" && LOGO) { res.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=3600" }); return res.end(fs.readFileSync(LOGO)); }
    if (p === "/manifest.webmanifest" && req.method === "GET") {
      const mf = {
        name: APP,
        short_name: APP.split(" ")[0] || "Central",
        description: "Seu assistente autônomo na nuvem e no computador.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "any",
        background_color: "#0f1915",
        theme_color: "#121e19",
        icons: [
          { src: "/portal/logo.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
          { src: "/portal/logo.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }
        ]
      };
      res.writeHead(200, { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "public, max-age=86400" });
      return res.end(JSON.stringify(mf, null, 2));
    }
    if (p === "/sw.js" && req.method === "GET") {
      const sw = `const CACHE_NAME='cda-portal-v1';self.addEventListener('install',e=>{self.skipWaiting()});self.addEventListener('activate',e=>{e.waitUntil(clients.claim())});self.addEventListener('fetch',e=>{if(e.request.url.includes('/portal/')||e.request.url.includes('/entrar')||e.request.url.includes('/criar-conta'))return;e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)));});`;
      res.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=86400" });
      return res.end(sw);
    }
    if (p === "/entrar" && req.method === "GET") return html(res, 200, loginPage());
    if (p === "/entrar" && req.method === "POST") {
      const ip = ipOf(req); if (limited(ip)) return html(res, 429, loginPage("Muitas tentativas. Espere 15 minutos."));
      const f = await form(req); const email = String(f.email || "").trim().toLowerCase();
      const user = q.byEmail.get(email);
      if (!user || !checkPass(user, f.senha || "") || user.bloqueado) { failed(ip); return html(res, 401, loginPage("E-mail ou senha incorretos.", email)); }
      setCookie(req, res, makeSession(user.id), 30 * 86400); ensure(user);
      res.writeHead(303, { location: "/" }); return res.end();
    }
    if (p === "/criar-conta" && req.method === "GET") return CADASTRO === "aberto" ? html(res, 200, signupPage()) : (res.writeHead(303, { location: "/entrar" }), res.end());
    if (p === "/criar-conta" && req.method === "POST" && CADASTRO === "aberto") {
      const ip = ipOf(req); if (limited(ip)) return html(res, 429, signupPage("Muitas tentativas. Espere 15 minutos."));
      const f = await form(req); const email = String(f.email || "").trim().toLowerCase(); const nome = String(f.nome || "").trim().slice(0, 80);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return html(res, 400, signupPage("E-mail inválido.", email, nome));
      if (String(f.senha || "").length < 8) return html(res, 400, signupPage("A senha precisa ter 8 ou mais caracteres.", email, nome));
      if (q.byEmail.get(email)) { failed(ip); return html(res, 409, signupPage("Já existe uma conta com este e-mail.", email, nome)); }
      const id = crypto.randomBytes(12).toString("hex"); const salt = crypto.randomBytes(16).toString("hex");
      q.insert.run(id, email, nome, hashPass(f.senha, salt), salt, Date.now());
      log("nova conta:", email);
      setCookie(req, res, makeSession(id), 30 * 86400); ensure(q.byId.get(id));
      res.writeHead(303, { location: "/" }); return res.end();
    }
    if (p === "/sair") { setCookie(req, res, "", 0); res.writeHead(303, { location: "/entrar" }); return res.end(); }
    // Painel do dono do portal (opcional): lista clientes e liga/desliga computadores.
    if (p.startsWith("/portal/admin")) {
      if (!ADMIN_TOKEN) return json(res, 404, { error: "não encontrado" });
      const auth = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      const a = Buffer.from(auth), b = Buffer.from(ADMIN_TOKEN);
      if (p === "/portal/admin" && req.method === "GET") return html(res, 200, page("Admin", `<h1>Clientes</h1><p>Digite o ADMIN_TOKEN.</p><input id="t" type="password"><button onclick="go()">Ver</button><pre id="o" style="font-size:12px;white-space:pre-wrap"></pre><script>async function go(){const r=await fetch("/portal/admin/clientes",{headers:{authorization:"Bearer "+document.getElementById("t").value}});document.getElementById("o").textContent=JSON.stringify(await r.json(),null,1)}</script>`));
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return json(res, 401, { error: "token inválido" });
      if (p === "/portal/admin/clientes") return json(res, 200, { clientes: q.all.all().map(r => ({ ...r, ligado: !!live.get(r.id)?.ready })) });
      if (p === "/portal/admin/cliente" && req.method === "POST") {
        let t = ""; for await (const c of req) t += c; const b2 = JSON.parse(t || "{}"); const user = q.byId.get(String(b2.id));
        if (!user) return json(res, 404, { error: "cliente não encontrado" });
        q.setFlag.run(b2.sempre_ligado ? 1 : 0, b2.bloqueado ? 1 : 0, user.id);
        if (b2.bloqueado || b2.desligar) { live.delete(user.id); await D.stop(user).catch(() => {}); }
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: "não encontrado" });
    }
    // Daqui para baixo, só com login.
    const user = readSession(req);
    if (!user) {
      if (p.startsWith("/api/")) return json(res, 401, { error: "faça login de novo", code: "login" });
      res.writeHead(303, { location: "/entrar" }); return res.end();
    }
    q.touch.run(Date.now(), user.id);
    const s = await ensure(user); s.uid = user.id;
    if (p === "/portal/estado") return json(res, 200, { pronto: !!s.ready, erro: s.error || "" });
    if (!s.ready) {
      if (p.startsWith("/api/")) return json(res, 503, { error: "O seu computador na nuvem está ligando. Um instante.", code: "ligando" });
      if (s.error) return html(res, 503, page("Erro", `<h1>Não deu para ligar agora</h1><p>${esc(s.error)}</p><a href="/">Tentar de novo</a>`));
      return html(res, 200, startingPage());
    }
    s.seen = Date.now();
    return proxy(req, res, s);
  } catch (e) {
    log("erro:", e.message);
    if (!res.headersSent) json(res, 500, { error: "Erro no portal." }); else res.end();
  }
});
server.requestTimeout = 0; server.headersTimeout = 60000; // transmissões ao vivo (SSE) ficam abertas
server.listen(PORT, "0.0.0.0", () => log(`Portal ${APP} na porta ${PORT} · driver ${DRIVER} · ${HOSTS.length} servidor(es)`));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { for (const [, p] of procs) p.child.kill(); process.exit(0); });
