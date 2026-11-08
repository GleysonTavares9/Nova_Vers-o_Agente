// Central de Agentes — servidor local (Node 18+, sem dependências).
// Uso: node servidor.mjs   → abre http://127.0.0.1:4173
// Faz: serve a página, guarda as chaves das IAs, alterna entre IAs quando uma falha,
// pesquisa na web, lê páginas, salva arquivos em ./meus-arquivos e conecta ao OpenClaw.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { exec, spawn } from "node:child_process";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createMotor } from "./motor.mjs";
import { createChannels } from "./canais.mjs";
import { createRemote } from "./remoto.mjs";
import { createSupport } from "./suporte.mjs";
import { createBrowserLive } from "./navegador.mjs";
import { createBrand } from "./marca.mjs";
import { buildXlsx } from "./xlsx.mjs";
import { createUpdater } from "./atualizador.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4173);
// Versão na nuvem: cada cliente roda num computador isolado; os dados ficam num volume (CDA_DATA)
// e o acesso só chega pelo portal (CDA_PORTAL_SECRET). Na versão PC nada disso é usado.
const NUVEM = process.env.CDA_NUVEM === "1";
const DATA = process.env.CDA_DATA ? path.resolve(process.env.CDA_DATA) : DIR;
fs.mkdirSync(DATA, { recursive: true });
const CONFIG_PATH = path.join(DATA, "config.json");
const FILES_DIR = path.join(DATA, "meus-arquivos");
const VERSION = "4.1.16";

/* ---------------- Config ---------------- */
const DEFAULT_PROVIDERS = [
  { id: "gemini", name: "Google Gemini", free: true, vision: true, base: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-flash-lite-latest", keyUrl: "https://aistudio.google.com/apikey", enabled: true },
  { id: "groq", name: "Groq", free: true, vision: false, base: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", keyUrl: "https://console.groq.com/keys", enabled: true },
  { id: "openrouter", name: "OpenRouter (modelos grátis)", free: true, vision: false, base: "https://openrouter.ai/api/v1", model: "openai/gpt-oss-120b:free", keyUrl: "https://openrouter.ai/keys", enabled: true },
  { id: "cerebras", name: "Cerebras", free: true, vision: false, base: "https://api.cerebras.ai/v1", model: "gpt-oss-120b", keyUrl: "https://cloud.cerebras.ai", enabled: true },
  { id: "sambanova", name: "SambaNova", free: true, vision: false, base: "https://api.sambanova.ai/v1", model: "DeepSeek-V3.1", keyUrl: "https://cloud.sambanova.ai/apis", enabled: true },
  { id: "aimlapi", name: "AIML API (300+ modelos)", free: false, vision: true, base: "https://api.aimlapi.com/v1", model: "gpt-4o-mini", keyUrl: "https://aimlapi.com/app/keys", enabled: true },
  { id: "ollama", name: "Ollama (no seu PC)", free: true, vision: false, local: true, base: "http://127.0.0.1:11434/v1", model: "llama3.2:latest", keyUrl: "https://ollama.com/download", enabled: true },
  { id: "anthropic", name: "Claude (API, pago)", free: false, vision: true, base: "https://api.anthropic.com/v1", model: "claude-sonnet-5-5", keyUrl: "https://console.anthropic.com/settings/keys", enabled: true },
];
function loadConfig() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")); } catch {}
  const saved = Object.fromEntries((c.providers || []).map(p => [p.id, p]));
  c.providers = DEFAULT_PROVIDERS.map(d => ({ ...d, ...(saved[d.id] ? { key: saved[d.id].key || "", model: saved[d.id].model || d.model, enabled: saved[d.id].enabled ?? d.enabled, base: saved[d.id].base || d.base } : { key: "" }) }));
  c.order = Array.isArray(c.order) && c.order.length ? c.order.filter(id => DEFAULT_PROVIDERS.some(d => d.id === id)) : DEFAULT_PROVIDERS.map(p => p.id);
  // New providers added in an update join the fallback line in their default position.
  DEFAULT_PROVIDERS.forEach((d, i) => { if (!c.order.includes(d.id)) { const prev = DEFAULT_PROVIDERS.slice(0, i).map(x => x.id).filter(id => c.order.includes(id)).pop(); c.order.splice(prev ? c.order.indexOf(prev) + 1 : 0, 0, d.id); } });
  c.openclaw ||= { enabled: true, url: "", token: "" };
  if (!c.device) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    c.device = { pub: publicKey.export({ format: "jwk" }).x, priv: privateKey.export({ format: "pem", type: "pkcs8" }) };
  }
  return c;
}
let CFG = loadConfig();
function saveConfig() { fs.writeFileSync(CONFIG_PATH, JSON.stringify(CFG, null, 2)); }
saveConfig();
const brand = createBrand({ dir: DIR, nuvem: NUVEM, machine: process.env.CDA_MACHINE || "", cfg: CFG, saveConfig, version: VERSION, log: (l) => console.log("  " + l) });
process.env.CDA_APP_NAME = brand.appName();
const usable = (p) => !!(p.enabled && (p.local || p.key));
const publicProvider = (p) => ({ id: p.id, name: p.name, free: p.free, vision: p.vision, local: !!p.local, model: p.model, base: p.base, keyUrl: p.keyUrl, enabled: p.enabled, hasKey: !!p.key, keyHint: p.key ? "••••" + p.key.slice(-4) : "", usable: usable(p) });

/* ---------------- HTTP helpers ---------------- */
function send(res, code, body, type = "application/json; charset=utf-8") {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
async function readBody(req, max = 40 * 1048576) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Error("corpo grande demais"); chunks.push(c); }
  const s = Buffer.concat(chunks).toString("utf8");
  return s ? JSON.parse(s) : {};
}
async function fetchT(url, opts = {}, ms = 120000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}

/* ---------------- LLM with fallback ---------------- */
function hasImages(messages) { return messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === "image_url")); }
async function callProvider(p, body, ms = 120000) {
  const headers = { "content-type": "application/json" };
  if (p.key) headers.authorization = "Bearer " + p.key;
  if (p.id === "openrouter") { headers["HTTP-Referer"] = "http://127.0.0.1"; headers["X-Title"] = "Central de Agentes"; }
  if (p.id === "anthropic") { headers["x-api-key"] = p.key; headers["anthropic-version"] = "2023-06-01"; }
  const payload = { model: p.model, messages: body.messages, temperature: 0.3 };
  if (body.tools && body.tools.length) { payload.tools = body.tools; payload.tool_choice = "auto"; }
  const r = await fetchT(p.base.replace(/\/+$/, "") + "/chat/completions", { method: "POST", headers, body: JSON.stringify(payload) }, ms);
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch { j = null; }
  if (!r.ok) {
    const msg = (j && (j.error?.message || j.message || j.error)) || text.slice(0, 200);
    const e = new Error(`${p.name}: ${r.status} ${typeof msg === "string" ? msg : JSON.stringify(msg)}`.slice(0, 400)); e.status = r.status; throw e;
  }
  const m = j?.choices?.[0]?.message;
  if (!m) throw new Error(`${p.name}: resposta sem mensagem`);
  // Some providers return content as an array of parts.
  if (Array.isArray(m.content)) m.content = m.content.map(x => x.text || "").join("");
  if (j?.usage?.cycle) {
    brand.updateQuota(j.usage.cycle);
  }
  return { message: { content: m.content || "", tool_calls: m.tool_calls || [] }, provider: p.id, providerName: p.name, model: p.model, usage: j?.usage };
}
// Modelos da marca no PC do dono (sem nuvem): cada um puxa as IAs numa ordem diferente.
const TIER_ORDER = {
  rapido: ["groq", "cerebras", "gemini", "sambanova", "ollama", "openrouter", "aimlapi", "anthropic"],
  avancado: ["anthropic", "gemini", "aimlapi", "sambanova", "openrouter", "cerebras", "groq", "ollama"],
};
const TIER_IDS = ["rapido", "padrao", "avancado"];

let CACHED_OLLAMA = null;
let LAST_OLLAMA_CHECK = 0;

async function getOllamaProvider() {
  const now = Date.now();
  if (CACHED_OLLAMA && (now - LAST_OLLAMA_CHECK < 15000)) {
    return CACHED_OLLAMA;
  }
  const cfgOllama = (CFG.providers && CFG.providers.find(p => p.id === "ollama")) || {
    id: "ollama",
    name: "Ollama (no seu PC)",
    base: "http://127.0.0.1:11434/v1",
    model: "llama3.2:latest",
    enabled: true,
    local: true
  };

  async function queryModels() {
    const res = await fetchT("http://127.0.0.1:11434/api/tags", {}, 3000);
    if (!res.ok) return null;
    const data = await res.json();
    const models = (data.models || []).map(m => m.name).filter(n => !n.includes("embed"));
    if (!models.length) return null;
    let chosen = models.find(m => m === cfgOllama.model || m.startsWith((cfgOllama.model || "").split(":")[0]));
    if (!chosen) chosen = models.find(m => /llama3/i.test(m)) || models.find(m => /qwen/i.test(m)) || models.find(m => /gemma/i.test(m)) || models[0];
    return chosen;
  }

  let model = null;
  try {
    model = await queryModels();
  } catch (err) {
    try {
      const { spawn } = await import("child_process");
      const cp = spawn("ollama", ["serve"], { detached: true, stdio: "ignore", windowsHide: true });
      cp.unref();
      await new Promise(r => setTimeout(r, 2000));
      model = await queryModels();
    } catch {}
  }

  if (model) {
    CACHED_OLLAMA = {
      ...cfgOllama,
      model,
      enabled: true,
      local: true
    };
    LAST_OLLAMA_CHECK = now;
    return CACHED_OLLAMA;
  }
  return null;
}

async function chat(body) {
  const tier = TIER_IDS.includes(body.provider) ? body.provider : null;
  const cp = cloudProvider();
  if (cp) {
    // Cliente: sempre a nuvem. A resposta volta só com o nome da marca.
    const t = brand.tiers().find(x => x.id === (tier || "padrao"));
    if (t && !t.allowed) { const e = new Error("Este modelo não está no seu plano. Veja Configurações → Cobrança."); e.code = "plan"; throw e; }
    try {
      // Timeout adequado (60s) para tarefas com pesquisa na web e síntese de documentos
      const r = await callProvider({ ...cp, model: tier || "padrao" }, body, 60000);
      return { ...r, provider: "nuvem", providerName: brand.appName(), model: t?.name || "" };
    }
    catch (e) {
      const msg = String(e.message || e).replace(/^[^:]+:\s*\d+\s*/, "");
      const isNetErr = /fetch failed|econnrefused|enotfound|etimedout|abort|network/i.test(msg);
      if (isNetErr) {
        const ollama = await getOllamaProvider();
        if (ollama) {
          try {
            // No modo offline, remove ferramentas de web (busca/páginas) pois não há internet
            const offlineTools = (body.tools || []).filter(t => !/pesquisar|search|buscar|pagina|page|web/i.test(t.function?.name || ""));
            const offlineBody = {
              ...body,
              tools: offlineTools.length ? offlineTools : undefined
            };
            // Instrução clara em português para resposta imediata
            if (!offlineBody.messages.some(m => m.role === "system")) {
              offlineBody.messages = [{ role: "system", content: "Você é o assistente inteligente da Central de Agentes. Responda de forma ágil, clara e direta em português do Brasil." }, ...offlineBody.messages];
            }
            const r = await callProvider(ollama, offlineBody, 60000);
            return { ...r, provider: "ollama", providerName: `${brand.appName()} (Offline)`, model: ollama.model };
          } catch (oe) {
            console.error("Erro no Ollama offline:", oe.message || oe);
          }
        }
        const err = new Error("Sem conexão com a internet. Verifique sua rede ou inicie o Ollama para rodar offline.");
        err.code = "no_internet";
        throw err;
      }
      const err = new Error(msg);
      err.code = /tokens.*(acabaram|esgotad|atingiu)|tokens_exhausted/i.test(msg) ? "tokens_exhausted" : (e.status === 429 ? "rate_limited" : e.status === 402 ? "license" : "upstream_error");
      throw err;
    }
  }
  // Versão de cliente nunca usa chaves de IA locais (evita usar sem pagar editando arquivos), a menos que offline com Ollama.
  if (!brand.isOwner()) {
    const ollama = await getOllamaProvider();
    if (ollama) {
      try {
        const offlineTools = (body.tools || []).filter(t => !/pesquisar|search|buscar|pagina|page|web/i.test(t.function?.name || ""));
        const offlineBody = {
          ...body,
          tools: offlineTools.length ? offlineTools : undefined
        };
        const r = await callProvider(ollama, offlineBody, 60000);
        return { ...r, provider: "ollama", providerName: `${brand.appName()} (Offline)`, model: ollama.model };
      } catch {}
    }
    const e = new Error("A IA ainda não está liberada. Ative a sua licença em Configurações → Cobrança ou inicie o Ollama.");
    e.code = "license";
    throw e;
  }
  const order = (tier && TIER_ORDER[tier] ? TIER_ORDER[tier] : CFG.order).map(id => CFG.providers.find(p => p.id === id)).filter(Boolean);
  let list = order.filter(usable);
  if (body.provider && body.provider !== "auto" && !tier) {
    const first = list.find(p => p.id === body.provider);
    if (first) list = [first, ...list.filter(p => p !== first)];
  }
  if (hasImages(body.messages)) list = list.filter(p => p.vision);
  if (!list.length) { const e = new Error(hasImages(body.messages) ? "Nenhuma IA com leitura de imagem configurada (use o Gemini)." : "Nenhuma IA configurada. Abra Conta e cole uma chave grátis."); e.code = "no_provider"; throw e; }
  const errors = [];
  // Limite por minuto (429) costuma liberar em segundos: espera e tenta a lista de novo antes de desistir.
  for (let pass = 0; pass < 3; pass++) {
    for (const p of list) {
      try { const r = await callProvider(p, body); r.fallbackFrom = errors.length ? [...new Set(errors.map(e => e.split(":")[0]))] : undefined; return r; }
      catch (e) { errors.push(e.message || String(e)); e.status === 429 && (p.limitedAt = Date.now()); }
    }
    if (!errors.slice(-list.length).every(x => / 429 |rate|limit/i.test(x))) break;
    await new Promise(r => setTimeout(r, pass === 0 ? 12000 : 25000));
  }
  const e = new Error("Todas as IAs falharam: " + errors.join(" | ")); e.code = errors.some(x => / 429 /.test(x)) ? "rate_limited" : "upstream_error"; throw e;
}

/* ---------------- Web ---------------- */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const decode = (s) => String(s).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const strip = (s) => decode(String(s).replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
async function search(q) {
  const out = [];
  try {
    const r = await fetchT("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(q) + "&kl=br-pt", { headers: { "user-agent": UA, "accept-language": "pt-BR,pt;q=0.9" } }, 20000);
    const h = await r.text();
    const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
    let m;
    while ((m = re.exec(h)) && out.length < 8) {
      let url = decode(m[1]);
      const u = url.match(/[?&]uddg=([^&]+)/); if (u) url = decodeURIComponent(u[1]);
      if (url.startsWith("//")) url = "https:" + url;
      if (/duckduckgo\.com\/y\.js/.test(url)) continue;
      out.push({ titulo: strip(m[2]), url, trecho: strip(m[3] || "") });
    }
  } catch {}
  if (!out.length) {
    try {
      const r = await fetchT("https://lite.duckduckgo.com/lite/?q=" + encodeURIComponent(q), { headers: { "user-agent": UA } }, 20000);
      const h = await r.text();
      const re = /<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/g; let m;
      while ((m = re.exec(h)) && out.length < 8) { let url = decode(m[1]); const u = url.match(/[?&]uddg=([^&]+)/); if (u) url = decodeURIComponent(u[1]); out.push({ titulo: strip(m[2]), url, trecho: "" }); }
    } catch {}
  }
  // DuckDuckGo às vezes bloqueia: tenta o Bing e depois o Google.
  if (!out.length) {
    try {
      const r = await fetchT("https://www.bing.com/search?q=" + encodeURIComponent(q) + "&setlang=pt-br&cc=BR", { headers: { "user-agent": UA, "accept-language": "pt-BR,pt;q=0.9" } }, 20000);
      const h = await r.text();
      const blocks = h.split('<li class="b_algo"').slice(1);
      for (const b of blocks) {
        if (out.length >= 8) break;
        const a = b.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/); if (!a) continue;
        let url = decode(a[1]);
        const enc = url.match(/[?&]u=a1([^&]+)/);
        if (enc) { try { url = Buffer.from(enc[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"); } catch {} }
        const sn = b.match(/<p[^>]*>([\s\S]*?)<\/p>/) || b.match(/class="b_lineclamp\d*"[^>]*>([\s\S]*?)<\/(?:p|div)>/);
        if (/^https?:/.test(url)) out.push({ titulo: strip(a[2]), url, trecho: strip(sn ? sn[1] : "") });
      }
    } catch {}
  }
  if (!out.length) {
    try {
      const r = await fetchT("https://www.google.com/search?q=" + encodeURIComponent(q) + "&hl=pt-BR&gbv=1", { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "accept-language": "pt-BR,pt;q=0.9" } }, 20000);
      const h = await r.text();
      const re = /<a href="\/url\?q=([^&"]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g; let m;
      while ((m = re.exec(h)) && out.length < 8) {
        const url = decodeURIComponent(m[1]); const t = strip(m[2]);
        if (!/^https?:/.test(url) || /google\.com/.test(url) || !t) continue;
        out.push({ titulo: t, url, trecho: "" });
      }
    } catch {}
  }
  return out;
}
function isPrivateHost(h) {
  return /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[?::1\]?$)/i.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith(".local");
}
async function readPage(url) {
  let u; try { u = new URL(url); } catch { throw new Error("endereço inválido"); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("só http e https");
  if (isPrivateHost(u.hostname)) throw new Error("endereço da rede local bloqueado");
  const r = await fetchT(u.href, { headers: { "user-agent": UA, "accept-language": "pt-BR,pt;q=0.9,en;q=0.8" }, redirect: "follow" }, 25000);
  const type = r.headers.get("content-type") || "";
  const buf = Buffer.from(await r.arrayBuffer()).subarray(0, 4 * 1048576);
  if (!r.ok) throw new Error("a página respondeu " + r.status);
  if (/pdf/.test(type)) return { url: r.url, titulo: u.pathname.split("/").pop(), texto: "(É um PDF. Peça ao usuário para anexá-lo, que a página lê o conteúdo.)" };
  let h = buf.toString("utf8");
  if (!/html|xml/.test(type)) return { url: r.url, titulo: u.hostname, texto: h.slice(0, 60000) };
  const title = strip((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || u.hostname);
  h = h.replace(/<(script|style|noscript|svg|iframe|nav|footer|form)[\s\S]*?<\/\1>/gi, " ")
       .replace(/<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi, (_, t, x) => `\n\n${"#".repeat(+t[1])} ${strip(x)}\n`)
       .replace(/<li[^>]*>/gi, "\n- ").replace(/<(br|\/p|\/div|\/tr|\/section|\/article)[^>]*>/gi, "\n").replace(/<\/t[dh]>/gi, " | ")
       .replace(/<a[^>]+href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, x) => { const t = strip(x); return t ? `${t} (${href})` : ""; });
  const text = decode(h.replace(/<[^>]+>/g, " ")).replace(/[ \t]+/g, " ").replace(/^ ?-? ?$/gm, "").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
  // Limita a 15.000 caracteres por página para capturar a matéria completa sem estourar limites de tokens da IA
  return { url: r.url, titulo: title, texto: text.slice(0, 15000) };
}

/* ---------------- Files ---------------- */
const safeSeg = (s) => String(s || "tarefa").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.\- ]+/g, "_").trim().slice(0, 80) || "tarefa";
function saveFile(taskTitle, rel, content) {
  const dir = path.join(FILES_DIR, safeSeg(taskTitle));
  const parts = String(rel).split(/[\\/]+/).filter(x => x && x !== ".." && x !== ".").map(safeSeg);
  const full = path.join(dir, ...parts);
  if (!full.startsWith(dir)) throw new Error("caminho inválido");
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

/* ---------------- OpenClaw bridge ---------------- */
const OC = { state: "off", detail: "", ws: null, hello: null, pending: new Map(), listeners: new Set(), retry: null, requestId: null, url: "", token: "" };
function ocPublic() { return { state: OC.state, detail: OC.detail, requestId: OC.requestId, url: OC.url, embedded: !motor.useExisting }; }
// Versão de cliente: o motor usa só a IA da nuvem (orquestrada no servidor do dono), com o nome da marca.
function cloudProvider() {
  try { const c = brand.cloud(); return c ? { id: "nuvem", name: brand.appName(), base: c.base, model: "avancado", key: c.bearer, enabled: true, vision: true } : null; } catch { return null; }
}
const motor = createMotor({ dir: DATA, nuvem: NUVEM, chrome: process.env.CDA_CHROME || "", getProviders: () => {
  const c = cloudProvider();
  const ollama = CFG.providers.find(p => p.id === "ollama" && p.enabled);
  if (c && ollama) return [c, ollama];
  return c ? [c] : brand.isOwner() ? CFG.providers : (ollama ? [ollama] : []);
}, onChange: () => ocBroadcast({ type: "motor", ...motor.status() }) });
process.env.CDA_APP_NAME = brand.appName();
const OC_HOOKS = new Set();
// Aviso na tela do computador (borda verde + faixa no topo) enquanto o agente usa as ferramentas
// (controle da tela, comandos, arquivos, navegador). Some sozinho quando a tarefa termina.
const DESK = { on: false, active: new Map(), timer: null };
function deskOverlay(show) {
  if (process.platform !== "win32" || DESK.on === show) return;
  DESK.on = show;
  try {
    const ps = path.join(DIR, "overlay-desktop.ps1");
    const name = String((brand.appName && brand.appName()) || "Central de Agentes").replace(/["`$]/g, "");
    const cmd = `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${ps}" -Action ${show ? "show" : "hide"}` + (show ? ` -Name "${name}"` : "");
    const LOGF = path.join(DATA, "aviso-tela.log");
    exec(cmd, { windowsHide: true, timeout: 6 * 3600e3 }, (err, out, er) => {
      try { const t = (String(out || "") + String(er || "") + (err && !err.killed ? " erro: " + err.message : "")).trim(); if (t) fs.appendFileSync(LOGF, t.slice(-2000) + "\n"); } catch {}
    });
  } catch (e) { try { fs.appendFileSync(path.join(DATA, "aviso-tela.log"), "falha ao abrir o aviso: " + e.message + "\n"); } catch {} }
}
function deskCheck() {
  clearTimeout(DESK.timer);
  const now = Date.now();
  for (const [k, t] of DESK.active) if (now - t > 180000) DESK.active.delete(k);   // tarefa sem sinal há 3 min: considera encerrada
  if (!DESK.active.size) { DESK.timer = setTimeout(() => { if (!DESK.active.size) deskOverlay(false); }, 3000); return; }
  DESK.timer = setTimeout(deskCheck, 30000);
}
// Ao abrir, tira um aviso que tenha ficado na tela (Central fechada no meio de uma tarefa).
if (process.platform === "win32") { DESK.on = true; deskOverlay(false); }
// Confirmação independente dos eventos: a cada 3 s pergunta ao motor se há alguma tarefa rodando (pedido pelo
// WhatsApp, Telegram, celular ou pela tela). Enquanto houver, o aviso verde fica na tela.
setInterval(async () => {
  if (process.platform !== "win32" || OC.state !== "connected") return;
  try {
    const r = await ocReq("sessions.list", { limit: 30 }, 8000);
    const list = Array.isArray(r) ? r : (r?.sessions || []);
    const ativo = list.some(x => x && (x.hasActiveRun === true || x.status === "running"));
    if (ativo) { DESK.active.set("poll", Date.now()); deskOverlay(true); }
    else if (DESK.active.has("poll")) { DESK.active.delete("poll"); deskCheck(); }
  } catch {}
}, 3000);
const EV_SEEN = new Set();
OC_HOOKS.add((ev, p) => {
  // Diagnóstico leve: registra cada tipo de evento do motor uma única vez (ajuda no suporte).
  try { const sig = ev + "|" + Object.keys(p || {}).sort().join(",") + "|" + (p?.stream || p?.kind || p?.type || p?.state || ""); if (EV_SEEN.size < 200 && !EV_SEEN.has(sig)) { EV_SEEN.add(sig); fs.appendFileSync(path.join(DATA, "eventos-motor.log"), new Date().toISOString() + " " + sig + " " + JSON.stringify(p || {}).slice(0, 300).replace(/"(token|key|secret)[^"]*":"[^"]*"/gi, '"$1":"***"') + "\n"); } } catch {}
  const key = p?.sessionKey || p?.request?.sessionKey || p?.runId || "agente";
  if (ev === "chat") {
    if (["final", "aborted", "error"].includes(p?.state)) { DESK.active.delete(key); if (p?.runId) DESK.active.delete(p.runId); const now = Date.now(); for (const [k, t] of DESK.active) if (now - t > 5000) DESK.active.delete(k); deskCheck(); }
    return;
  }
  // Eventos de ferramenta do agente (qualquer formato): liga o aviso.
  let s = ""; try { s = JSON.stringify(p || {}).slice(0, 4000); } catch {}
  if (/tool/i.test(ev) || /"(stream|kind|type)":"tool|"toolCall|"tool_call|"name":"(computer|exec|process|browser|write|edit|read)"/i.test(s)) {
    DESK.active.set(key, Date.now()); deskOverlay(true); deskCheck();
  }
});
const channels = createChannels({ dir: DATA, motor, ocReq, ocState: () => OC.state, ocOn: (fn) => { OC_HOOKS.add(fn); return () => OC_HOOKS.delete(fn); }, chat, cfg: CFG, saveConfig, broadcast: (ev) => ocBroadcast(ev), fetchT, brand, search, readPage });
// Tarefas, habilidades, memória e preferências ficam no PC (pasta "dados"), para todos os aparelhos verem a mesma Central.
const DATA_DIR = path.join(DATA, "dados");
const STATE_KEYS = ["tasks", "skills", "memory", "prefs", "stats", "setupDone"];
function readState(k) { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, k + ".json"), "utf8")); } catch { return null; } }
function writeState(k, v) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const f = path.join(DATA_DIR, k + ".json"), tmp = f + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(v)); fs.renameSync(tmp, f);
}
// Navegador ao vivo (tela do Chrome do agente no painel).
const LIVE = new Set();
const liveSend = (type, payload) => { const msg = `data: ${JSON.stringify({ type, ...payload })}\n\n`; for (const res of LIVE) { try { res.write(msg); } catch {} } };
const live = createBrowserLive({ port: Number(process.env.CDA_CDP_PORT || 18800), onFrame: (f) => liveSend("frame", f), onState: (s) => liveSend("state", s), log: (l) => console.log("  " + l) });
// ---- Sistema: o que esta máquina aguenta (o documento pede rotear modelos pela RAM/placa de vídeo) ----
let SYS_CACHE = null;
function runOut(cmd, ms = 15000) { return new Promise((r) => exec(cmd, { timeout: ms, windowsHide: true, maxBuffer: 2 * 1048576 }, (err, out) => r(err ? "" : String(out || "")))); }
async function systemInfo() {
  if (SYS_CACHE) return SYS_CACHE;
  const ramGB = Math.round(os.totalmem() / 1073741824);
  const cpu = os.cpus()[0]?.model?.trim() || "?"; const cores = os.cpus().length;
  let gpus = [];
  if (process.platform === "win32") {
    const o = await runOut('powershell -NoProfile -Command "Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name + \'|\' + $_.AdapterRAM }"');
    gpus = o.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => { const [name, mem] = l.split("|"); return { name, vramGB: mem ? Math.round(Number(mem) / 1073741824 * 10) / 10 : 0 }; });
  } else if (process.platform === "darwin") {
    const o = await runOut("system_profiler SPDisplaysDataType"); const m = o.match(/Chipset Model: (.+)/g) || []; gpus = m.map(x => ({ name: x.replace("Chipset Model: ", ""), vramGB: 0 }));
  } else { const o = await runOut("lspci 2>/dev/null | grep -iE 'vga|3d'"); gpus = o.split("\n").filter(Boolean).map(x => ({ name: x.replace(/^.*?: /, ""), vramGB: 0 })); }
  const dedicated = gpus.find(g => /nvidia|geforce|rtx|gtx|radeon rx|arc a/i.test(g.name));
  const tier = ramGB >= 32 && dedicated ? "avancado" : ramGB >= 16 && dedicated ? "medio" : "eficiente";
  const rec = {
    eficiente: { label: "Eficiência", local: "modelos de 1 a 3B (ex.: llama3.2:3b, qwen2.5:3b) só para tarefas simples e busca nos documentos", agent: "use IA na nuvem (Claude pela sua conta, Gemini ou modelos :cloud do Ollama) para o agente" },
    medio: { label: "Intermediário", local: "modelos de 7 a 8B (ex.: qwen2.5:7b, llama3.1:8b)", agent: "o agente pode usar um modelo local de 8B como reserva; a nuvem continua mais rápida" },
    avancado: { label: "Análise avançada", local: "modelos de 14B ou mais (ex.: qwen2.5:14b)", agent: "dá para rodar o agente com modelo local de 14B" },
  }[tier];
  SYS_CACHE = { os: `${os.type()} ${os.release()}`, platform: process.platform, arch: process.arch, cpu, cores, ramGB, freeGB: Math.round(os.freemem() / 1073741824), gpus, tier, rec, node: process.versions.node, host: os.hostname() };
  return SYS_CACHE;
}

// ---- Iniciar junto com o Windows: um atalho na pasta Inicializar do usuário ----
const STARTUP_FILE = process.platform === "win32" && process.env.APPDATA ? path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "Central de Agentes.cmd") : "";
function startupStatus() { return { supported: !!STARTUP_FILE, on: !!STARTUP_FILE && fs.existsSync(STARTUP_FILE) }; }
function setStartup(on) {
  if (!STARTUP_FILE) throw new Error("Disponível só no Windows.");
  // Versão instalada (com abrir.vbs): liga escondida, sem janela. Versão de pasta: abre minimizada pelo iniciar.cmd.
  const vbs = path.join(DIR, "abrir.vbs");
  if (on) fs.writeFileSync(STARTUP_FILE, fs.existsSync(vbs) ? `@echo off\r\nstart "" wscript.exe "${vbs}" /fundo\r\n` : `@echo off\r\nstart "Central de Agentes" /min cmd /c "cd /d "${DIR}" && iniciar.cmd"\r\n`);
  else fs.rmSync(STARTUP_FILE, { force: true });
  return startupStatus();
}

// ---- Rotinas (Tempo e foco): tarefas que o agente faz sozinho em dias e horários marcados ----
CFG.routines ||= [];
const ROUT = { running: new Set() };
function routinePublic() { return CFG.routines.map(r => ({ ...r })); }
async function runRoutine(r, manual) {
  if (ROUT.running.has(r.id)) return;
  if (!brand.licenseState().ok) { r.lastStatus = "licença inativa"; saveConfig(); return; }
  ROUT.running.add(r.id);
  r.lastRun = Date.now(); r.lastStatus = "rodando"; saveConfig(); ocBroadcast({ type: "routines", list: routinePublic() });
  try {
    if (OC.state !== "connected") throw new Error("o motor não está ligado");
    const key = "agent:main:dashboard:rotina-" + r.id;
    await ocReq("chat.send", { sessionKey: key, message: `[Rotina automática "${r.name}"${manual ? ", rodada agora pelo usuário" : ""}]\n${r.text}`, idempotencyKey: crypto.randomUUID() }, 60000);
    r.sessionKey = key; r.lastStatus = "enviada";
  } catch (e) { r.lastStatus = "erro: " + (e.message || e); }
  finally { ROUT.running.delete(r.id); saveConfig(); ocBroadcast({ type: "routines", list: routinePublic() }); }
}
setInterval(() => {
  const now = new Date(); const hm = now.toTimeString().slice(0, 5); const day = now.getDay(); const today = now.toDateString();
  for (const r of CFG.routines) if (r.on && r.time === hm && (r.days || [0, 1, 2, 3, 4, 5, 6]).includes(day) && r.lastDay !== today) { r.lastDay = today; runRoutine(r, false); }
}, 20000);

const CLAUDE = { installing: false, checked: false };
let knowledgeTimer = null;
function syncKnowledgeSoon() {
  clearTimeout(knowledgeTimer);
  knowledgeTimer = setTimeout(() => { try { motor.syncKnowledge({ skills: readState("skills") || [], memory: readState("memory") || [], name: (readState("prefs") || {}).name || "" }); } catch (e) { console.log("  conhecimento:", e.message); } }, 800);
}
// Endereço fixo do cliente para o celular: o servidor de licenças cria um túnel só deste computador.
async function clientFixedAddress() {
  const c = brand.cloud(); if (!c) throw new Error("Ative a sua licença primeiro.");
  const r = await fetch(c.base.replace(/\/v1$/, "") + "/tunnel", { method: "POST", headers: { authorization: "Bearer " + c.bearer }, signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.host || !j.token) throw new Error(j.error || "Não consegui o endereço fixo agora.");
  return await remote.setFixed({ host: j.host, token: j.token });
}
// Atualização automática (só na versão de cliente no Windows). Baixa fora da pasta do programa.
const updater = createUpdater({ dir: path.join(os.tmpdir(), "central-atualizacao-" + crypto.createHash("md5").update(DIR).digest("hex").slice(0, 8)), version: VERSION, enabled: () => !brand.isOwner() && !NUVEM && process.platform === "win32", server: () => (brand.cloud()?.base || "").replace(/\/v1$/, ""), log: (l) => console.log("  " + l) });
// Se for versão de cliente e a marca trouxe o domínio fixo pronto da Cloudflare:
if (!brand.isOwner() && !CFG.remote?.fixed?.host && brand.clientFixed?.()) {
  CFG.remote ||= {};
  CFG.remote.fixed = brand.clientFixed();
  saveConfig();
}
const remote = createRemote({ brand: () => ({ name: brand.appName(), logo: !!brand.logoFile() }), dir: DATA, port: PORT, cfg: CFG, saveConfig, ensureCloudflared: () => channels.ensureCloudflared(), onChange: (st) => ocBroadcast({ type: "remote", ...st }), log: (l) => console.log("  " + l) });
// Suporte remoto (acesso autônomo para TI + agente híbrido). Veja suporte.mjs.
const support = createSupport({ dir: DIR, dataDir: DATA, cfg: CFG, saveConfig, server: () => brand.licenseServer(), bearer: () => brand.supportBearer(), appName: () => brand.appName() || "Central de Agentes", version: VERSION, remote,
  log: (m) => console.log("  " + m),
  overlay: (on) => { if (on) { DESK.active.set("suporte", Date.now()); deskOverlay(true); } else { DESK.active.delete("suporte"); deskCheck(); } },
  agent: {
    send: (sessionKey, message) => ocReq("chat.send", { sessionKey, message, idempotencyKey: "sup-" + crypto.randomUUID() }, 30000),
    history: async (sessionKey) => { const r = await ocReq("chat.history", { sessionKey, limit: 200 }, 20000); return r?.messages || []; },
    running: async (sessionKey) => { const r = await ocReq("sessions.list", { limit: 50 }, 10000); const l = Array.isArray(r) ? r : (r?.sessions || []); return l.some(x => x && x.key === sessionKey && (x.hasActiveRun === true || x.status === "running")); },
    abort: (sessionKey) => ocReq("chat.abort", { sessionKey }, 15000),
  } });
// Restart in place (iniciar.cmd starts the Central again when it exits with 75), so updates apply without anyone touching the PC.
function restartCentral() { console.log("\n  Reiniciando a Central…\n"); try { support.shutdown(); motor.shutdown(); channels.shutdown(); remote.shutdown(); } catch {} setTimeout(() => process.exit(75), 1500); }
function runCmd(cmd) { return new Promise((res) => exec(cmd, { timeout: 15000, windowsHide: true }, (err, out) => res(err ? "" : String(out).trim()))); }
async function discoverOpenClaw() {
  if (!motor.useExisting) return motor.gateway();
  let token = CFG.openclaw.token || process.env.OPENCLAW_GATEWAY_TOKEN || "";
  let url = CFG.openclaw.url || process.env.OPENCLAW_GATEWAY_URL || "";
  if (!token) token = (await runCmd("openclaw config get gateway.auth.token")).replace(/^["']|["']$/g, "").split(/\r?\n/).pop().trim();
  if (!url) { const port = (await runCmd("openclaw config get gateway.port")).replace(/\D/g, ""); url = `ws://127.0.0.1:${port || 18789}`; }
  if (/not set|undefined|null|error/i.test(token)) token = "";
  return { url, token };
}
// Para o cliente, os avisos ao vivo também saem sem nomes de IA, motor ou detalhes técnicos.
// O que o cliente pode saber do agente dele: estado e as escolhas dele, sem nomes de IA nem detalhes técnicos.
function clientMotor(m) {
  const isRunning = m.running && (m.state === "running" || OC.state === "connected");
  return {
    state: isRunning ? "running" : m.state,
    running: m.running,
    configured: m.configured,
    progress: m.progress,
    installed: m.installed,
    security: m.security,
    computer: m.computer,
    thinking: m.thinking,
    browserVisible: m.browserVisible
  };
}
function forClient(ev) {
  let owner = true; try { owner = brand.isOwner(); } catch {}
  if (owner) return ev;
  if (ev.type === "motor") return { type: "motor", ...clientMotor(ev) };
  if (ev.type === "status") return { type: "status", state: ev.state };
  if (ev.type === "log") return null;
  return ev;
}
function ocBroadcast(ev0) { const ev = forClient(ev0); if (!ev) return; const line = `data: ${JSON.stringify(ev)}\n\n`; for (const r of OC.listeners) { try { r.write(line); } catch {} } }
function ocSetState(state, detail = "") { OC.state = state; OC.detail = detail; ocBroadcast({ type: "status", ...ocPublic() }); }
function ocReq(method, params, ms = 30000) {
  return new Promise((resolve, reject) => {
    if (!OC.ws || OC.ws.readyState !== 1) return reject(new Error("OpenClaw desconectado"));
    const id = crypto.randomUUID(); OC.pending.set(id, { resolve, reject });
    OC.ws.send(JSON.stringify({ type: "req", id, method, params }));
    setTimeout(() => { if (OC.pending.has(id)) { OC.pending.delete(id); reject(new Error("tempo esgotado em " + method)); } }, ms);
  });
}
// Código de pareamento da extensão do Chrome (lido pelo native-host quando a extensão pede): sempre com a porta
// do motor DESTA instalação e a rota /browser/extension do motor, para a extensão conectar sozinha.
// Registra no Chrome o programa de pareamento DESTA pasta (o arquivo que vem no instalador pode apontar para outra pasta).
function registerNativeHost() {
  if (process.platform !== "win32") return;
  try {
    const jsonFile = path.join(DIR, "ai.openclaw.browser_bootstrap.json");
    const manifest = { name: "ai.openclaw.browser_bootstrap", description: "Central de Agentes - Navegador", path: path.join(DIR, "native-host.cmd"), type: "stdio",
      allowed_origins: ["chrome-extension://adkfapjngbpkfmmijfmjghgfcjkmjnpa/", "chrome-extension://palddcgpbpjopemkndobcakimdgngnli/"] };
    const txt = JSON.stringify(manifest, null, 2);
    let cur = ""; try { cur = fs.readFileSync(jsonFile, "utf8"); } catch {}
    if (cur !== txt) fs.writeFileSync(jsonFile, txt);
    exec(`reg add "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\ai.openclaw.browser_bootstrap" /ve /t REG_SZ /d "${jsonFile}" /f`, { windowsHide: true }, () => {});
  } catch {}
}
registerNativeHost();
// Telas com zoom (125%, 150%…): avisa o Windows que o programa da Central entende o zoom. Sem isso a captura da tela
// (agente e suporte remoto) sai cortada — sem a barra de tarefas e sem o lado direito. Vale só para o executável da Central.
function ensureDpiAware() {
  if (process.platform !== "win32" || NUVEM) return;
  const key = "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers";
  exec(`reg query "${key}" /v "${process.execPath}"`, { windowsHide: true }, (err, out) => {
    if (!err && /HIGHDPIAWARE/i.test(String(out))) return;
    exec(`reg add "${key}" /v "${process.execPath}" /t REG_SZ /d "~ HIGHDPIAWARE" /f`, { windowsHide: true }, (e2) => {
      if (e2) return console.log("  Ajuste de zoom da tela: " + e2.message);
      console.log("  Ajuste de zoom da tela aplicado (vale a partir da próxima abertura).");
      if (!CFG.dpiFixRestart) { CFG.dpiFixRestart = Date.now(); saveConfig(); setTimeout(() => restartCentral(), 4000); }
    });
  });
}
setTimeout(ensureDpiAware, 2000);
function writeExtensionPairing() {
  try {
    const secretPath = path.join(DATA, "motor", "casa", ".openclaw", "credentials", "browser-extension-relay.secret");
    const secret = fs.readFileSync(secretPath, "utf8").trim(); if (!secret) return;
    const port = Number(process.env.CDA_MOTOR_PORT || 18790);
    const f = path.join(DATA, "motor", "extensao-pareamento.txt");
    const val = `ws://127.0.0.1:${port}/browser/extension#${secret}`;
    let cur = ""; try { cur = fs.readFileSync(f, "utf8").trim(); } catch {}
    if (cur !== val) fs.writeFileSync(f, val);
  } catch {}
}
// Reparo automático da base do agente: 1º o reparo oficial; se voltar a falhar em seguida, começa uma base nova.
let DBFIX = { stage: 0, at: 0 };
function agentDbBroken() {
  if (motor.useExisting || !motor.repairDb) return;
  const now = Date.now();
  if (now - DBFIX.at < 90000) return;                       // reparo em andamento
  const stage = now - DBFIX.at < 20 * 60000 ? DBFIX.stage + 1 : 1;
  if (stage > 2) return;
  DBFIX = { stage, at: now };
  console.log(stage === 1 ? "  Reparando os dados do agente…" : "  Os dados do agente não tinham conserto: começando uma base nova (a anterior foi guardada).");
  motor.repairDb(stage === 1 ? "doctor" : "reset").catch(e => console.log("  Reparo:", e.message));
}
// Depois de uma atualização das diretrizes do agente, as conversas abertas (WhatsApp, Telegram, painel) recomeçam
// uma única vez; sem isso o agente continuaria seguindo as regras antigas guardadas na conversa.
// Conversa com tarefa em andamento não é interrompida: espera ela terminar e tenta de novo.
let RULES_TRY = 0; const RULES_DONE = new Set();
async function applyNewRules() {
  if (!motor.rulesChanged?.() || OC.state !== "connected") return;
  try {
    const r = await ocReq("sessions.list", { limit: 200 }, 20000);
    const list = (Array.isArray(r) ? r : (r?.sessions || [])).filter(x => x && x.key);
    let pending = 0, failed = 0;
    for (const x of list) {
      if (RULES_DONE.has(x.key)) continue;
      if (x.hasActiveRun === true || x.status === "running") { pending++; continue; }
      try { await ocReq("chat.send", { sessionKey: x.key, message: "/new", idempotencyKey: "regras-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) }, 30000); RULES_DONE.add(x.key); }
      catch (e) { failed++; console.log("  Diretrizes novas: não consegui recomeçar a conversa " + x.key + ": " + e.message); }
    }
    if (!pending && !failed) { motor.rulesApplied?.(); console.log("  Diretrizes novas do agente aplicadas (" + list.length + " conversa(s) recomeçada(s))."); return; }
  } catch (e) { console.log("  Diretrizes novas: " + e.message); }
  if (++RULES_TRY < 30) setTimeout(applyNewRules, 60000);
}
async function ocConnect() {
  clearTimeout(OC.retry);
  // Uma conexão por vez: uma tentativa nova encerra a anterior sem deixar ela agendar outra (evita tentativas cruzadas).
  const gen = OC.gen = (OC.gen || 0) + 1;
  if (OC.ws) { const old = OC.ws; OC.ws = null; old.onopen = old.onmessage = old.onerror = old.onclose = null; try { old.close(); } catch {} for (const p of OC.pending.values()) p.reject(new Error("conexão substituída")); OC.pending.clear(); }
  if (!CFG.openclaw.enabled) { ocSetState("off", "desativado"); return; }
  if (!motor.useExisting && !motor.status().running) { ocSetState("connecting", "esperando o motor ligar"); OC.retry = setTimeout(ocConnect, 3000); return; }
  if (typeof WebSocket === "undefined") { ocSetState("error", "Atualize o Node.js para a versão 22 ou mais nova para conectar ao OpenClaw."); return; }
  const { url, token } = await discoverOpenClaw();
  if (gen !== OC.gen) return;
  OC.url = url; OC.token = token;
  ocSetState("connecting", url);
  let ws; try { ws = new WebSocket(url); } catch (e) { ocSetState("error", "Endereço inválido: " + url); return; }
  OC.ws = ws; let gotHello = false;
  // Só tenta o aperto de mão depois que a conexão abriu (o motor pode demorar para aceitar logo depois de ligar).
  let challenge = null;
  const openWait = setTimeout(() => { if (ws.readyState !== 1) { try { ws.close(); } catch {} } }, 30000);
  ws.onopen = () => { clearTimeout(openWait); challenge = setTimeout(() => ocHandshake(null, null), 5000); };
  ws.onmessage = (ev) => {
    let f; try { f = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString()); } catch { return; }
    if (f.type === "event" && f.event === "connect.challenge") { clearTimeout(challenge); ocHandshake(f.payload?.nonce ?? "", f.payload?.ts); return; }
    if (f.type === "res") { if (!f.ok && /agent-database-inspection-failed|agent database .{0,300}quarantined|SqliteIntegrityError/i.test(JSON.stringify(f.error || {}))) agentDbBroken(); const p = OC.pending.get(f.id); if (p) { OC.pending.delete(f.id); f.ok ? p.resolve(f.payload) : p.reject(Object.assign(new Error(f.error?.message || "erro"), { error: f.error })); } return; }
    if (f.type === "event") {
      if (f.event === "device.pair.resolved" && f.payload?.decision === "approved") { OC.requestId = null; try { ws.close(); } catch {} return; }
      for (const fn of OC_HOOKS) { try { fn(f.event, f.payload || {}); } catch {} }
      ocBroadcast({ type: "event", event: f.event, payload: f.payload });
    }
  };
  ws.onclose = () => {
    clearTimeout(challenge); clearTimeout(openWait);
    if (OC.ws !== ws) return;
    for (const p of OC.pending.values()) p.reject(new Error("conexão fechada"));
    OC.pending.clear(); OC.hello = null;
    if (OC.state === "connected" || OC.state === "pairing" || OC.state === "connecting") ocSetState(OC.state === "pairing" ? "pairing" : "connecting", OC.state === "pairing" ? OC.detail : "reconectando…");
    OC.retry = setTimeout(ocConnect, OC.state === "pairing" ? 4000 : gotHello ? 2000 : 8000);
  };
  ws.onerror = () => { if (OC.state === "connecting") ocSetState(motor.useExisting ? "error" : "connecting", motor.useExisting ? `O OpenClaw não respondeu em ${url}. Ele está ligado?` : "o motor está ligando…"); };
  async function ocHandshake(nonce, ts) {
    clearTimeout(challenge); if (OC.ws !== ws || ws.readyState !== 1) return;
    const client = { id: "cli", version: "central-" + VERSION, platform: process.platform, mode: "cli" };
    // The embedded motor belongs to this app, so it gets admin scope (needed for channel login and pairing); an existing OpenClaw keeps the narrower set.
    const role = "operator", scopes = motor.useExisting ? ["operator.read", "operator.write", "operator.approvals"] : ["operator.admin", "operator.read", "operator.write", "operator.approvals", "operator.pairing"];
    const raw = Buffer.from(CFG.device.pub, "base64url");
    const deviceId = crypto.createHash("sha256").update(raw).digest("hex");
    const signedAt = typeof ts === "number" ? ts : Date.now();
    const payload = ["v2", deviceId, client.id, client.mode, role, scopes.join(","), String(signedAt), token || "", nonce ?? ""].join("|");
    const signature = crypto.sign(null, Buffer.from(payload), crypto.createPrivateKey(CFG.device.priv)).toString("base64url");
    const params = { minProtocol: 4, maxProtocol: 4, client, role, scopes, caps: ["tool-events", "chat-only-assistant-text", "approvals", "exec-approvals"],
      device: { id: deviceId, publicKey: CFG.device.pub, signature, signedAt, nonce: nonce ?? "" }, userAgent: "central-de-agentes/" + VERSION, locale: "pt-BR" };
    if (token) params.auth = { token };
    try {
      OC.hello = await ocReq("connect", params, 20000); gotHello = true; OC.requestId = null;
      motor.markRunning?.();
      ocSetState("connected", OC.hello?.server?.version ? "OpenClaw " + OC.hello.server.version : "conectado");
      writeExtensionPairing();
      // Acompanha as conversas que chegam pelo WhatsApp/Telegram e pelo WhatsApp Business (para o aviso verde na tela
      // aparecer também quando o pedido vem do celular).
      // Logo depois de ligar o motor ainda pode estar se preparando ("UNAVAILABLE"): tenta de novo até conseguir.
      const subscribe = (key, n = 0) => ocReq("sessions.messages.subscribe", { key }, 20000).catch((e) => {
        if (OC.ws !== ws) return;
        if (n < 40) setTimeout(() => subscribe(key, n + 1), 5000); else console.log("  Não consegui acompanhar a conversa " + key + ": " + e.message);
      });
      for (const key of ["agent:main:main", "agent:main:dashboard:whatsapp-dono"]) subscribe(key);
      // Diretrizes novas do agente (atualização): recomeça as conversas abertas para valerem já no próximo pedido.
      setTimeout(applyNewRules, 4000);
      // Confere se o agente consegue abrir as conversas (base de dados íntegra); se não, o reparo começa sozinho.
      setTimeout(() => ocReq("chat.history", { sessionKey: "agent:main:dashboard:verificacao", limit: 1 }, 30000).catch(() => {}), 3000);
    } catch (e) {
      const d = e.error?.details || {};
      const code = d.code || e.error?.code;
      if (code === "PAIRING_REQUIRED" || e.error?.code === "NOT_PAIRED") {
        OC.requestId = d.requestId || null;
        // The embedded motor belongs to this app, so the app approves its own connection; an existing OpenClaw keeps manual approval.
        if (!motor.useExisting && d.requestId) { ocSetState("connecting", "aprovando a conexão…"); if (await motor.approvePairing(d.requestId)) { OC.requestId = null; setTimeout(() => { try { ws.close(); } catch {} }, 300); return; } }
        ocSetState("pairing", d.requestId ? `openclaw devices approve ${d.requestId}` : "openclaw devices list"); return;
      }
      const hints = { AUTH_TOKEN_MISMATCH: "Token do OpenClaw inválido. Cole o token em Conta → OpenClaw.", AUTH_TOKEN_MISSING: "Falta o token do OpenClaw. Cole em Conta → OpenClaw." };
      ocSetState("error", hints[code] || (e.message + (code ? ` (${code})` : "")));
      try { ws.close(); } catch {}
    }
  }
}

/* ---------------- Routes ---------------- */
let PAGE = null;
function page() {
  if (!PAGE || process.env.DEV) {
    const body = fs.readFileSync(path.join(DIR, "index.html"), "utf8");
    const name = brand.appName() || "Central de Agentes";
    PAGE = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover"><meta name="theme-color" content="#121e19"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="apple-mobile-web-app-title" content="${name}"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" type="image/png" href="/marca/logo.png"><link rel="apple-touch-icon" href="/marca/logo.png"><style>[hidden]{display:none!important}body{margin:0;height:100dvh;overscroll-behavior-y:none}</style><script>if('serviceWorker' in navigator){window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{});});}</script></head><body>${body}</body></html>`;
  }
  return PAGE;
}
const PORTAL_SECRET = process.env.CDA_PORTAL_SECRET || "";
const portalOk = (req) => { const h = Buffer.from(String(req.headers["x-cda-portal"] || "")); const w = Buffer.from(PORTAL_SECRET); return h.length === w.length && crypto.timingSafeEqual(h, w); };
let OLLAMA_PULL = { pulling: false, model: "", progress: "", error: "" };
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  // Na nuvem, só o portal fala com este computador (o cliente entra pelo login do portal).
  if (PORTAL_SECRET && !portalOk(req)) { res.writeHead(403); return res.end("acesso negado"); }
  try {
    // ---- Webhook Meta (WhatsApp Oficial / Instagram) ----
    // Webhooks da Meta sao publicos, assinados com o App Secret e encaminhados para a porta do webhook
    if (u.pathname.startsWith("/webhook/meta")) {
      const webhookPort = Number(process.env.CDA_WEBHOOK_PORT || 4174);
      const fwd = http.request({
        hostname: "127.0.0.1",
        port: webhookPort,
        path: req.url,
        method: req.method,
        headers: req.headers
      }, (proxyRes) => {
        res.writeHead(proxyRes.statusCode, proxyRes.headers);
        proxyRes.pipe(res);
      });
      fwd.on("error", (err) => {
        res.writeHead(502, { "content-type": "text/plain" });
        res.end("Webhook offline: " + err.message);
      });
      req.pipe(fwd);
      return;
    }
    if (u.pathname === "/marca/logo.png" && req.method === "GET") { const f = brand.logoFile(); if (!f) return send(res, 404, "sem logo", "text/plain"); res.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=300" }); return res.end(fs.readFileSync(f)); }
    if (u.pathname === "/manifest.webmanifest" && req.method === "GET") {
      const name = brand.appName() || "Central de Agentes";
      const mf = {
        name,
        short_name: name.split(" ")[0] || "Central",
        description: "Seu assistente autônomo na nuvem e no computador.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "any",
        background_color: "#0f1915",
        theme_color: "#121e19",
        icons: [
          { src: "/marca/logo.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
          { src: "/marca/logo.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }
        ]
      };
      res.writeHead(200, { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "public, max-age=86400" });
      return res.end(JSON.stringify(mf, null, 2));
    }
    if (u.pathname === "/sw.js" && req.method === "GET") {
      const sw = `const CACHE_NAME='cda-v1';self.addEventListener('install',e=>{self.skipWaiting()});self.addEventListener('activate',e=>{e.waitUntil(clients.claim())});self.addEventListener('fetch',e=>{if(e.request.url.includes('/api/')||e.request.url.includes('/webhook/'))return;e.respondWith(fetch(e.request).catch(()=>caches.match(e.request)));});`;
      res.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=86400" });
      return res.end(sw);
    }
    // Atendimento do técnico (pelo endereço do túnel): tem a própria proteção por chave, antes da senha do acesso remoto.
    if (!PORTAL_SECRET && await support.handle(req, res, u)) return;
    if (!PORTAL_SECRET && await remote.guard(req, res, u)) return; // na nuvem quem autentica é o portal
    if (req.method === "GET" && (u.pathname === "/" || u.pathname === "/index.html")) return send(res, 200, page(), "text/html; charset=utf-8");
    if (req.method === "GET" && u.pathname === "/suporte") {
      if (!brand.isOwner() && !brand.clientFeatures().includes("suporte")) return send(res, 404, { error: "não encontrado" });
      return send(res, 200, support.panelHtml(), "text/html; charset=utf-8");
    }
    if (!u.pathname.startsWith("/api/")) return send(res, 404, { error: "não encontrado" });
    // Every API call must carry this header. Other websites cannot send it to localhost without a CORS preflight, which this server never approves.
    // EventSource cannot send headers; other origins still cannot read this stream because it carries no CORS headers.
    if (req.headers["x-central"] !== "1" && u.pathname !== "/api/openclaw/events" && u.pathname !== "/api/browser/live") return send(res, 403, { error: "acesso negado" });
    const p = u.pathname;
    // Versão de cliente sem licença válida: a Central abre, mas o agente não trabalha.
    const LICENSED = ["/api/chat", "/api/openclaw/rpc", "/api/routines"];
    if (LICENSED.includes(p) && req.method === "POST") { const L = brand.licenseState(); if (!L.ok) return send(res, 402, { error: "Sua licença não está ativa. Abra Configurações → Cobrança para assinar ou ativar.", code: "license" }); }
    // Versão de cliente: só o que as telas do cliente usam. O resto (IAs, motor, sistema, plugins, acesso
    // remoto, Claude, administração) nem existe para ele, mesmo que alguém chame direto.
    if (!brand.isOwner()) {
      const feats = brand.clientFeatures();
      const ok = ["/api/status", "/api/state", "/api/chat", "/api/search", "/api/page", "/api/save", "/api/remove", "/api/xlsx", "/api/open-folder",
        "/api/brand", "/api/license/activate", "/api/license/claim", "/api/license/usage", "/api/openclaw/events", "/api/openclaw/rpc", "/api/openclaw/reconnect",
        "/api/update", "/api/browser/live", "/api/browser/input", "/api/browser/extension-info", "/api/browser/open-extension", "/api/browser/activate-extension", "/api/browser/launch-with-extension", "/api/overlay/show", "/api/overlay/hide", "/api/restart", "/api/startup", "/api/system", "/api/motor"].includes(p)
        || (feats.includes("canais") && (p.startsWith("/api/channels") || p.startsWith("/api/business")))
        || (feats.includes("rotinas") && p === "/api/routines")
        || (feats.includes("remoto") && p === "/api/remote")
        || (feats.includes("suporte") && p === "/api/suporte");
      if (!ok) return send(res, 404, { error: "não encontrado" });
    }
    if (p === "/api/status") {
      const owner = brand.isOwner(); const ms = motor.status();
      // Cliente não vê nomes de IA nem de modelo: só os modelos da marca.
      const motorPub = owner ? ms : { ...ms, model: "", modelName: "", claudeCli: null, claudeLimit: null, logs: undefined };
      if (!owner) return send(res, 200, { ok: true, version: VERSION, update: updater.status(), web: true, nuvem: NUVEM, filesDir: NUVEM ? "" : FILES_DIR, owner, features: brand.clientFeatures(), tiers: brand.tiers(), cloud: !!cloudProvider(), providers: [], openclaw: { state: ocPublic().state, enabled: true, detail: OC.state === "error" ? String(OC.detail || "").replace(/OpenClaw/gi, "o agente").replace(/Conta → [^.]*\.?/g, "").slice(0, 200) : "" }, motor: clientMotor(ms), remote: brand.clientFeatures().includes("remoto") ? { ...remote.status(), here: remote.isRemote(req) } : undefined });
      return send(res, 200, { ok: true, version: VERSION, web: true, filesDir: FILES_DIR, owner, tiers: brand.tiers(), cloud: !!cloudProvider(), providers: CFG.order.map(id => publicProvider(CFG.providers.find(x => x.id === id))).filter(Boolean), openclaw: { ...ocPublic(), enabled: CFG.openclaw.enabled, hasToken: !!(CFG.openclaw.token) }, motor: motorPub, remote: { ...remote.status(), here: remote.isRemote(req) } });
    }
    if (p === "/api/update") {
      if (req.method === "GET") return send(res, 200, updater.status());
      const b = await readBody(req).catch(() => ({}));
      try { return send(res, 200, b.action === "apply" ? updater.apply() : await updater.check()); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === "/api/suporte") {
      if (req.method === "GET") return send(res, 200, support.status());
      const b = await readBody(req).catch(() => ({}));
      if (remote.isRemote(req) && ["ativar", "desativar", "criar-equipe", "novo-vinculo", "sair-equipe", "teste-local", "senha-portal", "encerrar"].includes(b.acao)) return send(res, 400, { error: "Faça isso no próprio computador." });
      try { return send(res, 200, await support.action(b)); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === "/api/remote" && req.method === "GET") return send(res, 200, { ...remote.status(), here: remote.isRemote(req) });
    if (p === "/api/remote" && req.method === "POST") {
      const b = await readBody(req); const away = remote.isRemote(req);
      try {
        switch (b.action) {
          case "password": if (away) throw new Error("Troque a senha no próprio computador."); return send(res, 200, remote.setPassword(b.password));
          case "on":
            if (away) throw new Error("Ligue no próprio computador.");
            // Cliente com plano pago: pega o endereço fixo dele (central-xxxx.dominio) antes de ligar. Se não der, usa o temporário.
            if (!brand.isOwner() && !remote.status().fixed) { try { await clientFixedAddress(); } catch (e) { console.log("  Endereço fixo: " + e.message); } }
            return send(res, 200, await remote.start());
          case "fixed-auto":
            if (away) throw new Error("Configure no próprio computador.");
            return send(res, 200, await clientFixedAddress());
          case "off": return send(res, 200, remote.stop());
          case "fixed":
            if (away) throw new Error("Configure no próprio computador.");
            return send(res, 200, await remote.setFixed(b));
          case "forget": return send(res, 200, remote.forgetDevices());
          case "forgetOne": return send(res, 200, remote.forgetDevice(String(b.id || "")));
          default: return send(res, 400, { error: "ação desconhecida" });
        }
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === "/api/state" && req.method === "GET") return send(res, 200, Object.fromEntries(STATE_KEYS.map(k => [k, readState(k)])));
    if (p === "/api/state" && req.method === "POST") {
      const b = await readBody(req);
      if (!STATE_KEYS.includes(b.key)) return send(res, 400, { error: "chave inválida" });
      writeState(b.key, b.value ?? null);
      if (b.key === "skills" || b.key === "memory" || b.key === "prefs") syncKnowledgeSoon();
      ocBroadcast({ type: "state", key: b.key, from: String(b.from || "") });
      return send(res, 200, { ok: true });
    }
    // Instala o Ollama sem o usuário digitar nada (Windows: winget; Mac: abre o site).
    if (p === "/api/ollama/install" && req.method === "POST") {
      if (remote.isRemote(req)) return send(res, 400, { error: "Instale pelo próprio computador." });
      if (process.platform !== "win32") { exec(process.platform === "darwin" ? 'open "https://ollama.com/download"' : 'xdg-open "https://ollama.com/download"', () => {}); return send(res, 200, { ok: true, opened: true }); }
      exec('winget install -e --id Ollama.Ollama --accept-source-agreements --accept-package-agreements', { timeout: 900000, windowsHide: true }, (err) => console.log(err ? "  Ollama: a instalação falhou" : "  Ollama instalado"));
      return send(res, 200, { ok: true, started: true });
    }
    // Baixa modelos locais do Ollama e atualiza o modelo ativo
    if (p === "/api/ollama/pull" && req.method === "POST") {
      if (remote.isRemote(req)) return send(res, 400, { error: "Baixe pelo próprio computador." });
      const b = await readBody(req);
      const model = String(b.model || "llama3.2:1b").trim();
      if (!/^[a-zA-Z0-9_.:-]+$/.test(model)) return send(res, 400, { error: "Nome de modelo inválido." });
      if (OLLAMA_PULL.pulling) return send(res, 200, { ok: false, error: "Já existe um modelo sendo baixado: " + OLLAMA_PULL.model });
      OLLAMA_PULL = { pulling: true, model, progress: "Iniciando download...", error: "" };
      const child = spawn("ollama", ["pull", model], { windowsHide: true });
      const onData = (d) => {
        const lines = d.toString().split(/\r?\n/).filter(Boolean);
        if (lines.length) OLLAMA_PULL.progress = lines[lines.length - 1].slice(0, 100);
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.on("close", (code) => {
        OLLAMA_PULL.pulling = false;
        if (code === 0) {
          OLLAMA_PULL.progress = "Download concluído com sucesso!";
          const o = CFG.providers.find(x => x.id === "ollama");
          if (o) { o.model = model; o.enabled = true; saveConfig(); }
        } else {
          OLLAMA_PULL.error = "Erro no download do modelo (código " + code + ")";
        }
      });
      return send(res, 200, { ok: true, started: true, model });
    }
    if (p === "/api/ollama/pull-status" && req.method === "GET") {
      return send(res, 200, OLLAMA_PULL);
    }
    // ---- Claude pela assinatura (Claude Code no PC) ----
    if (p.startsWith("/api/claude")) {
      if (remote.isRemote(req) && req.method === "POST" && p !== "/api/claude/use") return send(res, 400, { error: "Faça isso no próprio computador." });
      const run = (cmd, ms) => new Promise((r) => exec(cmd, { timeout: ms, windowsHide: true, maxBuffer: 4 * 1048576 }, (err, out, er) => r({ ok: !err, out: String(out || "") + String(er || "") })));
      if (p === "/api/claude" && req.method === "GET") {
        const v = await run("claude --version", 20000);
        return send(res, 200, { installed: v.ok, version: v.ok ? v.out.trim().split("\n")[0].slice(0, 60) : "", installing: CLAUDE.installing, checked: CLAUDE.checked, use: motor.status().claudeCli });
      }
      if (p === "/api/claude/install" && req.method === "POST") {
        if (!CLAUDE.installing) {
          CLAUDE.installing = true;
          run(process.platform === "win32" ? "npm.cmd install -g @anthropic-ai/claude-code" : "npm install -g @anthropic-ai/claude-code", 900000).then(r => { CLAUDE.installing = false; console.log(r.ok ? "  Claude Code instalado" : "  Claude Code: a instalação falhou"); ocBroadcast({ type: "claude" }); });
        }
        return send(res, 200, { ok: true, installing: true });
      }
      if (p === "/api/claude/login" && req.method === "POST") {
        const cmd = process.platform === "win32" ? 'start "Entrar no Claude" cmd /k claude' : process.platform === "darwin" ? `osascript -e 'tell app "Terminal" to do script "claude"'` : "x-terminal-emulator -e claude";
        exec(cmd, { windowsHide: false }, () => {});
        return send(res, 200, { ok: true });
      }
      if (p === "/api/claude/check" && req.method === "POST") {
        const r = await run('claude -p "Responda só: ok" --output-format text', 120000);
        CLAUDE.checked = r.ok && /ok/i.test(r.out);
        return send(res, 200, { ok: CLAUDE.checked, detail: CLAUDE.checked ? "" : (/log ?in|login|auth|credential/i.test(r.out) ? "Ainda não entrou na conta. Clique em \"Entrar na conta\" e siga a janela que abrir." : r.out.trim().slice(-300) || "O Claude Code não respondeu.") });
      }
      if (p === "/api/claude/use" && req.method === "POST") {
        const b = await readBody(req);
        try { return send(res, 200, { ok: true, motor: await motor.useClaudeCli(b.model ? String(b.model) : null) }); }
        catch (e) { return send(res, 400, { error: e.message }); }
      }
      return send(res, 404, { error: "rota desconhecida" });
    }
    if (p === "/api/browser/live") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(`data: ${JSON.stringify({ type: "state", ...live.status() })}\n\n`);
      LIVE.add(res); const leave = live.addViewer();
      const ping = setInterval(() => { try { res.write(": ping\n\n"); } catch {} }, 20000);
      req.on("close", () => { clearInterval(ping); LIVE.delete(res); leave(); });
      return;
    }
    if (p === "/api/browser/input" && req.method === "POST") {
      const b = await readBody(req);
      if (b.type === "controlMode") {
        if (typeof live.setBorderMode === "function") live.setBorderMode(b.mode || "agent");
        return send(res, 200, { ok: true, mode: b.mode || "agent" });
      }
      try { return send(res, 200, await live.input(b)); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === "/api/browser/extension-info" && req.method === "GET") {
      if (remote.isRemote(req)) return send(res, 403, { error: "O pareamento da extensão só pode ser feito no próprio computador." });
      const extDir = path.join(DIR, "extensao-chrome");
      const secretPath = path.join(DATA, "motor", "casa", ".openclaw", "credentials", "browser-extension-relay.secret");
      let secret = "";
      try { secret = fs.readFileSync(secretPath, "utf8").trim(); } catch {}
      const relayPort = Number(process.env.CDA_MOTOR_PORT || 18790);
      const pairingString = secret ? `ws://127.0.0.1:${relayPort}/browser/extension#${secret}` : "";
      writeExtensionPairing();
      return send(res, 200, {
        ok: true,
        extDir,
        hasExtension: fs.existsSync(extDir),
        hasSecret: !!secret,
        pairingString,
        relayPort
      });
    }
    if (p === "/api/browser/open-extension" && req.method === "POST") {
      const extDir = path.join(DIR, "extensao-chrome");
      if (process.platform === "win32") {
        exec(`start chrome chrome://extensions/`, () => {});
        exec(`explorer.exe "${extDir}"`, () => {});
      } else if (process.platform === "darwin") {
        exec(`open -a "Google Chrome" "chrome://extensions/"`, () => {});
        exec(`open "${extDir}"`, () => {});
      } else {
        exec(`google-chrome chrome://extensions/`, () => {});
        exec(`xdg-open "${extDir}"`, () => {});
      }
      return send(res, 200, { ok: true, message: "Abrindo o Chrome e a pasta da extensão..." });
    }
    if (p === "/api/browser/activate-extension" && req.method === "POST") {
      const extDir = path.join(DIR, "extensao-chrome");
      const hostCmd = path.join(DIR, "native-host.cmd");
      const jsonFile = path.join(DIR, "ai.openclaw.browser_bootstrap.json");

      // 1. Garante que o manifesto aponta exatamente para o native-host.cmd deste computador
      const manifest = {
        name: "ai.openclaw.browser_bootstrap",
        description: "Central de Agentes - Native Messaging Host",
        path: hostCmd,
        type: "stdio",
        allowed_origins: [
          "chrome-extension://adkfapjngbpkfmmijfmjghgfcjkmjnpa/",
          "chrome-extension://palddcgpbpjopemkndobcakimdgngnli/"
        ]
      };
      try { fs.writeFileSync(jsonFile, JSON.stringify(manifest, null, 2)); } catch {}

      // 2. Registra no Registro do Windows e abre a página oficial da sua extensão na Chrome Web Store
      const storeUrl = "https://chromewebstore.google.com/detail/central-de-agentes-navegador/adkfapjngbpkfmmijfmjghgfcjkmjnpa";
      if (process.platform === "win32") {
        exec(`reg add "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\ai.openclaw.browser_bootstrap" /ve /t REG_SZ /d "${jsonFile}" /f`, () => {});
        exec(`reg add "HKCU\\Software\\Google\\Chrome\\Extensions\\adkfapjngbpkfmmijfmjghgfcjkmjnpa" /v "update_url" /t REG_SZ /d "https://clients2.google.com/service/update2/crx" /f`, () => {});
        exec(`start chrome "${storeUrl}"`, () => {});
      } else if (process.platform === "darwin") {
        exec(`open -a "Google Chrome" "${storeUrl}"`, () => {});
      } else {
        exec(`google-chrome "${storeUrl}"`, () => {});
      }

      return send(res, 200, {
        ok: true,
        webStoreUrl: storeUrl,
        message: "Abrindo a sua extensão na Chrome Web Store para você instalar com 1 clique!"
      });
    }
    if (p === "/api/browser/launch-with-extension" && req.method === "POST") {
      const extDir = path.join(DIR, "extensao-chrome");
      if (process.platform === "win32") {
        exec(`start chrome --load-extension="${extDir}"`, () => {});
      }
      return send(res, 200, { ok: true, message: "Abrindo Chrome com a extensão carregada..." });
    }
    if (p === "/api/overlay/show" && req.method === "POST") {
      if (process.platform === "win32") {
        const ps = path.join(DIR, "overlay-desktop.ps1");
        const b = await readBody(req);
        const dur = Number(b.duration || 0);
        spawn("powershell.exe", ["-ExecutionPolicy", "Bypass", "-File", ps, "-Action", "show", "-DurationSec", String(dur)], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      }
      return send(res, 200, { ok: true });
    }
    if (p === "/api/overlay/hide" && req.method === "POST") {
      if (process.platform === "win32") {
        const ps = path.join(DIR, "overlay-desktop.ps1");
        spawn("powershell.exe", ["-ExecutionPolicy", "Bypass", "-File", ps, "-Action", "hide"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      }
      return send(res, 200, { ok: true });
    }
    if (p === "/api/system" && req.method === "GET") return send(res, 200, { ...(await systemInfo()), startup: startupStatus(), version: VERSION, dir: DIR });
    if (p === "/api/startup" && req.method === "POST") { if (remote.isRemote(req)) return send(res, 400, { error: "Faça isso no próprio computador." }); const b = await readBody(req); try { return send(res, 200, setStartup(!!b.on)); } catch (e) { return send(res, 400, { error: e.message }); } }
    if (p === "/api/plugins" && req.method === "GET") {
      const r = await motor.cli(["plugins", "list", "--json"], { timeout: 90000 });
      let list = []; try { const t = r.out.slice(r.out.search(/[\[{]/)); const j = JSON.parse(t); list = Array.isArray(j) ? j : (j.plugins || j.entries || []); } catch {}
      return send(res, 200, { ok: r.ok, plugins: list.map(x => ({ id: x.id || x.name, name: x.name || x.id, enabled: !!(x.enabled ?? x.active), description: String(x.description || "").slice(0, 200), source: x.source || x.origin || "" })).filter(x => x.id) });
    }
    if (p === "/api/plugins" && req.method === "POST") {
      if (remote.isRemote(req)) return send(res, 400, { error: "Faça isso no próprio computador." });
      const b = await readBody(req); if (!/^[@a-z0-9._\/-]+$/i.test(String(b.id || ""))) return send(res, 400, { error: "plugin inválido" });
      const r = await motor.cli(["plugins", b.on ? "enable" : "disable", String(b.id)], { timeout: 120000 });
      if (!r.ok) return send(res, 400, { error: r.out.slice(-300) });
      motor.action("restart").catch(() => {}); return send(res, 200, { ok: true });
    }
    if (p === "/api/routines" && req.method === "GET") return send(res, 200, { list: routinePublic(), motor: OC.state });
    if (p === "/api/routines" && req.method === "POST") {
      const b = await readBody(req);
      if (b.action === "save") {
        const r = b.routine || {}; const clean = { id: r.id || crypto.randomBytes(5).toString("hex"), name: String(r.name || "Rotina").slice(0, 80), text: String(r.text || "").slice(0, 4000), time: /^\d{2}:\d{2}$/.test(r.time) ? r.time : "08:00", days: (Array.isArray(r.days) ? r.days : [1, 2, 3, 4, 5]).map(Number).filter(d => d >= 0 && d <= 6), on: r.on !== false };
        if (!clean.text.trim()) return send(res, 400, { error: "Escreva o que o agente deve fazer." });
        const i = CFG.routines.findIndex(x => x.id === clean.id); if (i >= 0) CFG.routines[i] = { ...CFG.routines[i], ...clean }; else CFG.routines.push(clean);
        saveConfig(); return send(res, 200, { list: routinePublic() });
      }
      if (b.action === "delete") { CFG.routines = CFG.routines.filter(x => x.id !== b.id); saveConfig(); return send(res, 200, { list: routinePublic() }); }
      if (b.action === "toggle") { const r = CFG.routines.find(x => x.id === b.id); if (r) { r.on = !!b.on; saveConfig(); } return send(res, 200, { list: routinePublic() }); }
      if (b.action === "run") { const r = CFG.routines.find(x => x.id === b.id); if (!r) return send(res, 404, { error: "rotina não encontrada" }); runRoutine(r, true); return send(res, 200, { list: routinePublic() }); }
      if (b.action === "result") {
        const r = CFG.routines.find(x => x.id === b.id); if (!r?.sessionKey) return send(res, 200, { text: "" });
        try { const h = await ocReq("chat.history", { sessionKey: r.sessionKey, limit: 8 }, 30000); const msgs = Array.isArray(h) ? h : (h?.messages || []);
          for (let i = msgs.length - 1; i >= 0; i--) { const m = msgs[i]; if (m.role !== "assistant") continue; const c = m.content; const tx = typeof c === "string" ? c : Array.isArray(c) ? c.filter(x => x.type === "text").map(x => x.text).join("") : ""; if (tx.trim() && !/Model Fallback/.test(tx)) return send(res, 200, { text: tx }); }
          return send(res, 200, { text: "" }); } catch (e) { return send(res, 200, { text: "", error: e.message }); }
      }
      return send(res, 400, { error: "ação desconhecida" });
    }
    if (p === "/api/restart" && req.method === "POST") { send(res, 200, { ok: true }); restartCentral(); return; }
    if (p === "/api/motor" && req.method === "GET") return send(res, 200, brand.isOwner() ? { ...motor.status(), logs: motor.logs() } : clientMotor(motor.status()));
    if (p === "/api/motor" && req.method === "POST") {
      const b = await readBody(req);
      // Cliente só muda o comportamento do agente dele (segurança, controle do PC, reflexão, navegador visível).
      if (!brand.isOwner() && !["security", "computer", "thinking", "browserVisible", "start"].includes(String(b.action))) return send(res, 404, { error: "não encontrado" });
      try { await motor.action(String(b.action || ""), b.arg); } catch (e) { return send(res, 400, { error: e.message }); }
      if (b.action === "useExisting" || b.action === "restart" || b.action === "start") { setTimeout(ocConnect, 1500); }
      return send(res, 200, brand.isOwner() ? { ok: true, ...motor.status() } : { ok: true, ...clientMotor(motor.status()) });
    }
    if (p === "/api/config" && req.method === "POST") {
      const b = await readBody(req);
      for (const up of b.providers || []) {
        const pr = CFG.providers.find(x => x.id === up.id); if (!pr) continue;
        if (typeof up.key === "string" && up.key !== "") pr.key = up.key.trim();
        if (up.clearKey) pr.key = "";
        if (typeof up.model === "string" && up.model.trim()) pr.model = up.model.trim();
        if (typeof up.base === "string" && up.base.trim()) pr.base = up.base.trim();
        if (typeof up.enabled === "boolean") pr.enabled = up.enabled;
      }
      if ((b.providers || []).some(x => x.key || x.clearKey || typeof x.enabled === "boolean" || x.model || x.base)) setTimeout(() => motor.action("keysChanged").catch(() => {}), 200);
      if (Array.isArray(b.order)) CFG.order = b.order.filter(id => CFG.providers.some(x => x.id === id));
      if (b.openclaw) {
        const before = JSON.stringify(CFG.openclaw);
        if (typeof b.openclaw.enabled === "boolean") CFG.openclaw.enabled = b.openclaw.enabled;
        if (typeof b.openclaw.url === "string") CFG.openclaw.url = b.openclaw.url.trim();
        if (typeof b.openclaw.token === "string" && b.openclaw.token !== "") CFG.openclaw.token = b.openclaw.token.trim();
        if (JSON.stringify(CFG.openclaw) !== before) { setTimeout(ocConnect, 300); }
      }
      saveConfig();
      return send(res, 200, { ok: true });
    }
    if (p === "/api/test" && req.method === "POST") {
      const b = await readBody(req); const pr = CFG.providers.find(x => x.id === b.id);
      if (!pr) return send(res, 404, { error: "provedor desconhecido" });
      try { const r = await callProvider(pr, { messages: [{ role: "user", content: "Responda só: ok" }] }); return send(res, 200, { ok: true, reply: r.message.content.slice(0, 80) }); }
      catch (e) {
        let msg = e.message;
        if (pr.id === "ollama" && / 401 /.test(msg)) msg = "Esse modelo roda na nuvem do Ollama: abra o app do Ollama no PC e entre na sua conta (é grátis). Depois clique em Testar de novo.";
        else if (pr.id === "ollama" && /fetch failed|ECONNREFUSED/i.test(msg)) msg = "O Ollama não está aberto neste PC. Abra o app do Ollama e tente de novo.";
        return send(res, 200, { ok: false, error: msg });
      }
    }
    if (p === "/api/models" && req.method === "POST") {
      const b = await readBody(req); const pr = CFG.providers.find(x => x.id === b.id);
      if (!pr) return send(res, 404, { error: "provedor desconhecido" });
      if (pr.id === "anthropic") return send(res, 200, { ok: true, models: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"] });
      try {
        const headers = pr.key ? { authorization: "Bearer " + pr.key } : {};
        const r = await fetchT(pr.base.replace(/\/+$/, "") + "/models", { headers }, 20000);
        const j = await r.json().catch(() => null);
        if (!r.ok) return send(res, 200, { ok: false, error: `${pr.name}: ${r.status} ${(j && (j.error?.message || j.message)) || ""}`.trim() });
        const arr = Array.isArray(j) ? j : (j?.data || j?.models || []);
        const chatLike = (m) => !m.type || /chat|language|text/i.test(m.type);
        const ids = [...new Set(arr.filter(m => typeof m === "string" || chatLike(m)).map(m => typeof m === "string" ? m : (m.id || m.name)).filter(Boolean).map(x => String(x).replace(/^models\//, "")))].sort().slice(0, 500);
        if (pr.id === "ollama") for (const c of ["kimi-k3:cloud", "deepseek-v4-flash:cloud", "glm-5.2:cloud", "minimax-m3:cloud", "gpt-oss:120b-cloud"]) if (!ids.includes(c)) ids.unshift(c);
        return send(res, 200, { ok: true, models: ids });
      } catch (e) { return send(res, 200, { ok: false, error: e.message }); }
    }
    // ---- Marca, administração do dono e licença ----
    if (p === "/api/brand" && req.method === "GET") return send(res, 200, brand.pub());
    if (p.startsWith("/api/brand") || p.startsWith("/api/license")/*<ADMIN>*/ || p.startsWith("/api/admin")/*</ADMIN>*/) {
      const b = req.method === "POST" ? await readBody(req) : {};
      const ownerLocal = !remote.isRemote(req);
      try {
        /*<ADMIN> rotas do dono: não vão no instalador do cliente */
        if (p === "/api/brand" && req.method === "POST") { if (!ownerLocal) throw new Error("Faça isso no próprio computador."); brand.requireAdmin(b.token); return send(res, 200, brand.setBrand(b)); }
        if (p === "/api/admin/unlock") { if (!ownerLocal) throw new Error("A administração só abre no próprio computador."); return send(res, 200, { ...brand.unlock(b.pin), brand: brand.pub(true) }); }
        if (p === "/api/admin/config") { if (!ownerLocal) throw new Error("Faça isso no próprio computador."); return send(res, 200, brand.setAdmin(b)); }
        if (p === "/api/admin/keys") { if (!ownerLocal) throw new Error("Faça isso no próprio computador."); return send(res, 200, brand.genKeys(b.token)); }
        if (p === "/api/admin/build" && req.method === "POST") { if (!ownerLocal) throw new Error("Faça isso no próprio computador."); return send(res, 200, brand.build(b.token)); }
        if (p === "/api/admin/build" && req.method === "GET") return send(res, 200, brand.buildStatus());
        if (p === "/api/admin/cloud" && req.method === "POST") { if (!ownerLocal) throw new Error("Faça isso no próprio computador."); const r = brand.buildCloud(b.token); brand.openBuilds("nuvem"); return send(res, 200, r); }
        if (p === "/api/admin/open-builds") { if (!ownerLocal) throw new Error("Faça isso no próprio computador."); brand.openBuilds(); return send(res, 200, { ok: true }); }
        /*</ADMIN>*/
        if (p === "/api/license/activate") { const r = await brand.activate(b.key); motor.cloudChanged(); return send(res, 200, r); }
        if (p === "/api/license/enroll") { const r = await brand.enroll(b.qr || b.token); motor.cloudChanged(); return send(res, 200, r); }
        if (p === "/api/license/claim") { const r = await brand.claim(); if (r.claimed) motor.cloudChanged(); return send(res, 200, r); }
        if (p === "/api/license/usage") { const quota = await brand.fetchQuota(); return send(res, 200, { ok: true, quota }); }
        return send(res, 404, { error: "rota desconhecida" });
      } catch (e) { return send(res, 400, { error: e.message, code: e.code }); }
    }
    if (p === "/api/chat" && req.method === "POST") {
      const b = await readBody(req);
      try { return send(res, 200, await chat(b)); }
      catch (e) { return send(res, 502, { error: e.message, code: e.code || "upstream_error" }); }
    }
    if (p === "/api/search") { const q = u.searchParams.get("q") || ""; return send(res, 200, { resultados: await search(q) }); }
    if (p === "/api/page") { try { return send(res, 200, await readPage(u.searchParams.get("url") || "")); } catch (e) { return send(res, 200, { erro: e.message }); } }
    if (p === "/api/save" && req.method === "POST") { const b = await readBody(req); const full = saveFile(b.task, b.path, String(b.content ?? "")); return send(res, 200, { ok: true, full }); }
    if (p === "/api/remove" && req.method === "POST") {
      const b = await readBody(req);
      const dir = path.join(FILES_DIR, safeSeg(b.task)); const parts = String(b.path || "").split(/[\\/]+/).filter(x => x && x !== ".." && x !== ".").map(safeSeg);
      const full = path.join(dir, ...parts);
      if (parts.length && full.startsWith(dir + path.sep)) { try { fs.unlinkSync(full); } catch {} }
      return send(res, 200, { ok: true });
    }
    if (p === "/api/xlsx" && req.method === "POST") {
      const b = await readBody(req);
      try {
        const buf = buildXlsx(b.spec || {});
        if (b.download) { res.writeHead(200, { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "cache-control": "no-store" }); return res.end(buf); }
        return send(res, 200, { ok: true, full: saveFile(b.task, b.path || b.spec?.arquivo || "planilha.xlsx", buf) });
      } catch (e) { return send(res, 400, { error: "Não consegui montar a planilha: " + e.message }); }
    }
    if (p === "/api/open-folder" && req.method === "POST" && NUVEM) return send(res, 200, { ok: false });
    if (p === "/api/open-folder" && req.method === "POST") {
      fs.mkdirSync(FILES_DIR, { recursive: true });
      const cmd = process.platform === "win32" ? `explorer "${FILES_DIR}"` : process.platform === "darwin" ? `open "${FILES_DIR}"` : `xdg-open "${FILES_DIR}"`;
      exec(cmd, () => {}); return send(res, 200, { ok: true });
    }
    // ---- Canais ----
    if (p.startsWith("/api/channels") || p.startsWith("/api/business")) {
      const b = req.method === "POST" ? await readBody(req) : {};
      const P = channels.personal, B = channels.business;
      const routes = {
        "GET /api/channels": () => P.status(u.searchParams.get("fresh") === "1" || !!u.searchParams.get("t")),
        "POST /api/channels/whatsapp/login": () => P.waLogin(),
        "POST /api/channels/whatsapp/wait": () => P.waWait(b.qr),
        "POST /api/channels/whatsapp/owner": () => P.waOwner(b.phone),
        "POST /api/channels/telegram": () => P.telegram(b.token),
        "POST /api/channels/remove": () => P.remove(b.channel),
        "POST /api/channels/approve": () => P.approve(b.channel, b.code),
        "GET /api/business": () => ({ ...B.status(), inbox: B.inbox(), knowledge: B.knowledge.list() }),
        "POST /api/business/config": () => { B.setConfig(b); return B.status(); },
        "POST /api/business/tunnel": () => b.on ? B.startTunnel() : (B.stopTunnel(), B.status()),
        "POST /api/business/register": () => B.registerWebhooks(),
        "POST /api/business/test": () => B.test(),
        "GET /api/business/conv": () => B.getConv(u.searchParams.get("id") || ""),
        "POST /api/business/reply": () => B.humanReply(b.id, b.text),
        "POST /api/business/takeover": () => B.takeover(b.id, b.on),
        "GET /api/business/knowledge": () => B.knowledge.list(),
        "POST /api/business/knowledge/upload": () => {
          if (!b.filename || !b.contentBase64) throw new Error("arquivo ou conteúdo ausente");
          return B.knowledge.add(b.filename, Buffer.from(b.contentBase64, "base64"));
        },
        "POST /api/business/knowledge/delete": () => {
          if (!b.filename) throw new Error("nome do arquivo ausente");
          return B.knowledge.delete(b.filename);
        },
        "POST /api/business/knowledge/ask": () => {
          if (!b.query) throw new Error("pergunta vazia");
          return B.knowledge.ask(b.query);
        },
      };
      const fn = routes[req.method + " " + p];
      if (!fn) return send(res, 404, { error: "rota desconhecida" });
      try { return send(res, 200, (await fn()) ?? { ok: true }); } catch (e) { return send(res, 400, { error: e.message || String(e) }); }
    }
    // ---- OpenClaw ----
    if (p === "/api/openclaw/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(`data: ${JSON.stringify(forClient({ type: "status", ...ocPublic() }))}\n\n`);
      OC.listeners.add(res);
      const ping = setInterval(() => { try { res.write(": ping\n\n"); } catch {} }, 20000);
      req.on("close", () => { clearInterval(ping); OC.listeners.delete(res); });
      return;
    }
    if (p === "/api/openclaw/reconnect" && req.method === "POST") { setTimeout(ocConnect, 200); return send(res, 200, { ok: true }); }
    if (p === "/api/openclaw/rpc" && req.method === "POST") {
      const b = await readBody(req);
      const allowed = ["chat.send", "chat.abort", "chat.history", "exec.approval.resolve", "sessions.messages.subscribe", "sessions.list"];
      if (!allowed.includes(b.method)) return send(res, 400, { error: "método não permitido" });
      try { return send(res, 200, { ok: true, payload: await ocReq(b.method, b.params || {}, 60000) }); }
      catch (e) { return send(res, 200, { ok: false, error: e.message, code: e.error?.details?.code || e.error?.code }); }
    }
    return send(res, 404, { error: "rota desconhecida" });
  } catch (e) {
    return send(res, 500, { error: e.message || String(e) });
  }
});
function openAppWindow(url) {
  if (process.env.NO_OPEN) return;
  if (process.platform === "win32") {
    const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const pf = process.env.ProgramFiles || "C:\\Program Files";
    const candidates = [
      path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(pf86, "Google", "Chrome", "Application", "chrome.exe")
    ];
    const bin = candidates.find(p => fs.existsSync(p));
    if (bin) {
      try {
        const child = spawn(bin, [`--app=${url}`, "--window-size=1280,860"], {
          detached: true,
          stdio: "ignore"
        });
        child.unref();
        return;
      } catch {}
    }
    try {
      const child = spawn("cmd.exe", ["/c", "start", "", url], {
        detached: true,
        stdio: "ignore"
      });
      child.unref();
    } catch {}
  } else if (process.platform === "darwin") {
    try {
      const child = spawn("open", [url], { detached: true, stdio: "ignore" });
      child.unref();
    } catch {}
  } else {
    try {
      const child = spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
      child.unref();
    } catch {}
  }
}

server.listen(PORT, process.env.CDA_HOST || "127.0.0.1", () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log(`\n  ${brand.appName()} ${VERSION} aberta em ${url}`);
  console.log(`  Arquivos criados ficam em: ${FILES_DIR}`);
  console.log(`  Feche esta janela para parar.\n`);
  updater.start();
  openAppWindow(url);
  motor.ensure().catch(e => console.log("motor:", e.message));
  ocConnect();
  remote.boot();
  support.boot();
  syncKnowledgeSoon();
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { motor.shutdown(); channels.shutdown(); remote.shutdown(); setTimeout(() => process.exit(0), 300); });
process.on("exit", () => { motor.shutdown(); channels.shutdown(); remote.shutdown(); live.shutdown(); });
server.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    console.log(`\n  A porta ${PORT} já está em uso por outro programa.`);
    console.log(`  - Se a ${brand.appName()} já está aberta, use: http://127.0.0.1:${PORT}`);
    console.log(`  - Se você instalou uma versão de cliente antiga para testar, desinstale-a`);
    console.log(`    (Configurações do Windows > Aplicativos) ou reinicie o computador e tente de novo.\n`);
    openAppWindow(`http://127.0.0.1:${PORT}`);
    setTimeout(() => process.exit(0), 1000);
    return;
  }
  throw e;
});
