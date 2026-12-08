// Central de Agentes — servidor local (Node 18+, sem dependências).
// Uso: node servidor.mjs   → abre http://127.0.0.1:4173
// Faz: serve a página, guarda as chaves das IAs, alterna entre IAs quando uma falha,
// pesquisa na web, lê páginas, salva arquivos em ./meus-arquivos e conecta ao OpenClaw.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { exec, execFile, spawn, spawnSync } from "node:child_process";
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
import { criarMascote } from "./mascote.mjs";
import { criarWhatsAppEmpresa } from "./whatsapp-empresa.mjs";
import { criarPonteWhatsApp } from "./ponte-whatsapp.mjs";
import { criarTelegramDono } from "./telegram-dono.mjs";
import { carregarComponente, transcreverNaNuvem } from "./componentes.mjs";
import { criarConectoresRemotos } from "./conectores-remotos.mjs";
import { criarConectoresOAuth } from "./conectores-oauth.mjs";
import { migrarCasa, arquivarCasaAntiga } from "./migracao-casa.mjs";
import { criarCelular } from "./celular.mjs";
import { criarBateria } from "./bateria.mjs";
import { criarProfessor } from "./professor.mjs";
import { criarPainelCelular } from "./painel-celular.mjs";
import { criarMotorCentral } from "./motor-central.mjs";
import {
  criarDetectorAntiLoop,
  invocarCerebroDoAgente,
  criarSkillBank,
  criarBancoVetorialEmpresa,
  executarNoSandbox,
  executarComAutoCorrecao,
  validarComandoRpcAtuador,
  carregarVariaveisAmbiente,
  MODEL_ROUTING_MATRIX,
  rotearModeloPorFuncao,
  executarWebSearchAdapter,
  criarOrquestradorParalelo,
  criarGerenciadorHITL,
  verificarInterrupcaoHITL,
} from "./cerebro.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
carregarVariaveisAmbiente(path.join(DIR, ".env"));
const PORT = Number(process.env.PORT || 4173);
// Um erro solto em qualquer parte (conector, canal, navegador) não pode derrubar a Central: registra e segue.
process.on("unhandledRejection", (e) => { try { console.log("  erro não tratado (seguindo): " + (e?.stack || e?.message || e)); } catch {} });
process.on("uncaughtException", (e) => { try { console.log("  erro inesperado (seguindo): " + (e?.stack || e?.message || e)); } catch {} });
process.env.PORT = String(PORT);
// Versão na nuvem: cada cliente roda num computador isolado; os dados ficam num volume (CDA_DATA)
// e o acesso só chega pelo portal (CDA_PORTAL_SECRET). Na versão PC nada disso é usado.
const NUVEM = process.env.CDA_NUVEM === "1";
const DATA = process.env.CDA_DATA ? path.resolve(process.env.CDA_DATA) : DIR;
// Pasta interna do agente com o nome da Central (motor\casa\.central). Migra sozinha na 1ª abertura.
try { migrarCasa(DATA, (s) => console.log("  " + s)); } catch (e) { console.log("  pasta interna: " + e.message); }
setTimeout(() => { arquivarCasaAntiga(DATA, (s) => console.log("  " + s)).catch(() => {}); }, 3 * 60000).unref?.();
fs.mkdirSync(DATA, { recursive: true });
const CONFIG_PATH = path.join(DATA, "config.json");
const FILES_DIR = path.join(DATA, "meus-arquivos");
const VERSION = "4.1.33";

/* ---------------- Config ---------------- */
const DEFAULT_PROVIDERS = [
  { id: "gemini", name: "Google Gemini", free: true, vision: true, roleTag: "Multimodal & Contexto Longo", base: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash", keyUrl: "https://aistudio.google.com/apikey", enabled: true },
  { id: "perplexity", name: "Perplexity (Pesquisa em Tempo Real & Sonar)", free: false, vision: false, roleTag: "Busca Web em Tempo Real", base: "https://api.perplexity.ai", model: "sonar-pro", keyUrl: "https://www.perplexity.ai/settings/api", enabled: true },
  { id: "tavily", name: "Tavily Search (Busca Web para Agentes)", free: true, vision: false, searchOnly: true, roleTag: "Busca Web (Fallback)", base: "https://api.tavily.com", model: "search-advanced", keyUrl: "https://app.tavily.com/home", enabled: true },
  { id: "openai", name: "OpenAI (GPT-6 Astra · GPT-4.1 · Imagens)", free: false, vision: true, roleTag: "Web, Computador & Imagens", base: "https://api.openai.com/v1", model: "gpt-4.1", keyUrl: "https://platform.openai.com/api-keys", enabled: true },
  { id: "anthropic", name: "Claude (Anthropic · Fable / Opus / Sonnet)", free: false, vision: true, roleTag: "Orquestrador & Código", base: "https://api.anthropic.com/v1", model: "claude-sonnet-5-5", keyUrl: "https://console.anthropic.com/settings/keys", enabled: true },
  { id: "deepseek", name: "DeepSeek (Código & Raciocínio)", free: false, vision: false, roleTag: "Engenharia de Código & Sandbox", base: "https://api.deepseek.com/v1", model: "deepseek-chat", keyUrl: "https://platform.deepseek.com/api_keys", enabled: true },
  { id: "groq", name: "Groq", free: true, vision: false, roleTag: "Respostas Ultra-Rápidas", base: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", keyUrl: "https://console.groq.com/keys", enabled: true },
  { id: "openrouter", name: "OpenRouter (Gateway Unificado · Modelos Grátis e Pro)", free: true, vision: true, roleTag: "Gateway Multi-Modelo", base: "https://openrouter.ai/api/v1", model: "openai/gpt-oss-120b:free", keyUrl: "https://openrouter.ai/keys", enabled: true },
  { id: "cerebras", name: "Cerebras", free: true, vision: false, roleTag: "Inferência Rápida", base: "https://api.cerebras.ai/v1", model: "gpt-oss-120b", keyUrl: "https://cloud.cerebras.ai", enabled: true },
  { id: "sambanova", name: "SambaNova", free: true, vision: false, roleTag: "DeepSeek & Llama Grátis", base: "https://api.sambanova.ai/v1", model: "DeepSeek-V3.1", keyUrl: "https://cloud.sambanova.ai/apis", enabled: true },
  { id: "xai", name: "xAI (Grok)", free: false, vision: true, roleTag: "Raciocínio & Tempo Real", base: "https://api.x.ai/v1", model: "grok-3-mini", keyUrl: "https://console.x.ai", enabled: true },
  { id: "aimlapi", name: "AIML API (300+ modelos)", free: false, vision: true, roleTag: "Hub Multi-Modelo", base: "https://api.aimlapi.com/v1", model: "gpt-4o-mini", keyUrl: "https://aimlapi.com/app/keys", enabled: true },
  { id: "ollama", name: "Ollama (no seu PC)", free: true, vision: true, local: true, roleTag: "Inkling 2 Cloud + Offline no PC", base: "http://127.0.0.1:11434/v1", model: "inkling-2-small:cloud", keyUrl: "https://ollama.com/download", enabled: true },
];
const PROVIDER_ENV_MAP = {
  perplexity: "PERPLEXITY_API_KEY",
  tavily: "TAVILY_API_KEY",
  openai: "OPENAI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
  groq: "GROQ_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  xai: "XAI_API_KEY",
};
function syncProviderEnv(cfg) {
  for (const p of cfg.providers || []) {
    const envVar = PROVIDER_ENV_MAP[p.id];
    if (!envVar) continue;
    if (p.enabled && p.key && String(p.key).trim()) {
      process.env[envVar] = String(p.key).trim();
    } else if (!p.key && process.env[envVar] && !/^(mock|test)/i.test(process.env[envVar])) {
      p.key = String(process.env[envVar]).trim();
    } else if (!p.enabled && process.env[envVar]) {
      delete process.env[envVar];
    }
  }
}
function loadConfig() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")); } catch {}
  const saved = Object.fromEntries((c.providers || []).map(p => [p.id, p]));
  c.providers = DEFAULT_PROVIDERS.map(d => ({ ...d, ...(saved[d.id] ? { key: saved[d.id].key || "", model: saved[d.id].model || d.model, enabled: saved[d.id].enabled ?? d.enabled, base: saved[d.id].base || d.base } : { key: "" }) }));
  c.order = Array.isArray(c.order) && c.order.length ? c.order.filter(id => DEFAULT_PROVIDERS.some(d => d.id === id)) : DEFAULT_PROVIDERS.map(p => p.id);
  // New providers added in an update join the fallback line in their default position.
  DEFAULT_PROVIDERS.forEach((d, i) => { if (!c.order.includes(d.id)) { const prev = DEFAULT_PROVIDERS.slice(0, i).map(x => x.id).filter(id => c.order.includes(id)).pop(); c.order.splice(prev ? c.order.indexOf(prev) + 1 : 0, 0, d.id); } });
  syncProviderEnv(c);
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
const publicProvider = (p) => ({ id: p.id, name: p.name, free: p.free, vision: p.vision, local: !!p.local, searchOnly: !!p.searchOnly, roleTag: p.roleTag || "", model: p.model, base: p.base, keyUrl: p.keyUrl, enabled: p.enabled, hasKey: !!p.key, keyHint: p.key ? "••••" + p.key.slice(-4) : "", usable: usable(p) });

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
function hasImages(messages) { return Array.isArray(messages) && messages.some(m => Array.isArray(m.content) && m.content.some(p => p?.type === "image_url")); }

async function extractOcrFromDataUrl(dataUrl) {
  const m = /^data:image\/([a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(String(dataUrl || ""));
  if (!m) return { dims: "", text: "" };
  const rawExt = m[1].toLowerCase();
  const ext = rawExt === "jpeg" ? "jpg" : /^(png|jpg|bmp|gif|webp)$/.test(rawExt) ? rawExt : "png";
  const tmpFile = path.join(os.tmpdir(), `cda-ocr-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.${ext}`);
  try {
    fs.writeFileSync(tmpFile, Buffer.from(m[2], "base64"));
    if (process.platform !== "win32") return { dims: "", text: "" };
    const psScript = [
      `$ErrorActionPreference = 'Stop'`,
      `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8`,
      `$p = $env:CDA_OCR_IMG`,
      `Add-Type -AssemblyName System.Drawing`,
      `$img = [System.Drawing.Image]::FromFile($p)`,
      `$w = $img.Width; $h = $img.Height`,
      `$img.Dispose()`,
      `$lines = @()`,
      `try {`,
      `  Add-Type -AssemblyName System.Runtime.WindowsRuntime`,
      `  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]`,
      `  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]`,
      `  $null = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]`,
      `  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.IsGenericMethod })[0]`,
      `  function AwaitWinRT($op, $type) { $g = $asTask.MakeGenericMethod($type); $t = $g.Invoke($null, @($op)); $t.Wait(); return $t.Result }`,
      `  $sf = AwaitWinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])`,
      `  $stream = AwaitWinRT ($sf.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])`,
      `  try {`,
      `    $dec = AwaitWinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])`,
      `    $sb = AwaitWinRT ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])`,
      `    $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()`,
      `    if ($eng) {`,
      `      $res = AwaitWinRT ($eng.RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])`,
      `      foreach ($ln in $res.Lines) { $t = ([string]$ln.Text).Trim(); if ($t) { $lines += $t } }`,
      `    }`,
      `  } finally { $stream.Dispose() }`,
      `} catch {}`,
      `Write-Output ("DIMS:" + $w + "x" + $h)`,
      `foreach ($t in $lines) { Write-Output ("LINE:" + $t) }`
    ].join("\n");
    const out = await new Promise((resolve) => {
      execFile(
        "powershell",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
        { timeout: 15000, windowsHide: true, maxBuffer: 4 * 1048576, env: { ...process.env, CDA_OCR_IMG: tmpFile } },
        (_err, stdout) => resolve(String(stdout || ""))
      );
    });
    let dims = "";
    const textLines = [];
    for (const line of out.split(/\r?\n/)) {
      if (line.startsWith("DIMS:")) dims = line.slice(5).trim();
      else if (line.startsWith("LINE:")) textLines.push(line.slice(5));
    }
    return { dims, text: textLines.join("\n").trim() };
  } catch {
    return { dims: "", text: "" };
  } finally {
    try { fs.rmSync(tmpFile, { force: true }); } catch {}
  }
}

async function convertImageMessagesForTextModel(messages) {
  if (!Array.isArray(messages)) return messages;
  const out = [];
  for (const m of messages) {
    if (!m || !Array.isArray(m.content) || !m.content.some(p => p?.type === "image_url")) {
      out.push(m);
      continue;
    }
    const textParts = [];
    for (const part of m.content) {
      if (!part) continue;
      if (part.type === "text" && part.text) {
        textParts.push(part.text);
      } else if (part.type === "image_url") {
        const url = part.image_url?.url || part.image_url || "";
        const ocr = await extractOcrFromDataUrl(url);
        const dimInfo = ocr.dims ? ` (${ocr.dims} px)` : "";
        if (ocr.text) {
          textParts.push(`[Imagem anexada${dimInfo} — Texto extraído por OCR nativo do Windows]:\n${ocr.text}`);
        } else {
          textParts.push(`[Imagem anexada${dimInfo} — Nenhum texto legível detectado pelo OCR nativo do Windows]`);
        }
      }
    }
    out.push({ ...m, content: textParts.join("\n\n").trim() || "[Imagem anexada]" });
  }
  return out;
}
async function callProvider(p, body, ms = 120000) {
  const headers = { "content-type": "application/json" };
  if (p.key) headers.authorization = "Bearer " + p.key;
  if (p.id === "openrouter") { headers["HTTP-Referer"] = "http://127.0.0.1"; headers["X-Title"] = "Central de Agentes"; }
  if (p.id === "anthropic") { headers["x-api-key"] = p.key; headers["anthropic-version"] = "2023-06-01"; }
  const payload = { model: p.model, messages: body.messages, temperature: body.temperature ?? 0.3 };
  if ((p.id === "ollama" || /:11434\b/.test(p.base || "")) && !/[:\-]cloud\b/i.test(p.model || "")) {
    const temp = body.temperature ?? 0.1;
    payload.temperature = temp;
    payload.keep_alive = "30m";
    payload.options = { num_ctx: 8192, temperature: temp };
  }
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
  rapido: ["groq", "cerebras", "gemini", "sambanova", "perplexity", "ollama", "openrouter", "openai", "deepseek", "xai", "aimlapi", "anthropic"],
  avancado: ["anthropic", "openai", "gemini", "deepseek", "perplexity", "openrouter", "aimlapi", "xai", "sambanova", "cerebras", "groq", "ollama"],
};
const ROLE_PROVIDER_PREF = {
  orchestrator: ["anthropic", "gemini", "openrouter", "openai", "deepseek", "groq"],
  code_engineer: ["anthropic", "deepseek", "openrouter", "openai", "gemini", "groq"],
  web_computer_use: ["openai", "anthropic", "openrouter", "gemini", "xai", "groq"],
  multimodal: ["gemini", "openai", "anthropic", "openrouter", "xai"],
  search: ["perplexity", "gemini", "groq", "openrouter", "openai"],
};
const TIER_IDS = ["rapido", "padrao", "avancado"];

let CACHED_OLLAMA = null;
let LAST_OLLAMA_CHECK = 0;

function findOllamaBinary() {
  if (process.platform !== "win32") {
    const cands = ["/usr/local/bin/ollama", "/opt/homebrew/bin/ollama", "ollama"];
    return cands.find(c => c === "ollama" || fs.existsSync(c)) || "ollama";
  }
  const cands = [
    path.join(process.env.LOCALAPPDATA || "", "Programs", "Ollama", "ollama.exe"),
    path.join(process.env.ProgramFiles || "C:\\Program Files", "Ollama", "ollama.exe"),
    "ollama"
  ];
  return cands.find(c => c === "ollama" || (c && fs.existsSync(c))) || "ollama";
}

async function getOllamaProvider(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && CACHED_OLLAMA && (now - LAST_OLLAMA_CHECK < 15000)) {
    return CACHED_OLLAMA;
  }
  const cfgOllama = (CFG.providers && CFG.providers.find(p => p.id === "ollama")) || {
    id: "ollama",
    name: "Ollama (no seu PC)",
    base: "http://127.0.0.1:11434/v1",
    model: "inkling-2-small:cloud",
    vision: true,
    enabled: true,
    local: true
  };
  const cfgModel = String(cfgOllama.model || "").trim();
  const cloudModel = /[:\-]cloud\b/i.test(cfgModel) ? cfgModel : "";

  async function queryModels() {
    const res = await fetchT("http://127.0.0.1:11434/api/tags", {}, 8000);
    if (!res.ok) return null;
    const data = await res.json();
    // Modelos físicos baixados para fallback offline (ignora embeddings e aliases :cloud/-cloud).
    const models = (data.models || []).map(m => m.name).filter(n => n && !/embed|[:\-]cloud\b/i.test(n));
    if (!models.length && !cloudModel) return null;
    let chosen = (!cloudModel && cfgModel)
      ? models.find(m => m === cfgModel || m.startsWith(cfgModel.split(":")[0] + ":"))
      : null;
    if (!chosen && models.length) chosen = models.find(m => /llama3\.2/i.test(m)) || models.find(m => /qwen/i.test(m) && !/vl/i.test(m)) || models.find(m => /llama3/i.test(m)) || models.find(m => /gemma/i.test(m)) || models[0];
    const fastModel = models.find(m => /llama3\.2/i.test(m)) || models.find(m => /gemma:2b/i.test(m)) || chosen || cloudModel;
    return { model: chosen || cloudModel, fastModel, cloudModel };
  }

  let resolved = null;
  try {
    resolved = await queryModels();
  } catch {
    try {
      const ollamaBin = findOllamaBinary();
      const cp = spawn(ollamaBin, ["serve"], { detached: true, stdio: "ignore", windowsHide: true });
      cp.on("error", () => {});
      cp.unref();
      for (let i = 0; i < 6 && !resolved; i++) {
        await new Promise(r => setTimeout(r, 1000));
        try { resolved = await queryModels(); } catch {}
      }
    } catch {}
  }

  if (resolved?.model) {
    CACHED_OLLAMA = {
      ...cfgOllama,
      base: cfgOllama.base || "http://127.0.0.1:11434/v1",
      model: resolved.model,
      fastModel: resolved.fastModel || resolved.model,
      cloudModel: resolved.cloudModel || "",
      vision: !!(cfgOllama.vision || resolved.cloudModel),
      enabled: true,
      local: true
    };
    LAST_OLLAMA_CHECK = Date.now();
    return CACHED_OLLAMA;
  }
  return null;
}

function isNetworkFailure(errOrMsg, status) {
  const txt = String(errOrMsg?.message || errOrMsg || "");
  if (errOrMsg?.name === "AbortError" || errOrMsg?.name === "TimeoutError") return true;
  if (status === 502 || status === 503 || status === 504) return true;
  return /fetch failed|failed to fetch|econnrefused|econnreset|enotfound|eai_again|etimedout|timed out|timeout|abort|network|und_err|socket|offline/i.test(txt);
}

async function injectCompanyRagMessages(rawMessages, defaultSystem = "") {
  const baseMsgs = Array.isArray(rawMessages) ? rawMessages : [];
  const lastUser = [...baseMsgs].reverse().find(m => m.role === "user");
  const userQuery = !lastUser ? "" : (typeof lastUser.content === "string"
    ? lastUser.content
    : (Array.isArray(lastUser.content) ? lastUser.content.map(x => x?.text || "").join(" ") : ""));
  let ragText = "";
  if (userQuery.trim().length >= 3) {
    try {
      const rag = await bancoVetorial.construirContextoRag(userQuery, { topK: 6, minScore: 0.2, maxChars: 5500 });
      ragText = rag?.text || "";
    } catch {}
  }

  const groundingHeader = [
    "REGRA DE PRECISÃO ABSOLUTA DO MOTOR:",
    "1. Responda ESTRITAMENTE com base nos dados de \"Conhecimento relevante recuperado do PC/empresa\" abaixo.",
    "2. Copie valores em R$, percentuais, pesos (kg), placas, CNPJs, códigos, nomes e prazos EXATAMENTE como estão escritos no documento.",
    "3. Respeite rigorosamente palavras como PROIBIDO, NÃO CUMULATIVO, ISENTO e OBRIGATÓRIO — nunca inverta uma proibição.",
    "4. Não invente informações fora dos documentos fornecidos."
  ].join("\n");
  const ragDirective = ragText ? `${groundingHeader}\n\n${ragText}` : "";

  const hasSys = baseMsgs.some(m => m.role === "system");
  if (hasSys) {
    let injected = false;
    const messages = baseMsgs.map(m => {
      if (!injected && m.role === "system") {
        injected = true;
        const c = String(m.content || "");
        if (ragDirective && !c.includes("REGRA DE PRECISÃO ABSOLUTA DO MOTOR:") && !c.includes("Conhecimento relevante recuperado do PC/empresa:")) {
          return { ...m, content: c + "\n\n" + ragDirective };
        }
      }
      return m;
    });
    return { messages, ragText };
  }
  const sysText = defaultSystem
    ? (ragDirective ? `${defaultSystem}\n\n${ragDirective}` : defaultSystem)
    : ragDirective;
  const messages = sysText ? [{ role: "system", content: sysText }, ...baseMsgs] : baseMsgs;
  return { messages, ragText };
}

async function callOllamaOffline(ollama, body) {
  const fastLocal = !!body.fastLocal;
  const offlineTools = fastLocal ? [] : (body.tools || []).filter(t => !/pesquisar|search|buscar|pagina|page|web/i.test(t.function?.name || ""));
  const targetOllama = (fastLocal && ollama.fastModel) ? { ...ollama, model: ollama.fastModel } : ollama;
  const { messages } = await injectCompanyRagMessages(
    body.messages,
    "Você é o assistente inteligente da Central de Agentes. Responda de forma ágil, clara e direta em português do Brasil."
  );

  const offlineBody = {
    ...body,
    messages,
    tools: offlineTools.length ? offlineTools : undefined
  };

  let cloudErr = null;
  if (ollama.cloudModel && !body.forceOfflineOnly) {
    try {
      const rCloud = await callProvider({ ...ollama, model: ollama.cloudModel }, offlineBody, 45000);
      return { ...rCloud, model: ollama.cloudModel, cloud: true };
    } catch (ce) {
      cloudErr = ce;
      if (targetOllama.model === ollama.cloudModel) throw ce;
      console.log(`  Ollama Cloud (${ollama.cloudModel}) indisponível (${ce.message || ce}): usando fallback offline (${targetOllama.model}).`);
    }
  }

  const hasImgs = hasImages(offlineBody.messages);
  const imgTarget = (hasImgs && ollama.fastModel) ? { ...targetOllama, model: ollama.fastModel } : targetOllama;
  let localBody = offlineBody;
  if (hasImgs) {
    localBody = {
      ...offlineBody,
      messages: await convertImageMessagesForTextModel(offlineBody.messages),
      tools: undefined
    };
  }
  const ocrFallbackReply = () => {
    if (!hasImgs) return null;
    const chunks = (localBody.messages || [])
      .filter(m => m?.role === "user" && typeof m.content === "string" && m.content.includes("Texto extraído por OCR nativo do Windows]:"))
      .map(m => {
        const idx = m.content.indexOf("[Imagem anexada");
        return idx >= 0 ? m.content.slice(idx).trim() : m.content.trim();
      })
      .filter(Boolean);
    if (!chunks.length) return null;
    return { message: { content: chunks[chunks.length - 1], tool_calls: [] }, model: "windows-ocr-local", cloud: false };
  };

  try {
    const r = await callProvider(imgTarget, localBody, 120000);
    return { ...r, model: imgTarget.model, cloud: false };
  } catch (e) {
    const ocrReply = ocrFallbackReply();
    if (ocrReply) return ocrReply;
    // Alguns modelos locais no Ollama não suportam tool calling ou falham no esquema de tools: tenta resposta direta sem tools.
    if (localBody.tools && localBody.tools.length) {
      const r = await callProvider(imgTarget, { ...localBody, tools: undefined }, 120000);
      return { ...r, model: imgTarget.model, cloud: false };
    }
    throw cloudErr && isNetworkFailure(e, e.status) ? cloudErr : e;
  }
}

function isNoCreditsOrAuthError(msg, status) {
  const txt = String(msg || "");
  if (/no credits remaining|insufficient_quota|credit balance is too low|billing|quota exceeded|invalid_api_key|incorrect api key/i.test(txt)) return true;
  return status === 401 || status === 402;
}
async function chat(body) {
  const roleKey = body.role && MODEL_ROUTING_MATRIX[body.role] ? body.role : null;
  const roleRoute = roleKey ? rotearModeloPorFuncao(roleKey) : null;
  const roleToTier = { orchestrator: "avancado", code_engineer: "avancado", web_computer_use: "padrao", search: "rapido", multimodal: "padrao" };
  const tier = TIER_IDS.includes(body.provider) ? body.provider : (roleKey && !body.provider ? roleToTier[roleKey] : null);
  const timeoutMs = roleRoute ? roleRoute.timeoutMs : 60000;
  if (body.provider === "ollama") {
    const ollama = await getOllamaProvider();
    if (ollama) {
      const r = await callOllamaOffline(ollama, body);
      return { ...r, provider: "ollama", providerName: `${brand.appName()} (${r.cloud ? "Inkling 2 Cloud" : "Offline"})`, model: r.model || ollama.model };
    }
  }
  const cp = cloudProvider();
  if (cp) {
    // Cliente: sempre a nuvem. A resposta volta só com o nome da marca.
    const t = brand.tiers().find(x => x.id === (tier || "padrao"));
    if (t && !t.allowed) { const e = new Error("Este modelo não está no seu plano. Veja Configurações → Cobrança."); e.code = "plan"; throw e; }
    try {
      // Timeout adequado para o papel especialista (45s..90s)
      const { messages: ragMsgs } = await injectCompanyRagMessages(body.messages);
      const cloudBody = { ...body, messages: ragMsgs };
      const r = await callProvider({ ...cp, model: tier || "padrao" }, cloudBody, timeoutMs);
      return { ...r, provider: "nuvem", providerName: brand.appName(), model: t?.name || "", specialistRole: roleKey || "orchestrator", specialistModel: roleRoute?.model || "" };
    }
    catch (e) {
      const msg = String(e.message || e).replace(/^[^:]+:\s*\d+\s*/, "");
      if (isNetworkFailure(e, e.status)) {
        const ollama = await getOllamaProvider();
        if (ollama) {
          try {
            const r = await callOllamaOffline(ollama, { ...body, forceOfflineOnly: true });
            return { ...r, provider: "ollama", providerName: `${brand.appName()} (Offline)`, model: r.model || ollama.model };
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
        const r = await callOllamaOffline(ollama, body);
        return { ...r, provider: "ollama", providerName: `${brand.appName()} (${r.cloud ? "Inkling 2 Cloud" : "Offline"})`, model: r.model || ollama.model };
      } catch (oe) {
        console.error("Erro no Ollama offline (cliente):", oe.message || oe);
      }
    }
    const e = new Error("A IA ainda não está liberada. Ative a sua licença em Configurações → Cobrança ou inicie o Ollama.");
    e.code = "license";
    throw e;
  }
  const order = (tier && TIER_ORDER[tier] ? TIER_ORDER[tier] : CFG.order).map(id => CFG.providers.find(p => p.id === id)).filter(Boolean);
  let list = order.filter(p => usable(p) && !p.searchOnly);
  if (roleKey && ROLE_PROVIDER_PREF[roleKey]) {
    const pref = ROLE_PROVIDER_PREF[roleKey];
    list = [...list].sort((a, b) => {
      const ia = pref.indexOf(a.id); const ib = pref.indexOf(b.id);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });
  }
  if (body.provider && body.provider !== "auto" && !tier) {
    const first = list.find(p => p.id === body.provider);
    if (first) list = [first, ...list.filter(p => p !== first)];
  }
  if (hasImages(body.messages)) list = list.filter(p => p.vision);
  const ocp = ownerCloudProvider(tier || "padrao");
  if (ocp && !list.some(x => x.id === "nuvem")) list.push(ocp);
  if (!list.length) {
    const offlineOnly = await getOllamaProvider();
    if (offlineOnly) {
      const r = await callOllamaOffline(offlineOnly, body);
      return { ...r, provider: "ollama", providerName: `${brand.appName()} (${r.cloud ? "Inkling 2 Cloud" : "Offline"})`, model: r.model || offlineOnly.model };
    }
    const e = new Error(hasImages(body.messages) ? "Nenhuma IA com leitura de imagem configurada (use o Gemini)." : "Nenhuma IA configurada. Abra Conta e cole uma chave grátis."); e.code = "no_provider"; throw e;
  }
  const errors = [];
  let transient429 = false;
  let triedLocalOllama = false;
  // Limite por minuto (429) costuma liberar em segundos: espera e tenta a lista de novo antes de desistir.
  // Se o 429 for falta de saldo/crédito ou chave inválida, desativa o conector imediatamente e pula para o próximo sem atrasar.
  for (let pass = 0; pass < 3; pass++) {
    transient429 = false;
    for (const p of list) {
      if (!p.enabled) continue;
      try {
        let r;
        if (p.id === "ollama") {
          const liveOllama = (await getOllamaProvider()) || p;
          triedLocalOllama = true;
          r = await callOllamaOffline(liveOllama, body);
          r.providerName = `${brand.appName()} (${r.cloud ? "Inkling 2 Cloud" : "Offline"})`;
        } else {
          r = await callProvider(p, body);
        }
        r.fallbackFrom = errors.length ? [...new Set(errors.map(e => e.split(":")[0]))] : undefined;
        return r;
      } catch (e) {
        const msg = e.message || String(e);
        errors.push(msg);
        if (isNoCreditsOrAuthError(msg, e.status) && p.id !== "nuvem" && p.id !== "ollama") {
          p.enabled = false;
          saveConfig();
          syncProviderEnv(CFG);
          setTimeout(() => motor.action("keysChanged").catch(() => {}), 200);
          console.log(`  Conector "${p.name}" pausado automaticamente (sem créditos ou chave inválida): passando para o próximo.`);
          continue;
        }
        if (e.status === 429) { p.limitedAt = Date.now(); transient429 = true; }
      }
    }
    if (!transient429) break;
    await new Promise(r => setTimeout(r, pass === 0 ? 12000 : 25000));
  }
  if (!triedLocalOllama) {
    const offlineFallback = await getOllamaProvider();
    if (offlineFallback) {
      try {
        const allNetErr = errors.length > 0 && errors.every(x => isNetworkFailure(x));
        const r = await callOllamaOffline(offlineFallback, allNetErr ? { ...body, forceOfflineOnly: true } : body);
        r.fallbackFrom = errors.length ? [...new Set(errors.map(e => e.split(":")[0]))] : undefined;
        return { ...r, provider: "ollama", providerName: `${brand.appName()} (${r.cloud ? "Inkling 2 Cloud" : "Offline"})`, model: r.model || offlineFallback.model };
      } catch (oe) {
        errors.push(oe.message || String(oe));
      }
    }
  }
  const allNet = errors.length > 0 && errors.every(x => isNetworkFailure(x));
  const e = new Error(allNet ? "Sem conexão com a internet. Verifique sua rede ou inicie o Ollama para rodar offline." : "Todas as IAs falharam: " + errors.join(" | "));
  e.code = allNet ? "no_internet" : (errors.some(x => / 429 /.test(x)) ? "rate_limited" : "upstream_error");
  throw e;
}

/* ---------------- Web ---------------- */
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const decode = (s) => String(s).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
const strip = (s) => decode(String(s).replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
async function search(q) {
  if ((process.env.PERPLEXITY_API_KEY && process.env.PERPLEXITY_API_KEY !== "mock") || process.env.TAVILY_API_KEY) {
    try {
      const ad = await executarWebSearchAdapter({ query: q, limit: 8 });
      if (ad?.results?.length) {
        return ad.results.map(r => ({ titulo: r.title, url: r.url, trecho: r.snippet, data: r.published_date || null, provider: ad.provider_used }));
      }
    } catch {}
  }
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
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico)$/i;
function detectImageMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return "";
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 && buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A) return "image/png";
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "image/gif";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buf[0] === 0x42 && buf[1] === 0x4D) return "image/bmp";
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return "image/x-icon";
  return "";
}
function isValidImageBuffer(buf) {
  return !!detectImageMime(buf);
}
function decodeImageBufferIfNeeded(filePath, content) {
  if (Buffer.isBuffer(content)) return content;
  const raw = String(content ?? "").trim();
  if (!raw) return null;
  let b64 = "";
  const imgTagMatch = raw.match(/<img[^>]+src=["']data:image\/[^;]+;base64,([^"']+)["']/i);
  if (imgTagMatch) b64 = imgTagMatch[1];
  else {
    const dataUrlMatch = raw.match(/^data:(?:image\/[^;]+|application\/octet-stream);base64,([\s\S]+)$/i);
    if (dataUrlMatch) b64 = dataUrlMatch[1];
    else if (IMAGE_EXT_RE.test(String(filePath || "")) && /^[A-Za-z0-9+/=\s]+$/.test(raw) && raw.length >= 64) {
      b64 = raw;
    }
  }
  if (!b64) return null;
  try {
    const buf = Buffer.from(b64.replace(/\s+/g, ""), "base64");
    if (buf.length >= 16 && (isValidImageBuffer(buf) || IMAGE_EXT_RE.test(String(filePath || "")))) {
      return buf;
    }
  } catch {}
  return null;
}

// ---------- BIBLIOTECA: tudo o que o agente produziu, num lugar só (painel e app) ----------
const BIB_RAIZES = () => [FILES_DIR, path.join(DATA, "motor", "casa", ".central", "workspace"), path.join(DATA, "dados", "celular", "arquivos")];
const BIB_TEMP = new Set(["temp", "tmp"]); // pasta temporária: só entra o que é entrega final (vídeo, slides, app, PDF, planilha, zip)
const BIB_FINAL = new Set(["video", "slides", "app", "planilha"]);
const BIB_FORA = new Set(["node_modules", ".git", ".venv", "venv", "__pycache__", "teste-bateria", "ferramentas", ".cache", "build", "dist", ".gradle", "intermediates", "skills", "habilidades", "memoria", "memory", "agents", "sessions", "sessoes", "logs", "vozes", "cache", "media", "inbound", "recebidos", "anexos-recebidos"]); // áudios e anexos que chegaram de fora não são "produção" do agente
const BIB_TIPOS = { pdf: "documento", doc: "documento", docx: "documento", txt: "documento", md: "documento", rtf: "documento", odt: "documento",
  html: "site", htm: "site", ppt: "slides", pptx: "slides", odp: "slides", xls: "planilha", xlsx: "planilha", csv: "planilha", ods: "planilha",
  png: "imagem", jpg: "imagem", jpeg: "imagem", gif: "imagem", webp: "imagem", svg: "imagem", mp4: "video", mov: "video", webm: "video", mkv: "video",
  mp3: "audio", wav: "audio", ogg: "audio", m4a: "audio", apk: "app", aab: "app", zip: "outro", json: "outro" };
const BIB_LIXO = /^(package(-lock)?\.json|notas\.md|leia-?me\.md|readme\.md|skill\.md|robots\.txt|sitemap\.xml|banner\.html|favicon\.(svg|ico|png)|cena[_-]?\d+\.mp4|clipe\d+\.mp4|quadro\d+\.png|combined\.mp4|juntos\.mp4)$/i;
function bibListar() {
  const itens = []; const vistos = new Set();
  for (const raiz of BIB_RAIZES()) {
    const andar = (dir, nivel, temp = false) => {
      if (nivel > 6 || itens.length > 3000) return;
      let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        if (e.name.startsWith(".") && e.name !== ".central") continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (!BIB_FORA.has(e.name.toLowerCase())) andar(p, nivel + 1, temp || BIB_TEMP.has(e.name.toLowerCase())); continue; }
        const ext = path.extname(e.name).slice(1).toLowerCase(); const tipo = BIB_TIPOS[ext]; if (!tipo) continue;
        if (temp && !(BIB_FINAL.has(tipo) || ext === "pdf" || ext === "docx" || ext === "zip")) continue;
        if (ext === "json" && !/entrega|resultado|relat/i.test(e.name)) continue;
        if (raiz !== FILES_DIR && ["md", "txt"].includes(ext)) continue; // na área de trabalho do agente, texto solto é rascunho
        if (BIB_LIXO.test(e.name)) continue;
        let st; try { st = fs.statSync(p); } catch { continue; } if (!st.size) continue;
        const real = path.resolve(p).toLowerCase(); if (vistos.has(real)) continue; vistos.add(real);
        const rel = path.relative(raiz, p).split(path.sep);
        const ehProj = rel[0] === "projetos" && rel.length > 2;
        const pasta = rel.length > 1 ? (ehProj ? rel[1] : rel[0]) : "";
        const prio = ehProj ? 3 : pasta === "projetos" ? 2 : pasta === "envios" ? 1 : 0;
        itens.push({ id: Buffer.from(path.resolve(p)).toString("base64url"), nome: e.name, ext, tipo, pasta, kb: Math.max(1, Math.round(st.size / 1024)), data: st.mtimeMs, _prio: prio });
      }
    };
    andar(raiz, 0);
  }
  // Remove cópias duplicadas (ex.: mesmo arquivo salvo em projetos/site-locavia e também copiado em meus-arquivos/<tarefa>)
  itens.sort((a, b) => (b._prio - a._prio) || (b.data - a.data));
  const unicos = []; const porAssin = new Map();
  for (const x of itens) {
    const k = `${x.nome.toLowerCase()}|${x.kb}`;
    const ant = porAssin.get(k);
    if (ant && Math.abs(ant.data - x.data) < 15 * 60000) {
      (ant.extras ||= []).push(x.id);
      if (x.data > ant.data) ant.data = x.data;
      continue;
    }
    const { _prio, ...limpo } = x;
    porAssin.set(k, limpo);
    unicos.push(limpo);
  }
  return unicos.sort((a, b) => b.data - a.data).slice(0, 600);
}
function bibApagar(ids) {
  const lista = Array.isArray(ids) ? ids : [ids];
  let apagados = 0; const dirs = new Set();
  for (const id of lista) {
    const f = bibCaminho(id, null);
    if (!f) continue;
    try {
      fs.rmSync(f, { force: true });
      apagados++;
      dirs.add(path.dirname(f));
    } catch {}
  }
  // Limpa subpastas que ficaram vazias dentro das raízes da biblioteca (nunca apaga as raízes em si)
  const raizes = BIB_RAIZES().map((r) => path.resolve(r).toLowerCase());
  for (const d of dirs) {
    let cur = path.resolve(d);
    for (let i = 0; i < 3; i++) {
      if (raizes.includes(cur.toLowerCase()) || /[\\/](projetos|envios|temp)$/i.test(cur)) break;
      try { if (fs.readdirSync(cur).length === 0) { fs.rmdirSync(cur); cur = path.dirname(cur); } else break; } catch { break; }
    }
  }
  return apagados;
}
function bibCaminho(id, caminho) {
  let p = ""; try { p = caminho ? path.resolve(String(caminho)) : path.resolve(Buffer.from(String(id || ""), "base64url").toString("utf8")); } catch { return null; }
  const ok = BIB_RAIZES().some((r) => { const rr = path.resolve(r) + path.sep; return p.toLowerCase().startsWith(rr.toLowerCase()); });
  return ok && fs.existsSync(p) && fs.statSync(p).isFile() ? p : null;
}
const BIB_MIME = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", csv: "text/plain; charset=utf-8" };
const safeSeg = (s) => String(s || "tarefa").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.\- ]+/g, "_").trim().slice(0, 80) || "tarefa";
function saveFile(taskTitle, rel, content) {
  const dir = path.join(FILES_DIR, safeSeg(taskTitle));
  const parts = String(rel).split(/[\\/]+/).filter(x => x && x !== ".." && x !== ".").map(safeSeg);
  const full = path.join(dir, ...parts);
  if (!full.startsWith(dir)) throw new Error("caminho inválido");
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const binBuf = Buffer.isBuffer(content) ? content : decodeImageBufferIfNeeded(full, content);
  fs.writeFileSync(full, binBuf ?? content);
  return full;
}

const AUDIO_EXT_RE = /\.(mp3|wav|ogg|opus|m4a|webm|aac|flac)$/i;
const AUDIO_MIME = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".m4a": "audio/mp4",
  ".webm": "audio/webm",
  ".aac": "audio/aac",
  ".flac": "audio/flac",
};

async function transcribeAudioBuffer(filename, buf) {
  const ext = path.extname(String(filename || "audio.wav")).toLowerCase() || ".wav";
  const mime = AUDIO_MIME[ext] || "audio/wav";

  // 1) Provedores online rápidos (Groq Whisper / OpenAI Whisper), se configurados
  // 0) Nuvem da Central (clientes não têm chave própria): Whisper no servidor da marca.
  const nv = (() => { try { return cloudProvider() || ownerCloudProvider(); } catch { return null; } })();
  const whisperTargets = [
    ...(nv?.base && nv?.key ? [{ p: nv, url: nv.base.replace(/\/+$/, "") + "/audio/transcriptions", model: "whisper-large-v3-turbo" }] : []),
    { p: CFG.providers.find(x => x.id === "groq"), url: "https://api.groq.com/openai/v1/audio/transcriptions", model: "whisper-large-v3-turbo" },
    { p: CFG.providers.find(x => x.id === "openai"), url: "https://api.openai.com/v1/audio/transcriptions", model: "whisper-1" },
  ];
  const falhas = [];
  for (const w of whisperTargets) {
    if (!w.p?.enabled || !w.p?.key) continue;
    try {
      const fd = new FormData();
      fd.append("file", new Blob([buf], { type: mime }), path.basename(filename || `audio${ext}`));
      fd.append("model", w.model);
      fd.append("language", "pt");
      const r = await fetchT(w.url, { method: "POST", headers: { authorization: "Bearer " + w.p.key }, body: fd }, 60000);
      const j = await r.json().catch(() => ({}));
      if (r.ok && j?.text && String(j.text).trim()) return { text: String(j.text).trim(), method: w.p.id };
      falhas.push(`${w.p.id || "nuvem"}: ${r.ok ? "áudio sem fala reconhecida" : (j?.error?.message || j?.error || "HTTP " + r.status)}`);
    } catch (e) { falhas.push(`${w.p.id || "nuvem"}: ${e?.name === "AbortError" || /abort|timeout/i.test(String(e?.message)) ? "demorou demais" : e?.message || e}`); }
  }
  if (falhas.length) console.error("[voz] transcrição falhou — " + falhas.join(" | "));

  // 2) Gemini multimodal (se configurado)
  const gem = CFG.providers.find(x => x.id === "gemini");
  if (gem?.enabled && gem?.key) {
    try {
      const model = gem.model || "gemini-flash-lite-latest";
      const r = await fetchT(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(gem.key)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: "Transcreva fielmente todo o áudio em português do Brasil. Retorne apenas a transcrição." },
                { inline_data: { mime_type: mime, data: buf.toString("base64") } }
              ]
            }]
          })
        },
        25000
      );
      if (r.ok) {
        const j = await r.json().catch(() => ({}));
        const tx = j?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join(" ").trim();
        if (tx) return { text: tx, method: "gemini" };
      }
      falhas.push("gemini: HTTP " + r.status);
    } catch (e) { falhas.push("gemini: " + (e?.message || e)); }
  }

  // 3) Fallback 100% offline no Windows (System.Speech.Recognition)
  if (process.platform === "win32") {
    const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const tmpIn = path.join(os.tmpdir(), `cda_aud_${stamp}${ext}`);
    const tmpWav = ext === ".wav" ? tmpIn : path.join(os.tmpdir(), `cda_aud_${stamp}.wav`);
    try {
      fs.writeFileSync(tmpIn, buf);
      let wavReady = ext === ".wav";
      if (!wavReady) {
        const ff = spawnSync("ffmpeg", ["-y", "-i", tmpIn, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", tmpWav], { timeout: 20000, windowsHide: true });
        wavReady = ff.status === 0 && fs.existsSync(tmpWav);
      }
      if (wavReady) {
        const psLines = [
          "Add-Type -AssemblyName System.Speech",
          "$recs = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()",
          '$recInfo = $recs | Where-Object { $_.Culture.Name -eq "pt-BR" } | Select-Object -First 1',
          'if (-not $recInfo) { $recInfo = $recs | Where-Object { $_.Culture.Name -like "pt*" } | Select-Object -First 1 }',
          "if (-not $recInfo) { $recInfo = $recs | Select-Object -First 1 }",
          "if ($recInfo) {",
          "  $sre = New-Object System.Speech.Recognition.SpeechRecognitionEngine($recInfo)",
          "  $sre.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))",
          `  $sre.SetInputToWaveFile('${tmpWav.replace(/'/g, "''")}')`,
          "  $parts = New-Object System.Collections.Generic.List[string]",
          "  while ($true) {",
          "    $res = $sre.Recognize()",
          "    if ($null -eq $res) { break }",
          "    if ($res.Text) { $parts.Add($res.Text) }",
          "  }",
          "  $sre.Dispose()",
          "  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
          '  Write-Output ($parts -join " ")',
          "}",
        ].join("\n");
        const ps = spawnSync("powershell", ["-NoProfile", "-Command", psLines], { encoding: "utf8", timeout: 25000, windowsHide: true });
        const tx = String(ps.stdout || "").trim();
        if (tx) return { text: tx, method: "windows-speech-offline" };
      }
    } catch {} finally {
      try { fs.rmSync(tmpIn, { force: true }); } catch {}
      if (tmpWav !== tmpIn) { try { fs.rmSync(tmpWav, { force: true }); } catch {} }
    }
  }

  return {
    text: `(Áudio "${path.basename(filename || "audio")}" salvo: ${(buf.length / 1024).toFixed(1)} KB. Transcrição automática indisponível offline sem reconhecedor pt-BR/ffmpeg ou chave Whisper/Gemini.)`,
    method: "metadata-only",
    motivo: falhas.length ? falhas.join(" | ") : "nenhum serviço de transcrição configurado (ligue a Central ao servidor ou cadastre uma chave Groq/OpenAI/Gemini)",
  };
}

/* ---------------- OpenClaw bridge ---------------- */
const OC = { state: "off", detail: "", ws: null, hello: null, pending: new Map(), listeners: new Set(), retry: null, requestId: null, url: "", token: "" };
function ocPublic() { return { state: OC.state, detail: OC.detail, requestId: OC.requestId, url: OC.url, embedded: !motor.useExisting }; }
// Versão de cliente: o motor usa só a IA da nuvem (orquestrada no servidor do dono), com o nome da marca.
// ---------------- IAs por função (motor próprio) ----------------
// No PC onde há chaves cadastradas (o do dono), cada função usa as IAs em que é melhor; o que não tiver chave é pulado.
// Nos clientes (sem chaves), tudo vai pelo cérebro da nuvem — a troca de IA acontece lá, invisível para o cliente.
// O dono pode mudar a ordem em dados/motor-central/ias.json: { "conversa": ["padrao", "deepseek", "openrouter:modelo/exato"], ... }
const IAS_PADRAO = {
  // "padrao"/"avancado"/"rapido" = cérebro da nuvem (Google pelo Google Cloud); "gemini" = chave do Google direto (AI Studio), reserva
  conversa: ["padrao", "gemini", "deepseek", "anthropic", "openai", "openrouter", "xai", "aimlapi", "avancado", "rapido"],
  codigo: ["anthropic", "deepseek", "avancado", "gemini", "openai", "openrouter", "padrao", "rapido"],
  revisor: ["openai", "xai", "anthropic", "avancado", "gemini", "deepseek", "openrouter", "padrao"],
  rapido: ["ollama", "groq", "cerebras", "rapido", "gemini", "sambanova", "deepseek", "openrouter", "padrao"],
};
function iasParaFuncao(funcao) {
  let ordem = IAS_PADRAO[funcao] || IAS_PADRAO.conversa;
  try { const j = JSON.parse(fs.readFileSync(path.join(DATA, "dados", "motor-central", "ias.json"), "utf8")); if (Array.isArray(j?.[funcao]) && j[funcao].length) ordem = j[funcao]; } catch {}
  const provs = (CFG.providers || []).filter((p) => p.enabled && !p.searchOnly && p.id !== "perplexity" && (p.key || p.local));
  const comChave = provs.filter((p) => p.key);
  const NUVEM_PADRAO = { conversa: ["padrao", "avancado", "rapido"], codigo: ["avancado", "padrao", "rapido"], revisor: ["avancado", "padrao", "rapido"], rapido: ["rapido", "padrao", "avancado"] };
  const local = provs.find((p) => p.id === "ollama");
  const localEnt = local ? { id: "ollama", base: local.base, key: "", model: local.model, headers: {} } : null;
  // cliente sem chaves: cérebro da nuvem em todos os níveis e, por último, a IA do próprio PC (se houver)
  if (!comChave.length) return [...(NUVEM_PADRAO[funcao] || NUVEM_PADRAO.conversa), ...(localEnt ? [localEnt] : [])];
  const temNuvem = !!(cloudProvider() || ownerCloudProvider("padrao"));
  const out = [];
  for (const item of ordem) {
    const [id, ...resto] = String(item).split(":"); const modelo = resto.join(":");
    if (["padrao", "avancado", "rapido"].includes(id)) { if (temNuvem) out.push(id); continue; }
    const p = provs.find((x) => x.id === id); if (!p) continue;
    if (p.id === "ollama" && funcao !== "rapido") continue; // modelo local: nas outras funções entra só como último recurso (abaixo)
    const headers = {};
    if (p.id === "openrouter") { headers["HTTP-Referer"] = "http://127.0.0.1"; headers["X-Title"] = brand.appName(); }
    if (p.id === "anthropic") { headers["x-api-key"] = p.key; headers["anthropic-version"] = "2023-06-01"; }
    out.push({ id: p.id, base: p.base, key: p.key || "", model: modelo || p.model, headers });
  }
  // garantia: todos os níveis da nuvem entram na lista, e a IA do PC por último
  if (temNuvem) for (const t of NUVEM_PADRAO[funcao] || NUVEM_PADRAO.conversa) if (!out.includes(t)) out.push(t);
  if (localEnt && !out.some((x) => x?.id === "ollama")) out.push(localEnt);
  return out.length ? out : null;
}
// Pesquisa rápida com fontes (chave de pesquisa do dono). Sem chave, o agente usa o navegador.
const provPesquisa = () => (CFG.providers || []).find((p) => p.id === "perplexity" && p.enabled && p.key) || (CFG.providers || []).find((p) => p.id === "tavily" && p.enabled && p.key) || null;
async function pesquisaRapida(pergunta, { profundo = false } = {}) {
  const p = provPesquisa(); if (!p) throw new Error("sem pesquisa configurada");
  if (p.id === "tavily") {
    const r = await fetchT("https://api.tavily.com/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ api_key: p.key, query: pergunta, search_depth: profundo ? "advanced" : "basic", include_answer: true, max_results: profundo ? 8 : 5 }) }, 60000);
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error("pesquisa " + r.status);
    return `${j.answer || ""}\n\nFontes:\n${(j.results || []).map((x) => `- ${x.title}: ${x.url}\n  ${String(x.content || "").slice(0, 300)}`).join("\n")}`.trim();
  }
  const r = await fetchT(p.base.replace(/\/+$/, "") + "/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + p.key }, body: JSON.stringify({ model: profundo ? "sonar-pro" : "sonar", messages: [{ role: "system", content: "Responda em português do Brasil, objetivo, com números e datas exatos. Diga quando a informação não for encontrada." }, { role: "user", content: pergunta }], temperature: 0.1 }) }, profundo ? 120000 : 60000);
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error("pesquisa " + r.status);
  const txt = j?.choices?.[0]?.message?.content || "";
  const fontes = (j.search_results || []).map((x) => `- ${x.title || ""} ${x.url}${x.date ? " (" + x.date + ")" : ""}`).concat((j.citations || []).filter((u) => !(j.search_results || []).some((x) => x.url === u)).map((u) => "- " + u));
  return `${txt}${fontes.length ? "\n\nFontes:\n" + fontes.slice(0, 10).join("\n") : ""}`;
}
function cloudProvider() {
  try { const c = brand.cloud(); return c ? { id: "nuvem", name: brand.appName(), base: c.base, model: "avancado", key: c.bearer, enabled: true, vision: true } : null; } catch { return null; }
}
function ownerCloudProvider(tier = "avancado") {
  try {
    const srv = brand.licenseServer?.();
    const bearer = brand.supportBearer?.();
    if (!srv || !bearer) return null;
    return { id: "nuvem", name: `${brand.appName()} (Servidor Nuvem)`, base: srv.replace(/\/+$/, "") + "/v1", model: tier, key: bearer, enabled: true, vision: true };
  } catch { return null; }
}
const motor = createMotor({ dir: DATA, nuvem: NUVEM, chrome: process.env.CDA_CHROME || "", reserva: () => true, getProviders: () => {
  const c = cloudProvider();
  const cfgOllama = CFG.providers.find(p => p.id === "ollama" && p.enabled);
  const ollama = cfgOllama
    ? (cfgOllama.model ? cfgOllama : (CACHED_OLLAMA || cfgOllama))
    : CACHED_OLLAMA;
  if (c && ollama) return [c, ollama];
  if (c) return [c];
  if (brand.isOwner()) {
    const ocp = ownerCloudProvider("avancado");
    const locals = CFG.providers.filter(p => !p.searchOnly);
    return ocp ? [...locals, ocp] : locals;
  }
  return ollama ? [ollama] : [];
}, onChange: () => ocBroadcast({ type: "motor", ...motor.status() }) });
process.env.CDA_APP_NAME = brand.appName();
const skillBank = criarSkillBank({
  dir: DATA,
  getGeminiKey: () => (CFG.providers.find(x => x.id === "gemini")?.key || process.env.GEMINI_API_KEY || ""),
});
const bancoVetorial = criarBancoVetorialEmpresa({
  dir: path.join(DATA, "dados"),
  filesDir: FILES_DIR,
  getGeminiKey: () => (CFG.providers.find(x => x.id === "gemini")?.key || process.env.GEMINI_API_KEY || ""),
});
const rpcDetector = criarDetectorAntiLoop();
const hitlManager = criarGerenciadorHITL();
const orquestrador = criarOrquestradorParalelo({
  dataDir: path.join(DATA, "dados"),
  baseDir: DATA,
  hitlManager
});
const OC_HOOKS = new Set();
// Aviso na tela do computador (borda verde + faixa no topo) enquanto o agente usa as ferramentas
// (controle da tela, comandos, arquivos, navegador). Some sozinho quando a tarefa termina.
const DESK = { on: false, active: new Map(), timer: null, hb: new Map(), hbRuns: new Set() };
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
    // A checagem automática do motor (heartbeat) não é tarefa do usuário: não acende o aviso.
    const ativo = list.some(x => x && (x.hasActiveRun === true || x.status === "running") && !(DESK.hb.has(x.key) && Date.now() - DESK.hb.get(x.key) < 600000));
    // Confirma em duas consultas seguidas (3 s): dá tempo de saber se é só a checagem automática.
    DESK.seen = ativo ? (DESK.seen || 0) + 1 : 0;
    if (ativo && DESK.seen >= 2) { DESK.active.set("poll", Date.now()); deskOverlay(true); try { mascote.ocupado(true); } catch {} }
    else if (!ativo && DESK.active.has("poll")) { DESK.active.delete("poll"); deskCheck(); }
  } catch {}
}, 3000);
const EV_SEEN = new Set();
function diagLog(m) { console.log("  " + m); try { fs.appendFileSync(path.join(DATA, "eventos-motor.log"), new Date().toISOString() + " [central] " + m + "\n"); } catch {} }
OC_HOOKS.add((ev, p) => {
  // Diagnóstico leve: registra cada tipo de evento do motor uma única vez (ajuda no suporte).
  try { const sig = ev + "|" + Object.keys(p || {}).sort().join(",") + "|" + (p?.stream || p?.kind || p?.type || p?.state || ""); if (EV_SEEN.size < 200 && !EV_SEEN.has(sig)) { EV_SEEN.add(sig); fs.appendFileSync(path.join(DATA, "eventos-motor.log"), new Date().toISOString() + " " + sig + " " + JSON.stringify(p || {}).slice(0, 300).replace(/"(token|key|secret)[^"]*":"[^"]*"/gi, '"$1":"***"') + "\n"); } } catch {}
  const key = p?.sessionKey || p?.request?.sessionKey || p?.runId || "agente";
  // Rodada da checagem automática (heartbeat): ignorada pelo aviso de "usando o computador".
  if (p?.isHeartbeat === true) { if (p.sessionKey) DESK.hb.set(p.sessionKey, Date.now()); if (p.runId) DESK.hbRuns.add(p.runId); }
  if (p?.runId && DESK.hbRuns.has(p.runId)) {
    if (ev === "chat" && ["final", "aborted", "error"].includes(p?.state)) { DESK.hbRuns.delete(p.runId); if (p.sessionKey) DESK.hb.delete(p.sessionKey); }
    return;
  }
  try { mascote.evento(ev, p); } catch {}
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
// Agente que anuncia e para ("Estou abrindo… um momento!") sem executar nada: a Central manda continuar sozinha
// e, se a conversa veio do WhatsApp/Telegram, entrega o resultado lá (a resposta de chat.send não vai para o canal).
const PROMESSA = { tools: new Map(), cont: new Map(), tent: new Map() };
const PROMESSA_RE = /(estou (abrindo|acessando|entrando|fazendo|criando|verificando|buscando|procurando|preparando|gerando|enviando|lendo|analisando|pesquisando)|vou (abrir|acessar|entrar|fazer|criar|verificar|buscar|procurar|preparar|gerar|enviar|ler|analisar|checar|pesquisar|conferir)|um momento|s[oó] um instante|aguarde|j[aá] (te )?(volto|retorno|envio|mando)|em instantes|agora mesmo)/i;
const PROMESSA_MSG = "[Aviso da Central] Sua última resposta anunciou uma ação, mas a rodada terminou sem executar nenhuma ferramenta. Faça AGORA o que foi pedido, de verdade, usando as ferramentas. Não anuncie de novo: execute e responda só com o resultado real. Se faltar uma informação indispensável, pergunte de forma objetiva.";
const textoMsg = (m) => { const c = m?.content; if (typeof c === "string") return c; return Array.isArray(c) ? c.filter(b => b?.type === "text").map(b => b.text || "").join("\n") : ""; };
// Mascote na área de trabalho: mostra o que o agente está fazendo e recebe tarefas rápidas.
const mascote = criarMascote({
  DIR, DATA, porta: PORT, nomeApp: () => brand.appName(), ocReq, textoMsg,
  temJanela: () => OC.listeners.size > 0,
  avisarApp: (ev) => ocBroadcast(ev),
  abrirApp: () => openAppWindow(`http://127.0.0.1:${PORT}`),
});
// WhatsApp da EMPRESA como conector (2º número, só leitura + envio confirmado pelo dono). Ver whatsapp-empresa.mjs.
// Mensagem nova no WhatsApp da empresa: aparece na hora na Caixa de entrada (agrupa rajadas em 1,5 s).
const WAE_NOVOS = new Set(); let waeTimer = null;
const waEmpresa = criarWhatsAppEmpresa({ DATA, MOTOR_DIR: path.join(DATA, "motor"), log: (s) => console.log(s), aoNovo: (chat) => {
  WAE_NOVOS.add(chat); if (waeTimer) return;
  waeTimer = setTimeout(() => { waeTimer = null; for (const c of WAE_NOVOS) { try { const conv = waEmpresa.resumoDe(c); if (conv) ocBroadcast({ type: "inbox", conv }); } catch {} } WAE_NOVOS.clear(); }, 1500);
} });
let waEmpresaMcp = null; // "ligado" | "desligado" (o que já foi registrado no motor)
async function waEmpresaSincronizarMcp() {
  try {
    const st = waEmpresa.status();
    const quer = st.ligado && st.estado !== "desligado" ? "ligado" : "desligado";
    if (waEmpresaMcp === null && quer === "desligado") { waEmpresaMcp = quer; return; } // nunca ligado: nada a desfazer
    if (waEmpresaMcp === quer) return;
    if (quer === "ligado") {
      const r = mcpGravar("whatsapp_empresa", { command: process.execPath, args: [path.join(DIR, "central-whatsapp.mjs"), "--porta", String(PORT)], transport: "stdio", requestTimeoutMs: 120000 });
      // Grava uma vez só: cada gravação faz o motor recarregar a configuração (e mexe nos canais).
      if (r.ok || /Saved MCP server/i.test(String(r.out || ""))) waEmpresaMcp = quer;
      else { waEmpresaMcp = quer; console.log("WhatsApp da empresa: não consegui registrar as ferramentas do agente: " + String(r.out || "").slice(-200)); }
    } else {
      const r = mcpGravar("whatsapp_empresa", null);
      waEmpresaMcp = quer; void r;
    }
  } catch {}
}
// Voz das respostas em áudio no WhatsApp. O motor lê "voice" (não "speakerVoice": com a chave errada ele usava a voz
// padrão em INGLÊS lendo português, por isso soava robótica). Por padrão segue a voz do mascote escolhido.
const VOZES_ZAP = [
  { id: "pt-BR-FranciscaNeural", nome: "Francisca", desc: "Feminina, clara" },
  { id: "pt-BR-ThalitaMultilingualNeural", nome: "Thalita", desc: "Feminina, a mais natural" },
  { id: "pt-BR-AntonioNeural", nome: "Antonio", desc: "Masculina" }
];
const VOZ_F = path.join(DATA, "dados", "voz.json");
const escolhaVoz = () => { try { const e = JSON.parse(fs.readFileSync(VOZ_F, "utf8")).escolha; if (e === "mascote" || VOZES_ZAP.some((x) => x.id === e)) return e; } catch {} return "mascote"; };
const vozPor = (id) => id === "mascote" ? mascote.vozAtual() : VOZES_ZAP.some((x) => x.id === id) ? { voz: id, pitch: "+0Hz", rate: "+0%" } : null;
function aplicarVozZap() {
  const per = vozPor(escolhaVoz()) || mascote.vozAtual();
  const cf = path.join(DATA, "motor", "casa", ".central", "central.json");
  let c; try { c = JSON.parse(fs.readFileSync(cf, "utf8")); } catch { return false; }
  c.tts ||= {}; c.tts.providers ||= {};
  const antes = JSON.stringify(c.tts);
  if (!c.tts.auto) c.tts.auto = "inbound";
  c.tts.provider = "microsoft";
  const ms = { ...(c.tts.providers.microsoft || {}) }; delete ms.speakerVoice;
  Object.assign(ms, { enabled: true, voice: per.voz, lang: "pt-BR", pitch: per.pitch, rate: per.rate, outputFormat: "audio-24khz-48kbitrate-mono-mp3" });
  c.tts.providers.microsoft = ms;
  if (JSON.stringify(c.tts) === antes) return true;
  try { fs.writeFileSync(cf, JSON.stringify(c, null, 2)); return true; } catch { return false; }
}
setTimeout(aplicarVozZap, 90000); setInterval(aplicarVozZap, 10 * 60000);
// WhatsApp do dono pelo canal PRÓPRIO da Central (sem o componente do motor). Ver ponte-whatsapp.mjs.
// Motor PRÓPRIO da Central (v1). Desligado por padrão; liga em Canais → Seu WhatsApp → "Usar o novo agente".
let motorCentral = null;
// O agente novo é o padrão (quem nunca mexeu nas chaves passa a usá-lo); o antigo fica instalado de reserva.
// O agente da Central é o único no PC (o antigo foi retirado). Na versão da nuvem ainda é o antigo.
CFG.motorNovo = true; CFG.motorNovoJanela = true; // único agente, no PC e na nuvem
const motorNovo = () => {
  if (!CFG.motorNovo) return null;
  if (!motorCentral) { try { motorCentral = criarMotorCentral({ DATA, MOTOR_DIR: path.join(DATA, "motor"), modulos: [professor, painelCelular], dinamicas: { lista: () => nativos.ferramentas(), usar: (nome, a, ctx) => nativos.chamar(nativos.idDaFerramenta(nome), a, ctx) }, obterIAs: (f) => iasParaFuncao(f), cotaPlano: () => (brand.isOwner() || CFG.license?.quota?.semLimite ? null : CFG.license?.quota || null), pesquisar: (q, o) => pesquisaRapida(q, o), pesquisaDisponivel: () => !!provPesquisa(), canaisMissao: () => ({ avisar: (t, x, extra) => celular.publicar(t, x, "aviso", extra || {}), aprovar: (d) => celular.pedirAutorizacao(d, 30), enviarArquivo: (f, l) => celular.enviarArquivoDono(f, l) }), obterIA: () => cloudProvider() || (brand.isOwner() ? ownerCloudProvider("avancado") : null), navegadorVisivel: () => { if (NUVEM) return false; try { return motor.status().browserVisible !== false; } catch { return true; } }, remotos, extensao: { pedir: pedirExtensao, conectada: extensaoConectada }, log: (s) => console.log(s) }); } catch (e) { console.log("motor próprio: " + e.message); return null; } }
  return motorCentral;
};
// Conectores (MCP): grava direto no arquivo de configuração que os dois agentes leem.
function mcpGravar(nome, def) {
  const cf = path.join(DATA, "motor", "casa", ".central", "central.json");
  let c = {}; try { c = JSON.parse(fs.readFileSync(cf, "utf8")); } catch {}
  c.mcp ||= {}; c.mcp.servers ||= {};
  if (def) c.mcp.servers[nome] = def; else delete c.mcp.servers[nome];
  fs.mkdirSync(path.dirname(cf), { recursive: true });
  const tmp = cf + ".tmp-" + process.pid; fs.writeFileSync(tmp, JSON.stringify(c, null, 2)); fs.renameSync(tmp, cf);
  return { ok: true, out: "Saved MCP server" };
}
const agenteAnteriorAtivo = () => { try { const s = motor.status(); return s.installed && s.running; } catch { return false; } };
// Liga o agente anterior quando alguma chave volta para ele; desliga quando tudo está no novo.
function reservaAplicar() {
  const emEspera = !NUVEM && !!CFG.motorNovoJanela && !!CFG.motorNovo;
  setTimeout(() => { motor.action(emEspera ? "stop" : "start").catch(() => {}); if (!emEspera) setTimeout(ocConnect, 1500); }, 300);
}
// Conversa do aplicativo do celular com o agente (estilo assistente pessoal, com o mascote).
const celular = criarCelular({ DATA, motor: () => motorNovoForcado(), mascote, log: (s) => console.log("  " + s), criarRotina: () => {
  if (CFG.routines.some((r) => r.id === "resumo-manha")) return;
  CFG.routines.push({ id: "resumo-manha", on: true, name: "Resumo da manhã", time: "07:00", days: [1, 2, 3, 4, 5, 6], celular: true,
    text: "Prepare o meu resumo da manhã, curto e em tópicos: compromissos de hoje na agenda; e-mails importantes não lidos; clientes do WhatsApp da empresa esperando resposta; o que ficou pendente ontem. Só consulta: não envie nem altere nada." });
  saveConfig(); try { ocBroadcast({ type: "routines", list: routinePublic() }); } catch {}
} });
const motorNovoForcado = () => { const prev = CFG.motorNovo; CFG.motorNovo = true; const m = motorNovo(); CFG.motorNovo = prev; return m; };

// Professor de idiomas (módulo da Central; roda onde a Central roda — PC ou máquina virtual).
const professor = criarProfessor({ DATA,
  chamarIA: (m, f) => { const mc = motorNovoForcado(); if (!mc?.iaTexto) throw new Error("agente desligado"); return mc.iaTexto(m, f === "conversa" ? "conversa" : "rapido"); },
  falar: async (texto, voz, arquivo) => { const { EdgeTTS } = await carregarComponente(DATA, "node-edge-tts"); const t = new EdgeTTS({ voice: voz, lang: voz.slice(0, 5), outputFormat: "audio-24khz-48kbitrate-mono-mp3", timeout: 30000 }); await t.ttsPromise(texto, arquivo); },
  publicar: (titulo, texto) => { try { celular.publicar(titulo, texto, "resumo"); } catch {} },
  log: (s) => console.log("  " + s) });

// Telas do app: Ideias (o agente sugere), Metas (acompanhadas) e Biblioteca.
const painelCelular = criarPainelCelular({ DATA, motor: () => motorNovoForcado(), conversaRecente: () => celular.recentes(), log: (s) => console.log("  " + s) });
// Bateria de testes da noite (03:30): tarefas reais com o agente, placar no celular de manhã. Ligada no PC do dono.
const bateria = criarBateria({ DATA, MOTOR_DIR: path.join(DATA, "motor"), motor: () => motorNovoForcado(), log: (s) => console.log("  " + s),
  publicar: (t, txt) => { try { celular.publicar(t, txt, "aviso"); } catch {} },
  ativa: () => CFG.bateriaNoturna === true || (CFG.bateriaNoturna !== false && brand.isOwner()) });
// Parceiro: a cada hora (das 7h às 21h) vê se o dono pede a mesma coisa todo dia no mesmo horário e oferece virar rotina.
setInterval(() => {
  try {
    const h = new Date().getHours(); if (h < 7 || h > 21) return;
    const m = motorNovoForcado(); const s = m?.aprendizado?.sugestaoDeRotina?.(); if (!s) return;
    const pedido = s.pedido.length > 120 ? s.pedido.slice(0, 117) + "…" : s.pedido;
    celular.publicar("Ideia para você", `Percebi que você me pede “${pedido}” quase todo dia, por volta das ${s.hora}. Quer que eu faça isso sozinho todo dia nesse horário e te mande o resultado?`, "aviso",
      { sugestao: `Sim, crie uma rotina todo dia às ${s.hora}: ${pedido}` });
  } catch {}
}, 60 * 60 * 1000).unref?.();
// Janela da Central usando o novo agente: traduz para os eventos que a tela já entende (chat/agent/autorização).
const JAN = { aprovacoes: new Map() };
const evJan = (event, payload) => {
  try { ocBroadcast({ type: "event", event, payload }); } catch {}
  if (!/approval/.test(event)) for (const fn of OC_HOOKS) { try { fn(event, payload); } catch {} }
};
const novoAtivo = () => CFG.motorNovoJanela ? motorNovoForcado() : null;
const NOME_TELA = { comando: "exec", codigo: "code_exec", ler_arquivo: "read", escrever_arquivo: "write", listar_pasta: "list_files", abrir: "browser_open", navegador: "browser" };
const ACAO_NAV = { abrir: "open", nova_aba: "open", ler: "snapshot", clicar: "click", digitar: "type", escolher: "fill", rolar: "scroll", abas: "tabs", fechar_aba: "close", print: "screenshot", pdf: "pdf" };
const ARGS_TELA = (nome, a) => nome === "comando" ? { command: a.comando } : nome === "codigo" ? { command: a.codigo } : nome === "ler_arquivo" || nome === "listar_pasta" ? { path: a.caminho } : nome === "escrever_arquivo" ? { path: a.caminho, content: a.conteudo } : nome === "abrir" ? { url: a.alvo } : nome === "navegador" ? { action: ACAO_NAV[a.acao] || a.acao, ...(a.url ? { url: a.url } : {}), ...(a.texto ? { text: a.texto } : {}) } : a;
async function janelaMotorNovo(method, params) {
  const m = motorNovoForcado(); if (!m) return undefined;
  const sk = String(params.sessionKey || "");
  if (method === "chat.send") {
    if (!sk.startsWith("agent:main:dashboard:")) return undefined; // só as tarefas da janela
    const runId = "mc-" + crypto.randomUUID();
    const texto = typeof params.message === "string" ? params.message : JSON.stringify(params.message || "");
    rodarJanela(m, sk, texto, runId).catch(() => {});
    return { ok: true, payload: { runId } };
  }
  return janelaOutros(m, method, params, sk);
}
async function rodarJanela(m, sk, texto, runId) {
      try {
        const resp = await m.conversar({
          sessao: sk, texto,
          aprovar: (desc) => new Promise((resolve) => { const id = "mc-ap-" + crypto.randomUUID(); JAN.aprovacoes.set(id, Object.assign(resolve, { sk, runId })); evJan("plugin.approval.requested", { id, sessionKey: sk, runId, request: { title: "Posso continuar?", description: desc, sessionKey: sk, allowedDecisions: ["allow-once", "deny"] } }); setTimeout(() => { if (JAN.aprovacoes.has(id)) { JAN.aprovacoes.delete(id); resolve(false); } }, 10 * 60000); }),
          aoProgresso: (t) => { const passos = String(t).replace(/^📋\s*/, "").split("\n").map((x) => ({ text: x.replace(/^(✅|▫️)\s*/, ""), status: x.startsWith("✅") ? "done" : "wait" })); evJan("agent", { sessionKey: sk, runId, stream: "plan", data: { steps: passos } }); },
          aoTexto: (_, tudo) => evJan("chat", { sessionKey: sk, runId, state: "delta", message: { role: "assistant", content: [{ type: "text", text: tudo }] } }),
          aoFerramenta: (e) => e.nome === "plano" ? null : evJan("agent", { sessionKey: sk, runId, stream: "tool", data: e.fase === "inicio" ? { phase: "start", toolCallId: e.id, name: NOME_TELA[e.nome] || e.nome, args: ARGS_TELA(e.nome, e.args || {}) } : { phase: "result", toolCallId: e.id, name: NOME_TELA[e.nome] || e.nome, result: e.saida, isError: e.erro } }),
        });
        evJan("chat", { sessionKey: sk, runId, state: "final", message: { role: "assistant", content: [{ type: "text", text: resp }] } });
        return resp;
      } catch (e) { evJan("chat", { sessionKey: sk, runId, state: /parado/.test(e.message) ? "aborted" : "error", errorMessage: e.message }); throw e; }
}
function janelaOutros(m, method, params, sk) {
  if (method === "chat.abort" && m.ocupado(sk)) { m.parar(sk); return { ok: true, payload: {} }; }
  if (method === "chat.history" && m.temSessao(sk)) return { ok: true, payload: { messages: m.historicoPublico(sk, Number(params.limit) || 60) } };
  if ((method === "plugin.approval.resolve" || method === "exec.approval.resolve") && JAN.aprovacoes.has(params.id)) {
    const r = JAN.aprovacoes.get(params.id); JAN.aprovacoes.delete(params.id); r(params.decision !== "deny");
    evJan("plugin.approval.resolved", { id: params.id, decision: params.decision, sessionKey: r.sk || sk, runId: r.runId });
    return { ok: true, payload: {} };
  }
  return undefined;
}
// Checagem automática (proatividade) do novo agente: a cada 30 min, das 7h às 22h, se o HEARTBEAT.md tiver instruções.
setInterval(async () => {
  const m = novoAtivo(); if (!m) return;
  const h = new Date().getHours(); if (h < 7 || h >= 22) return;
  const f = path.join(DATA, "motor", "casa", ".central", "workspace", "HEARTBEAT.md");
  let t = ""; try { t = fs.readFileSync(f, "utf8"); } catch { return; }
  if (!t.split("\n").some((l) => l.trim() && !/^\s*(#|<!--|-->|>)/.test(l))) return; // só títulos/comentários: nada a fazer
  if (m.ocupado("agent:main:heartbeat")) return;
  try {
    const resp = await m.conversar({ sessao: "agent:main:heartbeat", texto: "[Checagem automática da Central] Leia o HEARTBEAT.md da área de trabalho e faça o que estiver pendente. Se não houver nada a fazer ou avisar agora, responda exatamente NO_REPLY.", aprovar: async () => false });
    if (resp && !/NO_REPLY/i.test(resp)) {
      try { celular.publicar("Aviso do agente", resp, "aviso"); } catch {}
      if (ponteWa.conectado()) await ponteWa.enviar({ message: resp });
      else if (tgDono.status().ligado && tgDono.status().pareado) await tgDono.avisarDono(resp);
    }
  } catch (e) { console.log("checagem automática: " + (e.message || e)); }
}, 30 * 60000).unref?.();
const ponteWa = criarPonteWhatsApp({ DATA, MOTOR_DIR: path.join(DATA, "motor"), motorNovo, ocReq, ocOn: (fn) => { OC_HOOKS.add(fn); return () => OC_HOOKS.delete(fn); }, textoMsg, vozAtual: () => vozPor(escolhaVoz()), transcreverAudio: (f) => transcreverNaNuvem(cloudProvider() || (brand.isOwner() ? ownerCloudProvider("avancado") : null), f), log: (s) => console.log(s) });
// Telegram próprio do dono (mesmo bot já cadastrado). Liga em Canais → Telegram → "Atender pelo novo agente".
const tgDono = criarTelegramDono({ DATA, MOTOR_DIR: path.join(DATA, "motor"), motor: motorNovoForcado, clientes: () => CFG.telegramClientes ? (m) => channels.business._incoming("telegram", m.chat, m.nome, m.texto, m.mid).catch((e) => console.log("Telegram clientes: " + e.message)) : null, vozAtual: () => vozPor(escolhaVoz()), transcreverAudio: (f) => transcreverNaNuvem(cloudProvider() || (brand.isOwner() ? ownerCloudProvider("avancado") : null), f), log: (s) => console.log(s) });
// Envio para WhatsApp/Telegram: se o destino é o próprio dono e o canal próprio está ligado, vai por ele.
async function enviarCanal(params, timeout = 90000) {
  if (String(params.channel || "").toLowerCase() === "telegram" && tgDono.status().ligado && (tgDono.ehDono(params.to) || OC.state !== "connected")) return await tgDono.avisarDono(params.message || "", params.mediaUrl);
  if (String(params.channel || "").toLowerCase() === "whatsapp" && ponteWa.conectado() && ponteWa.ehDono(params.to)) return await ponteWa.enviar(params);
  return await ocReq("send", params, timeout);
}

OC_HOOKS.add((ev, p) => {
  try {
    if (!p?.runId || p?.isHeartbeat === true || DESK.hbRuns.has(p.runId) || String(p.runId).startsWith("mc-")) return;
    if (ev !== "chat") {
      let s = ""; try { s = JSON.stringify(p).slice(0, 3000); } catch {}
      if (/tool/i.test(ev) || /"(stream|kind|type)":"tool|"toolCall|"tool_call/i.test(s)) PROMESSA.tools.set(p.runId, Date.now());
      return;
    }
    if (!["final", "aborted", "error"].includes(p.state)) return;
    const runId = p.runId, key = String(p.sessionKey || ""), fez = PROMESSA.tools.has(runId);
    PROMESSA.tools.delete(runId);
    for (const [k, t] of PROMESSA.tools) if (Date.now() - t > 3600000) PROMESSA.tools.delete(k);
    const texto = p.state === "final" ? textoMsg(p.message).trim() : "";
    const c = PROMESSA.cont.get(runId);
    if (c) {
      PROMESSA.cont.delete(runId);
      if (c.channel && c.to && texto && !/^NO_REPLY\b/i.test(texto))
        enviarCanal({ to: c.to, channel: c.channel, message: texto, idempotencyKey: "cont-env-" + crypto.randomUUID() }, 90000).catch(e => diagLog("continuação: não consegui entregar no " + c.channel + ": " + (e.message || e)));
    }
    if (p.state !== "final" || fez || !texto || texto.length > 700 || texto.includes("?") || !PROMESSA_RE.test(texto)) return;
    if (/^(regras-|sup-)/.test(runId) || !key.startsWith("agent:") || key.includes("suporte")) return;
    const tent = (PROMESSA.tent.get(key) || []).filter(t => Date.now() - t < 600000);
    if (tent.length >= 2) { diagLog("continuação automática: limite atingido em " + key); return; }
    tent.push(Date.now()); PROMESSA.tent.set(key, tent);
    (async () => {
      let channel = c?.channel || "", to = c?.to || "";
      if (!channel) {
        try { const r = await ocReq("sessions.list", { limit: 200 }, 15000); const x = (Array.isArray(r) ? r : (r?.sessions || [])).find(y => y?.key === key); const dc = x?.deliveryContext || {}; channel = dc.channel || x?.lastChannel || ""; to = dc.to || x?.lastTo || ""; } catch {}
      }
      if (!["whatsapp", "telegram"].includes(channel)) channel = to = "";
      const id = "cont-" + crypto.randomUUID();
      PROMESSA.cont.set(id, { channel, to });
      diagLog(`continuação automática em ${key}${channel ? " (" + channel + ")" : ""}: o agente anunciou "${texto.slice(0, 80).replace(/\s+/g, " ")}" e parou sem executar`);
      const r = await ocReq("chat.send", { sessionKey: key, message: PROMESSA_MSG, idempotencyKey: id }, 60000);
      if (r?.runId && r.runId !== id) { PROMESSA.cont.delete(id); PROMESSA.cont.set(r.runId, { channel, to }); }
    })().catch(e => diagLog("continuação automática falhou: " + (e.message || e)));
  } catch {}
});
const channels = createChannels({ dir: DATA, motor, ocReq, ocState: () => OC.state, ocOn: (fn) => { OC_HOOKS.add(fn); return () => OC_HOOKS.delete(fn); }, chat, cfg: CFG, saveConfig, broadcast: (ev) => ocBroadcast(ev), fetchT, brand, search, readPage, agenteNovo: () => novoAtivo(), telegramEnviar: (chat, texto) => tgDono.enviarPara(chat, texto), proprio: () => (CFG.motorNovoJanela && CFG.motorNovo) ? {
  telegram: () => { const t = tgDono.status(); return { present: t.temBot, connected: t.ligado && !!t.bot && !t.erro, error: t.erro || "" }; },
  salvarTelegram: async (token) => {
    tgDono.ligar(false);
    const cf = path.join(DATA, "motor", "casa", ".central", "central.json"); let c = {}; try { c = JSON.parse(fs.readFileSync(cf, "utf8")); } catch {}
    c.channels ||= {}; c.channels.telegram = { ...(c.channels.telegram || {}), enabled: false, botToken: token };
    fs.mkdirSync(path.dirname(cf), { recursive: true }); fs.writeFileSync(cf, JSON.stringify(c, null, 2));
    tgDono.esquecerDonos(); CFG.telegramProprio = true; saveConfig(); tgDono.ligar(true);
    return { ok: true };
  },
  removerTelegram: async () => {
    tgDono.ligar(false); CFG.telegramProprio = false; saveConfig();
    const cf = path.join(DATA, "motor", "casa", ".central", "central.json"); try { const c = JSON.parse(fs.readFileSync(cf, "utf8")); if (c.channels) delete c.channels.telegram; fs.writeFileSync(cf, JSON.stringify(c, null, 2)); } catch {}
    tgDono.esquecerDonos(); return { ok: true };
  },
} : null });
// Tarefas, habilidades, memória e preferências ficam no PC (pasta "dados"), para todos os aparelhos verem a mesma Central.
const DATA_DIR = path.join(DATA, "dados");
// ---------- Conectores: catálogo pronto (serviços oficiais com login próprio — a Central nunca vê senha) ----------
// ---------- Extensão do Chrome do dono: a extensão pergunta "tem pedido?" e a Central responde ----------
const EXT = { esperando: null, fila: [], pend: new Map(), visto: 0, seq: 0 };
const extensaoConectada = () => Date.now() - EXT.visto < 40000;
function pedirExtensao(cmd, ms = 60000) {
  return new Promise((resolve, reject) => {
    const id = "e" + (++EXT.seq);
    const t = setTimeout(() => { EXT.pend.delete(id); EXT.fila = EXT.fila.filter((x) => x.id !== id); reject(new Error("O seu Chrome não respondeu. Confira se a extensão da Central está ligada.")); }, ms);
    EXT.pend.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
    EXT.fila.push({ id, ...cmd });
    if (EXT.esperando && EXT.fila.length) { const { res, timer } = EXT.esperando; EXT.esperando = null; clearTimeout(timer); send(res, 200, EXT.fila.shift()); }
  });
}
const CONECTORES_LOGIN = new Map();
// Conectores por endereço (Notion, ClickUp, Canva…): login e uso pela própria Central.
const remotos = criarConectoresRemotos({ DATA, porta: PORT, nomeApp: () => brand.appName() || "Central de Agentes", retornoPublico: () => { try { return remote.status().url || ""; } catch { return ""; } }, log: (s) => console.log("  " + s) });
// Conectores nativos com login (Google, Microsoft, Meta, GitHub): acessos criptografados, renovação automática.
const nativos = criarConectoresOAuth({ DATA, porta: PORT, retornoPublico: () => { try { return remote.status().url || ""; } catch { return ""; } }, ponte: () => { try { const base = brand.licenseServer?.(), bearer = brand.supportBearer?.(); return base && bearer ? { base, bearer } : null; } catch { return null; } }, log: (s) => console.log("  " + s) });
nativos.carregar().catch(() => {});
const CONECTORES_STATUS = { t: 0, porNome: {}, rodando: null, erro: "" };
// Conector do GitHub (próprio da Central, sem dependências): escrito em motor/conectores ao conectar.
const CENTRAL_GITHUB_MJS = "// Central de Agentes — conector do GitHub (MCP por stdio, sem dependências).\n// Repositórios, arquivos, commits, issues, pull requests, GitHub Actions (CI) e releases, pela API oficial do GitHub.\n// O token fica guardado criptografado pelo Windows (DPAPI) em github.json; só este usuário deste PC abre.\n// Uso: node central-github.mjs --config <github.json> [--testar]\nimport fs from \"node:fs\";\nimport { execFile } from \"node:child_process\";\n\nconst arg = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : \"\"; };\nlet CFG = {}; try { CFG = JSON.parse(fs.readFileSync(arg(\"--config\"), \"utf8\")); } catch {}\nconst API = \"https://api.github.com\";\nconst LOG = (s) => { try { process.stderr.write(\"[central-github] \" + s + \"\\n\"); } catch {} };\n\nfunction ps(script, input = \"\", timeout = 30000) {\n  return new Promise((resolve) => {\n    const c = execFile(\"powershell.exe\", [\"-NoProfile\", \"-NonInteractive\", \"-ExecutionPolicy\", \"Bypass\", \"-Command\", \"$ErrorActionPreference='Stop';\" + script], { timeout, windowsHide: true }, (err, out) => resolve({ ok: !err, out: String(out || \"\") }));\n    if (input) c.stdin.write(input); c.stdin.end();\n  });\n}\nlet TOKEN = null;\nasync function token() {\n  if (TOKEN) return TOKEN;\n  if (process.env.CDA_GITHUB_TESTE_TOKEN) return (TOKEN = process.env.CDA_GITHUB_TESTE_TOKEN);\n  if (!CFG.tokenDpapi) throw new Error(\"GitHub não conectado. Peça ao dono para abrir Conectores > GitHub na Central.\");\n  const r = await ps(\"Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser')))\", CFG.tokenDpapi);\n  if (!r.ok || !r.out.trim()) throw new Error(\"Não consegui abrir o token guardado do GitHub. Peça ao dono para conectar de novo em Conectores > GitHub.\");\n  return (TOKEN = Buffer.from(r.out.trim(), \"base64\").toString(\"utf8\").trim());\n}\nasync function gh(metodo, rota, corpo, aceitar) {\n  const r = await fetch(rota.startsWith(\"http\") ? rota : API + rota, {\n    method: metodo,\n    headers: { authorization: \"Bearer \" + (await token()), accept: aceitar || \"application/vnd.github+json\", \"x-github-api-version\": \"2022-11-28\", \"user-agent\": \"CentralDeAgentes\", ...(corpo ? { \"content-type\": \"application/json\" } : {}) },\n    body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(45000),\n  });\n  if (r.status === 204) return {};\n  const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {}\n  if (!r.ok) {\n    const msg = j?.message || txt.slice(0, 200);\n    if (r.status === 401) throw new Error(\"O token do GitHub é inválido ou venceu. Peça ao dono para gerar outro e conectar de novo em Conectores > GitHub.\");\n    if (r.status === 403 && /rate limit/i.test(msg)) throw new Error(\"Limite de uso da API do GitHub atingido; tente de novo em alguns minutos.\");\n    if (r.status === 403 || r.status === 404) throw new Error(`Sem acesso (${r.status}): ${msg}. Confira se o repositório existe e se o token tem permissão para ele.`);\n    if (r.status === 422) throw new Error(\"O GitHub recusou: \" + msg + (j?.errors ? \" — \" + JSON.stringify(j.errors).slice(0, 300) : \"\"));\n    throw new Error(`GitHub respondeu ${r.status}: ${msg}`);\n  }\n  return j ?? txt;\n}\nconst repoDe = (r) => { r = String(r || \"\").trim().replace(/^https?:\\/\\/github\\.com\\//i, \"\").replace(/\\.git$/, \"\").replace(/\\/+$/, \"\"); if (!r) throw new Error('Informe o repositório (\"dono/nome\").'); return r.includes(\"/\") ? r : `${CFG.usuario}/${r}`; };\nconst dt = (s) => (s ? new Date(s).toLocaleString(\"pt-BR\", { timeZone: \"America/Sao_Paulo\", dateStyle: \"short\", timeStyle: \"short\" }) : \"-\");\nconst corta = (s, n = 1500) => { s = String(s || \"\").trim(); return s.length > n ? s.slice(0, n) + \"… (cortado)\" : s; };\nconst n = (x, def, max) => Math.min(max, Math.max(1, Number(x) || def));\nconst STATUS = { success: \"✅ sucesso\", failure: \"❌ falhou\", cancelled: \"⏹ cancelado\", skipped: \"⏭ pulado\", timed_out: \"⏱ tempo esgotado\", action_required: \"⚠️ precisa de ação\", neutral: \"• neutro\", startup_failure: \"❌ falhou ao iniciar\" };\nconst st = (run) => (run.status === \"completed\" ? STATUS[run.conclusion] || run.conclusion : run.status === \"in_progress\" ? \"⏳ rodando\" : \"🕓 \" + run.status);\n\nconst T = (name, description, properties = {}, required = [], escreve = false) => ({ name, description, inputSchema: { type: \"object\", properties, required }, annotations: { readOnlyHint: !escreve, destructiveHint: escreve } });\nconst R = { repo: { type: \"string\", description: 'Repositório \"dono/nome\" (ou só \"nome\" se for do dono)' } };\nconst TOOLS = [\n  T(\"github_eu\", \"Quem está conectado no GitHub e um resumo da conta.\"),\n  T(\"github_repos_listar\", \"Lista repositórios do dono (ou de uma organização), do mais recente para o mais antigo.\", { dono: { type: \"string\", description: \"usuário ou organização (padrão: o dono)\" }, busca: { type: \"string\" }, quantidade: { type: \"number\" } }),\n  T(\"github_repo_info\", \"Detalhes de um repositório: descrição, branch principal, estrelas, issues e PRs abertos, último push.\", R, [\"repo\"]),\n  T(\"github_arquivo_ler\", \"Lê um arquivo (ou lista uma pasta) do repositório.\", { ...R, caminho: { type: \"string\", description: \"caminho no repositório; vazio = raiz\" }, ref: { type: \"string\", description: \"branch, tag ou commit (padrão: principal)\" } }, [\"repo\"]),\n  T(\"github_commits_listar\", \"Últimos commits de um repositório/branch.\", { ...R, branch: { type: \"string\" }, quantidade: { type: \"number\" } }, [\"repo\"]),\n  T(\"github_issues_listar\", \"Lista issues (sem os PRs).\", { ...R, estado: { type: \"string\", enum: [\"abertas\", \"fechadas\", \"todas\"] }, quantidade: { type: \"number\" }, rotulo: { type: \"string\" } }, [\"repo\"]),\n  T(\"github_issue_ver\", \"Mostra uma issue ou PR com os comentários.\", { ...R, numero: { type: \"number\" } }, [\"repo\", \"numero\"]),\n  T(\"github_prs_listar\", \"Lista pull requests.\", { ...R, estado: { type: \"string\", enum: [\"abertos\", \"fechados\", \"todos\"] }, quantidade: { type: \"number\" } }, [\"repo\"]),\n  T(\"github_pr_ver\", \"Detalhes de um pull request: arquivos alterados, revisões e situação do CI.\", { ...R, numero: { type: \"number\" } }, [\"repo\", \"numero\"]),\n  T(\"github_actions_listar\", \"Últimas execuções do GitHub Actions (CI): status, branch, quando e link.\", { ...R, branch: { type: \"string\" }, quantidade: { type: \"number\" } }, [\"repo\"]),\n  T(\"github_actions_detalhe\", \"Jobs e etapas de uma execução do Actions, mostrando onde falhou (e o final do log da etapa que falhou).\", { ...R, run_id: { type: \"number\" } }, [\"repo\", \"run_id\"]),\n  T(\"github_releases_listar\", \"Lista as versões publicadas (releases).\", { ...R, quantidade: { type: \"number\" } }, [\"repo\"]),\n  T(\"github_buscar_codigo\", \"Busca um texto no código (em um repositório ou em todos do dono).\", { consulta: { type: \"string\" }, repo: { type: \"string\" } }, [\"consulta\"]),\n  T(\"github_issue_criar\", \"Cria uma issue. (Pede confirmação do dono.)\", { ...R, titulo: { type: \"string\" }, texto: { type: \"string\" }, rotulos: { type: \"array\", items: { type: \"string\" } } }, [\"repo\", \"titulo\"], true),\n  T(\"github_comentar\", \"Comenta numa issue ou pull request. (Pede confirmação do dono.)\", { ...R, numero: { type: \"number\" }, texto: { type: \"string\" } }, [\"repo\", \"numero\", \"texto\"], true),\n  T(\"github_issue_estado\", \"Fecha ou reabre uma issue/PR. (Pede confirmação do dono.)\", { ...R, numero: { type: \"number\" }, estado: { type: \"string\", enum: [\"fechar\", \"reabrir\"] } }, [\"repo\", \"numero\", \"estado\"], true),\n  T(\"github_pr_criar\", \"Abre um pull request de uma branch para outra. (Pede confirmação do dono.)\", { ...R, titulo: { type: \"string\" }, de: { type: \"string\", description: \"branch com as mudanças\" }, para: { type: \"string\", description: \"branch de destino (padrão: principal)\" }, texto: { type: \"string\" }, rascunho: { type: \"boolean\" } }, [\"repo\", \"titulo\", \"de\"], true),\n  T(\"github_pr_merge\", \"Faz o merge de um pull request. (Pede confirmação do dono.)\", { ...R, numero: { type: \"number\" }, metodo: { type: \"string\", enum: [\"merge\", \"squash\", \"rebase\"] } }, [\"repo\", \"numero\"], true),\n  T(\"github_actions_reexecutar\", \"Roda de novo uma execução do Actions (só os jobs que falharam, por padrão). (Pede confirmação do dono.)\", { ...R, run_id: { type: \"number\" }, tudo: { type: \"boolean\" } }, [\"repo\", \"run_id\"], true),\n  T(\"github_release_criar\", \"Publica uma versão (release) a partir de uma tag. (Pede confirmação do dono.)\", { ...R, tag: { type: \"string\" }, titulo: { type: \"string\" }, texto: { type: \"string\" }, rascunho: { type: \"boolean\" }, gerar_notas: { type: \"boolean\" } }, [\"repo\", \"tag\"], true),\n];\n\nasync function executar(nome, a) {\n  if (nome === \"github_eu\") { const u = await gh(\"GET\", \"/user\"); return `Conectado como ${u.login}${u.name ? \" (\" + u.name + \")\" : \"\"} · ${u.public_repos} repositórios públicos${u.total_private_repos != null ? \", \" + u.total_private_repos + \" privados\" : \"\"} · ${u.html_url}`; }\n  if (nome === \"github_repos_listar\") {\n    const q = n(a.quantidade, 20, 100); const dono = String(a.dono || \"\").trim();\n    let l = dono && dono.toLowerCase() !== String(CFG.usuario || \"\").toLowerCase() ? await gh(\"GET\", `/users/${encodeURIComponent(dono)}/repos?sort=pushed&per_page=100`) : await gh(\"GET\", `/user/repos?sort=pushed&per_page=100&affiliation=owner,collaborator,organization_member`);\n    if (a.busca) l = l.filter((r) => (r.full_name + \" \" + (r.description || \"\")).toLowerCase().includes(String(a.busca).toLowerCase()));\n    if (!l.length) return \"Nenhum repositório encontrado.\";\n    return l.slice(0, q).map((r) => `• ${r.full_name}${r.private ? \" 🔒\" : \"\"} — ${r.description || \"sem descrição\"} · último push ${dt(r.pushed_at)} · ${r.open_issues_count} issues/PRs abertos`).join(\"\\n\");\n  }\n  if (nome === \"github_repo_info\") {\n    const r = await gh(\"GET\", `/repos/${repoDe(a.repo)}`);\n    const prs = await gh(\"GET\", `/repos/${r.full_name}/pulls?state=open&per_page=100`).catch(() => []);\n    return `${r.full_name}${r.private ? \" (privado)\" : \"\"}\\n${r.description || \"\"}\\nBranch principal: ${r.default_branch} · ⭐ ${r.stargazers_count} · issues abertas: ${r.open_issues_count - prs.length} · PRs abertos: ${prs.length}\\nLinguagem: ${r.language || \"-\"} · último push: ${dt(r.pushed_at)}\\n${r.html_url}`;\n  }\n  if (nome === \"github_arquivo_ler\") {\n    const c = await gh(\"GET\", `/repos/${repoDe(a.repo)}/contents/${String(a.caminho || \"\").replace(/^\\/+/, \"\").split(\"/\").map(encodeURIComponent).join(\"/\")}${a.ref ? \"?ref=\" + encodeURIComponent(a.ref) : \"\"}`);\n    if (Array.isArray(c)) return c.map((x) => `${x.type === \"dir\" ? \"📁\" : \"📄\"} ${x.path}${x.type === \"file\" ? \" (\" + x.size + \" bytes)\" : \"\"}`).join(\"\\n\") || \"(pasta vazia)\";\n    if (c.encoding === \"base64\") { const t = Buffer.from(c.content, \"base64\").toString(\"utf8\"); return `${c.path} (${c.size} bytes)\\n\\n${corta(t, 60000)}`; }\n    return `${c.path}: arquivo grande ou binário (${c.size} bytes). Baixe em ${c.download_url || c.html_url}`;\n  }\n  if (nome === \"github_commits_listar\") {\n    const l = await gh(\"GET\", `/repos/${repoDe(a.repo)}/commits?per_page=${n(a.quantidade, 15, 100)}${a.branch ? \"&sha=\" + encodeURIComponent(a.branch) : \"\"}`);\n    return l.map((c) => `• ${c.sha.slice(0, 7)} ${dt(c.commit.author?.date)} ${c.commit.author?.name || \"\"}: ${c.commit.message.split(\"\\n\")[0]}`).join(\"\\n\") || \"Sem commits.\";\n  }\n  if (nome === \"github_issues_listar\") {\n    const est = { abertas: \"open\", fechadas: \"closed\", todas: \"all\" }[a.estado] || \"open\";\n    const l = (await gh(\"GET\", `/repos/${repoDe(a.repo)}/issues?state=${est}&per_page=100${a.rotulo ? \"&labels=\" + encodeURIComponent(a.rotulo) : \"\"}`)).filter((i) => !i.pull_request);\n    if (!l.length) return \"Nenhuma issue.\";\n    return l.slice(0, n(a.quantidade, 20, 100)).map((i) => `• #${i.number} ${i.state === \"open\" ? \"🟢\" : \"⚪\"} ${i.title} — ${i.user?.login} · ${dt(i.updated_at)}${i.labels?.length ? \" · \" + i.labels.map((x) => x.name).join(\", \") : \"\"}${i.comments ? \" · 💬\" + i.comments : \"\"}`).join(\"\\n\");\n  }\n  if (nome === \"github_issue_ver\") {\n    const repo = repoDe(a.repo); const i = await gh(\"GET\", `/repos/${repo}/issues/${Number(a.numero)}`);\n    const cs = i.comments ? await gh(\"GET\", `/repos/${repo}/issues/${Number(a.numero)}/comments?per_page=30`) : [];\n    return `#${i.number} ${i.pull_request ? \"(PR) \" : \"\"}${i.title} — ${i.state === \"open\" ? \"aberta\" : \"fechada\"}\\nPor ${i.user?.login} em ${dt(i.created_at)}${i.assignees?.length ? \" · responsável: \" + i.assignees.map((x) => x.login).join(\", \") : \"\"}\\n${i.html_url}\\n\\n${corta(i.body, 4000) || \"(sem descrição)\"}${cs.length ? \"\\n\\nComentários:\\n\" + cs.map((c) => `— ${c.user?.login} (${dt(c.created_at)}): ${corta(c.body, 800)}`).join(\"\\n\") : \"\"}`;\n  }\n  if (nome === \"github_prs_listar\") {\n    const est = { abertos: \"open\", fechados: \"closed\", todos: \"all\" }[a.estado] || \"open\";\n    const l = await gh(\"GET\", `/repos/${repoDe(a.repo)}/pulls?state=${est}&per_page=${n(a.quantidade, 20, 100)}`);\n    return l.map((p) => `• #${p.number} ${p.draft ? \"📝 \" : \"\"}${p.title} — ${p.user?.login} · ${p.head.ref} → ${p.base.ref} · ${p.merged_at ? \"✅ merge feito\" : p.state === \"open\" ? \"🟢 aberto\" : \"⚪ fechado\"} · ${dt(p.updated_at)}`).join(\"\\n\") || \"Nenhum pull request.\";\n  }\n  if (nome === \"github_pr_ver\") {\n    const repo = repoDe(a.repo), num = Number(a.numero);\n    const p = await gh(\"GET\", `/repos/${repo}/pulls/${num}`);\n    const [arqs, revs, checks] = await Promise.all([gh(\"GET\", `/repos/${repo}/pulls/${num}/files?per_page=100`).catch(() => []), gh(\"GET\", `/repos/${repo}/pulls/${num}/reviews`).catch(() => []), gh(\"GET\", `/repos/${repo}/commits/${p.head.sha}/check-runs?per_page=50`).catch(() => ({ check_runs: [] }))]);\n    const cr = checks.check_runs || [];\n    return `PR #${p.number}: ${p.title} (${p.head.ref} → ${p.base.ref}) — ${p.merged ? \"merge feito\" : p.state === \"open\" ? \"aberto\" : \"fechado\"}${p.draft ? \" · rascunho\" : \"\"}\\nPor ${p.user?.login} · ${dt(p.created_at)} · pode fazer merge: ${p.mergeable === null ? \"calculando\" : p.mergeable ? \"sim\" : \"NÃO (conflito)\"}\\n+${p.additions} −${p.deletions} em ${p.changed_files} arquivo(s)\\n${p.html_url}\\n\\n${corta(p.body, 2500) || \"(sem descrição)\"}\\n\\nArquivos:\\n${arqs.slice(0, 40).map((f) => `• ${f.filename} (${f.status}, +${f.additions} −${f.deletions})`).join(\"\\n\")}${arqs.length > 40 ? `\\n… e mais ${arqs.length - 40}` : \"\"}\\n\\nRevisões: ${revs.length ? revs.map((r) => `${r.user?.login}: ${r.state}`).join(\" · \") : \"nenhuma\"}\\nCI: ${cr.length ? cr.map((c) => `${c.name} ${c.status === \"completed\" ? STATUS[c.conclusion] || c.conclusion : \"⏳ \" + c.status}`).join(\" · \") : \"sem verificações\"}`;\n  }\n  if (nome === \"github_actions_listar\") {\n    const j = await gh(\"GET\", `/repos/${repoDe(a.repo)}/actions/runs?per_page=${n(a.quantidade, 10, 50)}${a.branch ? \"&branch=\" + encodeURIComponent(a.branch) : \"\"}`);\n    const l = j.workflow_runs || [];\n    return l.map((r) => `• run ${r.id} · ${st(r)} · ${r.name} · ${r.head_branch} · ${r.event} · ${dt(r.created_at)} · ${r.html_url}`).join(\"\\n\") || \"Nenhuma execução do Actions.\";\n  }\n  if (nome === \"github_actions_detalhe\") {\n    const repo = repoDe(a.repo), id = Number(a.run_id);\n    const run = await gh(\"GET\", `/repos/${repo}/actions/runs/${id}`);\n    const jobs = (await gh(\"GET\", `/repos/${repo}/actions/runs/${id}/jobs?per_page=50`)).jobs || [];\n    let out = `Run ${id} · ${run.name} · ${st(run)} · ${run.head_branch} @ ${run.head_sha.slice(0, 7)} · ${dt(run.created_at)}\\n${run.html_url}\\n`;\n    for (const jb of jobs) {\n      out += `\\nJob \"${jb.name}\": ${st(jb)}`;\n      const falhas = (jb.steps || []).filter((s) => s.conclusion === \"failure\");\n      for (const s of falhas) out += `\\n   ❌ etapa ${s.number}: ${s.name}`;\n      if (jb.conclusion === \"failure\") {\n        try { const log = await gh(\"GET\", `/repos/${repo}/actions/jobs/${jb.id}/logs`, null, \"text/plain\"); const linhas = String(log).split(/\\r?\\n/).map((l) => l.replace(/^\\S+Z /, \"\")); const k = linhas.findIndex((l) => /##\\[error\\]/.test(l)); const trecho = k >= 0 ? linhas.slice(Math.max(0, k - 25), k + 5) : linhas.slice(-30); out += \"\\n   Trecho do log:\\n\" + trecho.map((l) => \"   | \" + l.slice(0, 220)).join(\"\\n\"); } catch (e) { out += `\\n   (não consegui ler o log: ${e.message})`; }\n      }\n    }\n    return out;\n  }\n  if (nome === \"github_releases_listar\") {\n    const l = await gh(\"GET\", `/repos/${repoDe(a.repo)}/releases?per_page=${n(a.quantidade, 10, 50)}`);\n    return l.map((r) => `• ${r.tag_name}${r.name && r.name !== r.tag_name ? \" — \" + r.name : \"\"}${r.draft ? \" (rascunho)\" : \"\"}${r.prerelease ? \" (pré-versão)\" : \"\"} · ${dt(r.published_at || r.created_at)} · ${r.assets?.length || 0} arquivo(s) · ${r.html_url}`).join(\"\\n\") || \"Nenhuma release.\";\n  }\n  if (nome === \"github_buscar_codigo\") {\n    const q = String(a.consulta || \"\").trim(); if (!q) throw new Error(\"Diga o que procurar.\");\n    const escopo = a.repo ? `repo:${repoDe(a.repo)}` : `user:${CFG.usuario}`;\n    const j = await gh(\"GET\", `/search/code?per_page=20&q=${encodeURIComponent(q + \" \" + escopo)}`);\n    return (j.items || []).map((i) => `• ${i.repository.full_name}: ${i.path} — ${i.html_url}`).join(\"\\n\") || \"Nada encontrado (a busca do GitHub só indexa a branch principal).\";\n  }\n  // ---- ações que mudam algo (a Central pede a confirmação do dono antes) ----\n  if (nome === \"github_issue_criar\") { const i = await gh(\"POST\", `/repos/${repoDe(a.repo)}/issues`, { title: String(a.titulo), body: String(a.texto || \"\"), ...(a.rotulos?.length ? { labels: a.rotulos } : {}) }); return `Issue criada: #${i.number} ${i.title} — ${i.html_url}`; }\n  if (nome === \"github_comentar\") { const c = await gh(\"POST\", `/repos/${repoDe(a.repo)}/issues/${Number(a.numero)}/comments`, { body: String(a.texto) }); return `Comentário publicado: ${c.html_url}`; }\n  if (nome === \"github_issue_estado\") { const i = await gh(\"PATCH\", `/repos/${repoDe(a.repo)}/issues/${Number(a.numero)}`, { state: a.estado === \"reabrir\" ? \"open\" : \"closed\" }); return `#${i.number} agora está ${i.state === \"open\" ? \"aberta\" : \"fechada\"}: ${i.html_url}`; }\n  if (nome === \"github_pr_criar\") {\n    const repo = repoDe(a.repo); const base = a.para || (await gh(\"GET\", `/repos/${repo}`)).default_branch;\n    const p = await gh(\"POST\", `/repos/${repo}/pulls`, { title: String(a.titulo), head: String(a.de), base, body: String(a.texto || \"\"), draft: !!a.rascunho });\n    return `Pull request aberto: #${p.number} ${p.title} (${p.head.ref} → ${p.base.ref}) — ${p.html_url}`;\n  }\n  if (nome === \"github_pr_merge\") { const r = await gh(\"PUT\", `/repos/${repoDe(a.repo)}/pulls/${Number(a.numero)}/merge`, { merge_method: [\"squash\", \"rebase\"].includes(a.metodo) ? a.metodo : \"merge\" }); return r.merged ? `Merge feito no PR #${a.numero} (${r.sha?.slice(0, 7)}).` : \"O GitHub não fez o merge: \" + (r.message || \"\"); }\n  if (nome === \"github_actions_reexecutar\") { await gh(\"POST\", `/repos/${repoDe(a.repo)}/actions/runs/${Number(a.run_id)}/${a.tudo ? \"rerun\" : \"rerun-failed-jobs\"}`); return `Execução ${a.run_id} mandada rodar de novo${a.tudo ? \"\" : \" (só os jobs que falharam)\"}. Confira em alguns minutos com github_actions_listar.`; }\n  if (nome === \"github_release_criar\") { const r = await gh(\"POST\", `/repos/${repoDe(a.repo)}/releases`, { tag_name: String(a.tag), name: String(a.titulo || a.tag), body: String(a.texto || \"\"), draft: !!a.rascunho, generate_release_notes: a.gerar_notas !== false && !a.texto }); return `Release ${r.draft ? \"(rascunho) \" : \"\"}criada: ${r.tag_name} — ${r.html_url}`; }\n  throw new Error(\"Ferramenta desconhecida: \" + nome);\n}\n\nconst responder = (id, result, error) => process.stdout.write(JSON.stringify(error ? { jsonrpc: \"2.0\", id, error } : { jsonrpc: \"2.0\", id, result }) + \"\\n\");\nasync function tratar(msg) {\n  const { id, method, params } = msg;\n  if (method === \"initialize\") return responder(id, { protocolVersion: params?.protocolVersion || \"2025-06-18\", capabilities: { tools: {} }, serverInfo: { name: \"central-github\", version: \"1.0.0\" }, instructions: `GitHub do dono (${CFG.usuario || \"?\"}). Ler é livre; criar issue, comentar, fechar, abrir PR, merge, rodar CI de novo e publicar release mudam o GitHub e passam pela confirmação do dono. Repositório \"nome\" sem dono = do próprio dono.` });\n  if (method === \"ping\") return responder(id, {});\n  if (method === \"tools/list\") return responder(id, { tools: TOOLS });\n  if (method === \"tools/call\") {\n    try { return responder(id, { content: [{ type: \"text\", text: String(await executar(params?.name, params?.arguments || {})) }] }); }\n    catch (e) { return responder(id, { content: [{ type: \"text\", text: \"Erro: \" + (e?.message || e) }], isError: true }); }\n  }\n  if (id !== undefined && id !== null) responder(id, null, { code: -32601, message: \"Método não suportado: \" + method });\n}\nif (process.argv.includes(\"--testar\")) {\n  executar(\"github_eu\", {}).then((t) => { process.stdout.write(\"OK\\n\" + t + \"\\n\"); process.exit(0); }, (e) => { process.stdout.write(\"ERRO \" + (e?.message || e) + \"\\n\"); process.exit(1); });\n} else {\n  let entrada = \"\"; process.stdin.setEncoding(\"utf8\");\n  process.stdin.on(\"data\", (d) => { entrada += d; let i; while ((i = entrada.indexOf(\"\\n\")) >= 0) { const l = entrada.slice(0, i).trim(); entrada = entrada.slice(i + 1); if (!l) continue; try { tratar(JSON.parse(l)); } catch (e) { LOG(\"mensagem inválida: \" + e.message); } } });\n  process.stdin.on(\"end\", () => process.exit(0));\n}\n";
const CONECTORES_CATALOGO = [
  { id: "notion", nome: "Notion", url: "https://mcp.notion.com/mcp", cat: "Organização", desc: "Ler e escrever páginas, anotações e bancos de dados do Notion." },
  { id: "clickup", nome: "ClickUp", url: "https://mcp.clickup.com/mcp", cat: "Organização", desc: "Criar e acompanhar tarefas, listas e prazos." },
  { id: "monday", nome: "monday.com", url: "https://mcp.monday.com/mcp", cat: "Organização", desc: "Quadros, itens e atualizações da equipe." },
  { id: "todoist", nome: "Todoist", url: "https://ai.todoist.net/mcp", cat: "Organização", desc: "Sua lista de tarefas e lembretes." },
  { id: "atlassian", nome: "Jira e Confluence", url: "https://mcp.atlassian.com/v1/mcp", cat: "Organização", desc: "Chamados do Jira e páginas do Confluence." },
  { id: "linear", nome: "Linear", url: "https://mcp.linear.app/mcp", cat: "Organização", desc: "Tarefas e projetos de equipes de produto." },
  { id: "airtable", nome: "Airtable", url: "https://mcp.airtable.com/mcp", cat: "Dados e arquivos", desc: "Bases e tabelas do Airtable." },
  { id: "dropbox", nome: "Dropbox", url: "https://mcp.dropbox.com/mcp", cat: "Dados e arquivos", desc: "Procurar, ler e organizar arquivos do Dropbox." },
  { id: "canva", nome: "Canva", url: "https://mcp.canva.com/mcp", cat: "Criação", desc: "Criar e editar artes, posts e apresentações no Canva." },
  { id: "figma", nome: "Figma", url: "https://mcp.figma.com/mcp", cat: "Criação", desc: "Ler telas e componentes dos seus arquivos do Figma." },
  { id: "miro", nome: "Miro", url: "https://mcp.miro.com/", cat: "Criação", desc: "Quadros, notas e diagramas do Miro." },
  { id: "intercom", nome: "Intercom", url: "https://mcp.intercom.com/mcp", cat: "Vendas e atendimento", desc: "Conversas e contatos do atendimento." },
  { id: "mercadopago", nome: "Mercado Pago", url: "https://mcp.mercadopago.com/mcp", cat: "Vendas e atendimento", desc: "Consultar pagamentos e criar links de cobrança (o agente pede sua confirmação antes)." },
  { id: "stripe", nome: "Stripe", url: "https://mcp.stripe.com", cat: "Vendas e atendimento", desc: "Clientes, cobranças e assinaturas (o agente pede sua confirmação antes)." },
  { id: "paypal", nome: "PayPal", url: "https://mcp.paypal.com/mcp", cat: "Vendas e atendimento", desc: "Faturas e pagamentos (o agente pede sua confirmação antes)." },
];
// Provedores de e-mail mais usados no Brasil (IMAP para ler, SMTP para enviar).
const EMAIL_PROVEDORES = [
  { nome: "Gmail", dominios: ["gmail.com", "googlemail.com"], mx: /google(mail)?\.com|googlemail/, imapHost: "imap.gmail.com", imapPort: 993, smtpHost: "smtp.gmail.com", smtpPort: 465, smtpTls: "ssl", aviso: "O Gmail não aceita a senha normal em programas: crie uma SENHA DE APP (precisa da verificação em 2 etapas ligada) e cole aqui.", link: "https://myaccount.google.com/apppasswords" },
  { nome: "Microsoft (Outlook/Hotmail/365)", dominios: ["outlook.com", "hotmail.com", "live.com", "msn.com", "outlook.com.br", "hotmail.com.br"], mx: /outlook\.com|protection\.outlook/, microsoft: true, aviso: "A Microsoft não deixa programas entrarem com senha. Use \"Outlook do computador\" (se tiver o Outlook clássico instalado) ou peça ao agente para usar o Outlook pelo navegador, que já funciona sem configurar." },
  { nome: "Yahoo", dominios: ["yahoo.com", "yahoo.com.br", "ymail.com"], mx: /yahoodns|yahoo\.com/, imapHost: "imap.mail.yahoo.com", imapPort: 993, smtpHost: "smtp.mail.yahoo.com", smtpPort: 465, smtpTls: "ssl", aviso: "No Yahoo é preciso gerar uma senha de app em Segurança da conta.", link: "https://login.yahoo.com/account/security" },
  { nome: "iCloud", dominios: ["icloud.com", "me.com", "mac.com"], imapHost: "imap.mail.me.com", imapPort: 993, smtpHost: "smtp.mail.me.com", smtpPort: 587, smtpTls: "starttls", aviso: "No iCloud use uma senha de app (appleid.apple.com > Senhas de app).", link: "https://appleid.apple.com/" },
  { nome: "UOL", dominios: ["uol.com.br", "bol.com.br"], imapHost: "imap.uol.com.br", imapPort: 993, smtpHost: "smtps.uol.com.br", smtpPort: 587, smtpTls: "starttls" },
  { nome: "Terra", dominios: ["terra.com.br"], imapHost: "imap.terra.com.br", imapPort: 993, smtpHost: "smtp.terra.com.br", smtpPort: 587, smtpTls: "starttls" },
  { nome: "Zoho", dominios: ["zoho.com", "zohomail.com"], mx: /zoho\.com/, imapHost: "imap.zoho.com", imapPort: 993, smtpHost: "smtp.zoho.com", smtpPort: 465, smtpTls: "ssl" },
  { nome: "Locaweb", dominios: [], mx: /locaweb\.com\.br/, imapHost: "email-ssl.com.br", imapPort: 993, smtpHost: "email-ssl.com.br", smtpPort: 465, smtpTls: "ssl" },
  { nome: "Hostinger", dominios: [], mx: /hostinger\.com/, imapHost: "imap.hostinger.com", imapPort: 993, smtpHost: "smtp.hostinger.com", smtpPort: 465, smtpTls: "ssl" },
  { nome: "KingHost", dominios: [], mx: /kinghost\.net/, imapHost: "imap.kinghost.net", imapPort: 993, smtpHost: "smtpi.kinghost.net", smtpPort: 465, smtpTls: "ssl" },
  { nome: "HostGator", dominios: [], mx: /hostgator|websitewelcome/, imapHost: "mail." , imapPort: 993, smtpHost: "mail.", smtpPort: 465, smtpTls: "ssl", porDominio: true },
];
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
// Espelho do Chrome do dono (o agente usa o Chrome real pela extensão): mostra a janela no painel "ao vivo".
// Só roda enquanto alguém está olhando o painel e o navegador próprio da Central não está transmitindo.
const ESPELHO_PS1 = "# Central de Agentes: espelho da janela do Chrome (para o painel \"Agente ao vivo\").\n# Escreve uma linha por quadro: F<TAB>titulo<TAB>largura<TAB>altura<TAB>jpeg-base64. Para quando a entrada fechar.\nparam([int]$Intervalo = 800, [int]$Largura = 1280, [int]$Unico = 0, [int]$Pai = 0, [int]$Tela = 0)\n$ErrorActionPreference = \"SilentlyContinue\"\nAdd-Type -AssemblyName System.Drawing\nAdd-Type @\"\nusing System; using System.Runtime.InteropServices; using System.Text;\npublic static class CdaWin {\n  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }\n  public delegate bool EnumProc(IntPtr h, IntPtr p);\n  [DllImport(\"user32.dll\")] public static extern bool EnumWindows(EnumProc f, IntPtr p);\n  [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(IntPtr h);\n  [DllImport(\"user32.dll\")] public static extern bool IsIconic(IntPtr h);\n  [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);\n  [DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);\n  [DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);\n  [DllImport(\"user32.dll\")] public static extern bool GetWindowRect(IntPtr h, out RECT r);\n  [DllImport(\"user32.dll\")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);\n  [DllImport(\"user32.dll\")] public static extern int GetSystemMetrics(int i);\n  [DllImport(\"user32.dll\")] public static extern bool SetProcessDPIAware();\n}\n\"@\n$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq \"image/jpeg\" }\n$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)\n$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]62)\nfunction Janela {\n  $chromes = @{}; Get-Process chrome -EA SilentlyContinue | ForEach-Object { $chromes[[uint32]$_.Id] = 1 }\n  $script:achada = [IntPtr]::Zero\n  [CdaWin]::EnumWindows({ param($h, $p)\n    if (-not [CdaWin]::IsWindowVisible($h) -or [CdaWin]::IsIconic($h)) { return $true }\n    $pid2 = 0; [void][CdaWin]::GetWindowThreadProcessId($h, [ref]$pid2)\n    if (-not $chromes.ContainsKey([uint32]$pid2)) { return $true }\n    $c = New-Object System.Text.StringBuilder 64; [void][CdaWin]::GetClassName($h, $c, 64)\n    if ($c.ToString() -ne \"Chrome_WidgetWin_1\") { return $true }\n    $r = New-Object CdaWin+RECT; [void][CdaWin]::GetWindowRect($h, [ref]$r)\n    if (($r.R - $r.L) -lt 400 -or ($r.B - $r.T) -lt 300) { return $true }\n    $script:achada = $h; return $false }, [IntPtr]::Zero) | Out-Null\n  return $script:achada\n}\n$ultimo = \"\"\nwhile ($true) {\n  if ($Pai -and -not (Get-Process -Id $Pai -EA SilentlyContinue)) { break }\n  if ($Tela) {\n    # Modo visível: a tela inteira (o agente está usando o computador como uma pessoa)\n    if (-not $script:dpi) { [void][CdaWin]::SetProcessDPIAware(); $script:dpi = 1 }\n    $w = [CdaWin]::GetSystemMetrics(0); $hh = [CdaWin]::GetSystemMetrics(1)\n    $bmp = New-Object System.Drawing.Bitmap($w, $hh); $g = [System.Drawing.Graphics]::FromImage($bmp)\n    try { $g.CopyFromScreen(0, 0, 0, 0, $bmp.Size) } catch {}\n    $g.Dispose()\n    $esc = [Math]::Min(1.0, $Largura / $w); $nw = [int]($w * $esc); $nh = [int]($hh * $esc)\n    $out = New-Object System.Drawing.Bitmap($nw, $nh); $g2 = [System.Drawing.Graphics]::FromImage($out)\n    $g2.InterpolationMode = \"HighQualityBilinear\"; $g2.DrawImage($bmp, 0, 0, $nw, $nh); $g2.Dispose(); $bmp.Dispose()\n    $ms = New-Object System.IO.MemoryStream; $out.Save($ms, $enc, $ep); $out.Dispose()\n    $b64 = [Convert]::ToBase64String($ms.ToArray()); $ms.Dispose()\n    if ($b64 -ne $ultimo) { [Console]::Out.WriteLine(\"F`t\" + \"Computador (tela inteira)\" + \"`t$nw`t$nh`t$b64\"); [Console]::Out.Flush(); $ultimo = $b64 }\n    if ($Unico) { break }\n    Start-Sleep -Milliseconds $Intervalo\n    continue\n  }\n  $h = Janela\n  if ($h -ne [IntPtr]::Zero) {\n    $r = New-Object CdaWin+RECT; [void][CdaWin]::GetWindowRect($h, [ref]$r)\n    $w = $r.R - $r.L; $hh = $r.B - $r.T\n    $bmp = New-Object System.Drawing.Bitmap($w, $hh)\n    $g = [System.Drawing.Graphics]::FromImage($bmp); $dc = $g.GetHdc()\n    [void][CdaWin]::PrintWindow($h, $dc, 2); $g.ReleaseHdc($dc); $g.Dispose()\n    $esc = [Math]::Min(1.0, $Largura / $w); $nw = [int]($w * $esc); $nh = [int]($hh * $esc)\n    $out = New-Object System.Drawing.Bitmap($nw, $nh); $g2 = [System.Drawing.Graphics]::FromImage($out)\n    $g2.InterpolationMode = \"HighQualityBilinear\"; $g2.DrawImage($bmp, 0, 0, $nw, $nh); $g2.Dispose(); $bmp.Dispose()\n    $ms = New-Object System.IO.MemoryStream; $out.Save($ms, $enc, $ep); $out.Dispose()\n    $b64 = [Convert]::ToBase64String($ms.ToArray()); $ms.Dispose()\n    $t = New-Object System.Text.StringBuilder 512; [void][CdaWin]::GetWindowText($h, $t, 512)\n    if ($b64 -ne $ultimo) { [Console]::Out.WriteLine(\"F`t\" + ($t.ToString() -replace \"`t\", \" \") + \"`t$nw`t$nh`t$b64\"); [Console]::Out.Flush(); $ultimo = $b64 }\n  } else { [Console]::Out.WriteLine(\"N\"); [Console]::Out.Flush() }\n  if ($Unico) { break }\n  Start-Sleep -Milliseconds $Intervalo\n}\n";
const ESP = { proc: null, buf: "", lastOwn: 0, timer: null };
function espelhoLigar() {
  if (ESP.proc || process.platform !== "win32") return;
  try {
    const f = path.join(os.tmpdir(), "cda-espelho.ps1");
    if (!fs.existsSync(f) || fs.readFileSync(f, "utf8") !== ESPELHO_PS1) fs.writeFileSync(f, ESPELHO_PS1, "utf8");
    ESP.tela = (() => { try { return motor.modoVisivel(); } catch { return false; } })();
    const pr = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", f, "-Intervalo", ESP.tela ? "900" : "700", "-Pai", String(process.pid), "-Tela", ESP.tela ? "1" : "0"], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    ESP.proc = pr; ESP.buf = "";
    pr.stdout.setEncoding("utf8");
    pr.stdout.on("data", (d) => {
      ESP.buf += d; let i;
      while ((i = ESP.buf.indexOf("\n")) >= 0) {
        const l = ESP.buf.slice(0, i).replace(/\r$/, ""); ESP.buf = ESP.buf.slice(i + 1);
        if (!l.startsWith("F\t")) continue;
        const [, titulo, w, h, data] = l.split("\t");
        if (data && Date.now() - ESP.lastOwn > 4000) liveSend("frame", { data, url: String(titulo || "").replace(/ - Google Chrome$/, ""), w: Number(w), h: Number(h), fonte: ESP.tela ? "tela" : "chrome" });
      }
      if (ESP.buf.length > 8e6) ESP.buf = "";
    });
    pr.on("exit", () => { if (ESP.proc === pr) ESP.proc = null; });
  } catch { ESP.proc = null; }
}
function espelhoDesligar() { try { ESP.proc?.kill(); } catch {} ESP.proc = null; }
ESP.timer = setInterval(() => {
  const own = (() => { try { return live.status()?.state === "live"; } catch { return false; } })();
  if (own) ESP.lastOwn = Date.now();
  const mv = (() => { try { return motor.modoVisivel(); } catch { return false; } })();
  if (ESP.proc && !!ESP.tela !== mv) espelhoDesligar();
  if (LIVE.size > 0 && (!own || mv)) espelhoLigar(); else if (ESP.proc) espelhoDesligar();
}, 3000);
ESP.timer.unref?.();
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
// rotinas gravadas com o caminho da pasta antiga passam a usar a nova
{ let mudou = false; for (const r of CFG.routines) for (const k of ["script", "text"]) if (typeof r[k] === "string" && /\.openclaw[\\/]/.test(r[k])) { r[k] = r[k].replace(/\.openclaw(?=[\\/])/g, ".central"); mudou = true; } if (mudou) saveConfig(); }
const ROUT = { running: new Set() };
function routinePublic() { return CFG.routines.map(r => ({ ...r })); }
// ---------- Rotinas com script (criadas pelo agente em ferramentas\rotinas): rodam SEM IA; a IA só entra se der erro ----------
const ROTINAS_DIR = path.join(DATA, "motor", "casa", ".central", "workspace", "ferramentas", "rotinas");
function importarRotinasDoAgente() {
  let arqs = []; try { arqs = fs.readdirSync(ROTINAS_DIR).filter(n => n.toLowerCase().endsWith(".json")); } catch { return; }
  let mudou = false;
  for (const n of arqs) {
    const f = path.join(ROTINAS_DIR, n); let st, j;
    try { st = fs.statSync(f); j = JSON.parse(fs.readFileSync(f, "utf8").replace(/^\ufeff/, "")); } catch { continue; }
    const id = "ag-" + n.replace(/\.json$/i, "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 40);
    let r = CFG.routines.find(x => x.id === id);
    if (r && r.srcMtime === st.mtimeMs) continue;
    const script = path.resolve(ROTINAS_DIR, String(j.script || n.replace(/\.json$/i, ".ps1")));
    if (!script.toLowerCase().startsWith(ROTINAS_DIR.toLowerCase() + path.sep) || !/\.(ps1|mjs)$/i.test(script)) continue;
    const dados = { name: String(j.nome || j.name || n).slice(0, 80), text: String(j.descricao || j.texto || ("Script " + path.basename(script))).slice(0, 4000), time: /^\d{2}:\d{2}$/.test(j.horario || "") ? j.horario : "08:00",
      days: (Array.isArray(j.dias) ? j.dias : [1, 2, 3, 4, 5]).map(Number).filter(d => d >= 0 && d <= 6), script,
      avisar: j.avisar && /^(whatsapp|telegram)$/i.test(j.avisar.canal || "") && String(j.avisar.para || "").trim() ? { canal: String(j.avisar.canal).toLowerCase(), para: String(j.avisar.para).trim() } : null, origem: "agente", srcMtime: st.mtimeMs };
    if (r) Object.assign(r, dados); else CFG.routines.push({ id, on: true, ...dados });
    mudou = true;
  }
  if (mudou) { saveConfig(); try { ocBroadcast({ type: "routines", list: routinePublic() }); } catch {} }
}
setTimeout(importarRotinasDoAgente, 15000); setInterval(importarRotinasDoAgente, 30000);
function rodarScriptRotina(r) {
  return new Promise((ok) => {
    const ps1 = /\.ps1$/i.test(r.script);
    const args = ps1 ? ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", r.script] : [r.script];
    const c = spawn(ps1 ? "powershell.exe" : process.execPath, args, { cwd: path.dirname(r.script), windowsHide: true });
    let out = ""; const add = (d) => { out += d; if (out.length > 200000) out = out.slice(-100000); };
    c.stdout.on("data", add); c.stderr.on("data", add);
    const t = setTimeout(() => { try { c.kill(); } catch {} add("\nERRO: passou de 30 minutos e foi interrompido."); }, 30 * 60000);
    c.on("error", (e) => add("\nERRO: " + e.message));
    c.on("close", (code) => { clearTimeout(t); ok({ code, out: out.trim() }); });
  });
}
async function avisarRotina(r, texto, arquivo) {
  if (!r.avisar) return;
  const proprio = String(r.avisar.canal || "").toLowerCase() === "whatsapp" && ponteWa.conectado() && ponteWa.ehDono(r.avisar.para);
  if (!proprio && OC.state !== "connected") return;
  try { await enviarCanal({ to: r.avisar.para, channel: r.avisar.canal, message: texto, ...(arquivo && fs.existsSync(arquivo) ? { mediaUrl: arquivo } : {}), idempotencyKey: "rotina-" + r.id + "-" + Date.now() }, 90000); } catch (e) { diagLog("rotina: não consegui avisar no " + r.avisar.canal + ": " + (e.message || e)); }
}
async function runRoutine(r, manual) {
  if (ROUT.running.has(r.id)) return;
  if (r.script) {
    ROUT.running.add(r.id); r.lastRun = Date.now(); r.lastStatus = "rodando (script, sem IA)"; saveConfig(); ocBroadcast({ type: "routines", list: routinePublic() });
    try {
      if (!fs.existsSync(r.script)) throw new Error("o script da rotina não existe mais: " + r.script);
      const { code, out } = await rodarScriptRotina(r);
      r.lastOutput = out.slice(-6000);
      const okL = (out.match(/^OK:\s*(.*)$/mi) || [])[1], erroL = (out.match(/^ERRO:\s*(.*)$/mi) || [])[1];
      const arquivos = [...out.matchAll(/^ARQUIVO:\s*(.+)$/gmi)].map(m => m[1].trim());
      if (code === 0 && !erroL) {
        r.lastStatus = "ok" + (okL ? ": " + okL.slice(0, 160) : "");
        await avisarRotina(r, `✅ Rotina "${r.name}": ${okL || "concluída"}`, arquivos[arquivos.length - 1]);
      } else {
        r.lastStatus = "erro: " + (erroL || ("o script terminou com código " + code)).slice(0, 200);
        // Só aqui a IA entra: conserta o script e testa de novo.
        if (CFG.motorNovoJanela && motorNovoForcado()) {
          const key = "agent:main:dashboard:rotina-" + r.id; r.sessionKey = key;
          rodarJanela(motorNovoForcado(), key, `[Rotina automática "${r.name}" FALHOU]\nO script ${r.script} terminou com erro. Saída (final):\n${out.slice(-3000)}\n\nDescubra a causa, conserte o script (mesmo arquivo), rode de novo para testar e diga em 2 linhas o que mudou.`, "mc-" + crypto.randomUUID()).catch(() => {});
        } else if (OC.state === "connected") {
          const key = "agent:main:dashboard:rotina-" + r.id; r.sessionKey = key;
          await ocReq("chat.send", { sessionKey: key, idempotencyKey: crypto.randomUUID(), message: `[Rotina automática "${r.name}" FALHOU]\nO script ${r.script} terminou com erro. Saída (final):\n${out.slice(-3000)}\n\nDescubra a causa, conserte o script (mesmo arquivo), rode de novo para testar e diga em 2 linhas o que mudou. Não mude o horário da rotina.` }, 60000).catch(() => {});
        }
        await avisarRotina(r, `⚠️ Rotina "${r.name}" deu erro: ${(erroL || "falhou").slice(0, 200)}. O agente já está consertando.`);
      }
    } catch (e) { r.lastStatus = "erro: " + (e.message || e); }
    finally { ROUT.running.delete(r.id); saveConfig(); ocBroadcast({ type: "routines", list: routinePublic() }); }
    return;
  }
  if (!brand.licenseState().ok) { r.lastStatus = "licença inativa"; saveConfig(); return; }
  ROUT.running.add(r.id);
  r.lastRun = Date.now(); r.lastStatus = "rodando"; saveConfig(); ocBroadcast({ type: "routines", list: routinePublic() });
  if (CFG.motorNovoJanela && motorNovoForcado()) {
    const key = "agent:main:dashboard:rotina-" + r.id; r.sessionKey = key;
    try {
      const resp = await rodarJanela(motorNovoForcado(), key, `[Rotina automática "${r.name}"${manual ? ", rodada agora pelo usuário" : ""}]\n${r.text}`, "mc-" + crypto.randomUUID());
      r.lastStatus = "ok"; r.lastOutput = String(resp || "").slice(-6000);
      if (resp && !/^NO_REPLY\b/i.test(resp)) { try { celular.publicar(r.name, resp); } catch {} await avisarRotina(r, `✅ Rotina "${r.name}":\n${resp}`.slice(0, 3500)); }
    } catch (e) { r.lastStatus = "erro: " + (e.message || e); }
    finally { ROUT.running.delete(r.id); saveConfig(); ocBroadcast({ type: "routines", list: routinePublic() }); }
    return;
  }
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
  for (const r of CFG.routines) {
    if (!r.on || !(r.days || [0, 1, 2, 3, 4, 5, 6]).includes(day)) continue;
    if (r.tipo === "gatilho" && r.intervalo) { const [ini, fim] = String(r.janela || "00:00-23:59").split("-"); if (hm >= ini && hm <= fim && (!r.lastRun || Date.now() - r.lastRun >= r.intervalo * 60000)) runRoutine(r, false); continue; }
    if (r.time === hm && r.lastDay !== today) { r.lastDay = today; runRoutine(r, false); }
  }
}, 20000);

const CLAUDE = { installing: false, checked: false };
let knowledgeTimer = null;
function readKnowledgeDocsForMotor() {
  try {
    const raw = fs.readFileSync(path.join(DATA, "canais", "conhecimento", "indice.json"), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? Object.values(parsed) : [];
  } catch {
    return [];
  }
}
function syncKnowledgeSoon() {
  clearTimeout(knowledgeTimer);
  knowledgeTimer = setTimeout(() => {
    try {
      motor.syncKnowledge({
        skills: readState("skills") || [],
        memory: readState("memory") || [],
        name: (readState("prefs") || {}).name || "",
        business: CFG.business || null,
        knowledgeDocs: readKnowledgeDocsForMotor(),
      });
    } catch (e) { console.log("  conhecimento:", e.message); }
    bancoVetorial.sincronizar().catch(e => console.log("  vetor-empresa:", e.message));
  }, 800);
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
const updater = createUpdater({ dir: path.join(os.tmpdir(), "central-atualizacao-" + crypto.createHash("md5").update(DIR).digest("hex").slice(0, 8)), version: VERSION, enabled: () => !brand.isOwner() && !NUVEM && process.platform === "win32" && !process.env.CDA_MSIX /* versão da Microsoft Store: quem atualiza é a Store */, server: () => (brand.cloud()?.base || "").replace(/\/v1$/, ""), log: (l) => console.log("  " + l) });
// Versão de cliente: o endereço fixo nunca vem do instalador (cada cliente configura o da própria máquina, em
// Configurações → Acesso remoto). Um endereço configurado à mão nesta Central continua valendo normalmente.
const remote = createRemote({ brand: () => ({ name: brand.appName(), logo: !!brand.logoFile() }), dir: DATA, port: PORT, cfg: CFG, saveConfig, ensureCloudflared: () => channels.ensureCloudflared(), onChange: (st) => ocBroadcast({ type: "remote", ...st }), log: (l) => console.log("  " + l) });
// Suporte remoto (acesso autônomo para TI + agente híbrido). Veja suporte.mjs.
const support = createSupport({ dir: DIR, dataDir: DATA, cfg: CFG, saveConfig, server: () => brand.licenseServer(), bearer: () => brand.supportBearer(), appName: () => brand.appName() || "Central de Agentes", version: VERSION, remote,
  log: (m) => console.log("  " + m),
  overlay: (on) => { if (on) { DESK.active.set("suporte", Date.now()); deskOverlay(true); } else { DESK.active.delete("suporte"); deskCheck(); } },
  agent: {
    send: (sessionKey, message) => novoAtivo() ? (rodarJanela(novoAtivo(), sessionKey, message, "mc-" + crypto.randomUUID()).catch(() => {}), Promise.resolve({ ok: true })) : ocReq("chat.send", { sessionKey, message, idempotencyKey: "sup-" + crypto.randomUUID() }, 30000),
    history: async (sessionKey) => { if (novoAtivo()?.temSessao(sessionKey)) return novoAtivo().historicoPublico(sessionKey, 200); const r = await ocReq("chat.history", { sessionKey, limit: 200 }, 20000); return r?.messages || []; },
    running: async (sessionKey) => { if (novoAtivo()) return novoAtivo().ocupado(sessionKey); const r = await ocReq("sessions.list", { limit: 50 }, 10000); const l = Array.isArray(r) ? r : (r?.sessions || []); return l.some(x => x && x.key === sessionKey && (x.hasActiveRun === true || x.status === "running")); },
    abort: (sessionKey) => novoAtivo()?.ocupado(sessionKey) ? Promise.resolve(novoAtivo().parar(sessionKey)) : ocReq("chat.abort", { sessionKey }, 15000),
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
  // A extensão do Chrome servia ao agente anterior; o agente da Central usa o navegador próprio.
  // Remove o registro antigo (e o arquivo) deixado por versões anteriores.
  if (process.platform !== "win32" || NUVEM) return;
  if (fs.existsSync(path.join(DIR, "gerar-instalador.mjs"))) return; // pasta do projeto (código-fonte): não mexe
  for (const f of ["ai.openclaw.browser_bootstrap.json", "native-host.mjs", "native-host.cmd", "instalar-extensao-chrome.cmd"]) { try { fs.rmSync(path.join(DIR, f), { recursive: true, force: true }); } catch {} }
  for (const k of ["HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\ai.openclaw.browser_bootstrap"])
    exec(`reg query "${k}"`, { windowsHide: true }, (e) => { if (!e) exec(`reg delete "${k}" /f`, { windowsHide: true }, () => {}); });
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
    const secretPath = path.join(DATA, "motor", "casa", ".central", "credentials", "browser-extension-relay.secret");
    const secret = fs.readFileSync(secretPath, "utf8").trim(); if (!secret) return;
    const port = Number(process.env.CDA_MOTOR_PORT || 18790);
    const f = path.join(DATA, "motor", "extensao-pareamento.txt");
    const val = `ws://127.0.0.1:${port}/browser/extension?gateway=${encodeURIComponent("ws://127.0.0.1:" + port)}#${secret}`;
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
      // Desliga a checagem automática (heartbeat) do motor pelo controle do próprio motor; o resultado fica no registro.
      setTimeout(() => { if (OC.ws === ws && !motor.useExisting) ocReq("set-heartbeats", { enabled: false }, 30000).then((r) => diagLog("checagem automática desligada: " + JSON.stringify(r || {}).slice(0, 300)), (e) => diagLog("checagem automática: " + e.message)); }, 70000);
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
let PAGE = null, PAGE_MTIME = 0;
function page() {
  const idx = path.join(DIR, "index.html");
  let mt = 0;
  try { mt = fs.statSync(idx).mtimeMs; } catch {}
  if (!PAGE || process.env.DEV || (mt && mt !== PAGE_MTIME)) {
    const body = fs.readFileSync(idx, "utf8");
    const name = brand.appName() || "Central de Agentes";
    PAGE = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover"><meta name="theme-color" content="#121e19"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="apple-mobile-web-app-title" content="${name}"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" type="image/png" href="/marca/logo.png"><link rel="apple-touch-icon" href="/marca/logo.png"><style>[hidden]{display:none!important}body{margin:0;height:100dvh;overscroll-behavior-y:none}</style><script>if('serviceWorker' in navigator){window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{});});}</script></head><body>${body}</body></html>`;
    PAGE_MTIME = mt;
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
    if (req.method === "GET" && u.pathname === "/conector-retorno") {
      // O serviço (Notion, ClickUp…) devolve o navegador para cá depois que o dono aprova.
      const r = nativos.ehNosso(u.searchParams.get("state")) ? await nativos.retorno(u.searchParams) : await remotos.retorno(u.searchParams); CONECTORES_STATUS.t = 0;
      const msg = r.ok ? "✅ Pronto! O conector foi ligado. Pode fechar esta aba e voltar para a Central." : "⚠️ Não deu certo: " + String(r.erro || "").replace(/[<>&]/g, "");
      return send(res, 200, `<!doctype html><meta charset="utf-8"><title>Central de Agentes</title><body style="font-family:system-ui;display:grid;place-items:center;height:90vh;background:#f5f7f6"><div style="background:#fff;padding:28px 36px;border-radius:14px;box-shadow:0 4px 20px #0001;font-size:18px;max-width:520px">${msg}</div>`, "text/html; charset=utf-8");
    }
    if (req.method === "GET" && (u.pathname === "/" || u.pathname === "/index.html")) return send(res, 200, page(), "text/html; charset=utf-8");
    if (req.method === "GET" && u.pathname === "/suporte") {
      if (!brand.isOwner() && !brand.clientFeatures().includes("suporte")) return send(res, 404, { error: "não encontrado" });
      return send(res, 200, support.panelHtml(), "text/html; charset=utf-8");
    }
    if (req.method === "GET" && u.pathname.startsWith("/mascote/") && mascote.arquivo(u, res, req)) return;
    if (!u.pathname.startsWith("/api/")) return send(res, 404, { error: "não encontrado" });
    // Every API call must carry this header. Other websites cannot send it to localhost without a CORS preflight, which this server never approves.
    // EventSource cannot send headers; other origins still cannot read this stream because it carries no CORS headers.
    if (u.pathname === "/api/healthz" && req.method === "GET") {
      return send(res, 200, { ok: true, status: "healthy", version: VERSION, roles: Object.keys(MODEL_ROUTING_MATRIX) });
    }
    if (req.headers["x-central"] !== "1" && u.pathname !== "/api/openclaw/events" && u.pathname !== "/api/browser/live") return send(res, 403, { error: "acesso negado" });
    const p = u.pathname;
    if (p.startsWith("/api/mascote/")) {
      const b = req.method === "POST" ? await readBody(req, 65536) : {};
      try { const r = await mascote.rota(p, req.method, b || {}, remote.isRemote(req)); if (r) { if (p === "/api/mascote/config" && req.method === "POST") aplicarVozZap(); return send(res, 200, r); } }
      catch (e) { return send(res, 400, { error: e.message }); }
      return send(res, 404, { error: "rota desconhecida" });
    }
    if (p === "/api/whatsapp-dono" || p.startsWith("/api/whatsapp-dono/")) {
      if (remote.isRemote(req) && req.method !== "GET") return send(res, 403, { error: "Só pelo próprio computador." });
      try {
        if (p === "/api/whatsapp-dono" && req.method === "GET") return send(res, 200, { ...ponteWa.wa.status(), motorNovo: !!CFG.motorNovo, motorNovoJanela: !!CFG.motorNovoJanela });
        if (p === "/api/whatsapp-dono/teste" && req.method === "POST") {
          // Teste do novo agente pela própria Central (só neste computador).
          const b = await readBody(req); const prev = CFG.motorNovo; CFG.motorNovo = true; const m = motorNovo(); CFG.motorNovo = prev;
          if (!m) return send(res, 503, { error: "novo agente indisponível" });
          const t0 = Date.now(); const passos = [];
          const resposta = await m.conversar({ sessao: String(b.sessao || "teste"), texto: String(b.texto || ""), aprovar: async () => b.autorizarTudo === true, aoProgresso: (t) => passos.push(t), ...(Array.isArray(b.modelos) ? { modelos: b.modelos } : {}) });
          return send(res, 200, { resposta, passos, segundos: (Date.now() - t0) / 1000 });
        }
        if (p === "/api/whatsapp-dono/motor-novo-janela" && req.method === "POST") { await readBody(req); CFG.motorNovoJanela = true; saveConfig(); return send(res, 200, { motorNovoJanela: !!CFG.motorNovoJanela }); }
        if (p === "/api/whatsapp-dono/motor-novo" && req.method === "POST") { await readBody(req); CFG.motorNovo = true; saveConfig(); return send(res, 200, { ...ponteWa.wa.status(), motorNovo: !!CFG.motorNovo }); }
        if (p === "/api/whatsapp-dono/conectar" && req.method === "POST") {
          const w = ponteWa.wa; if (w.status().estado === "erro") w.desconectar().catch(() => {});
          w.ligar(); for (let i = 0; i < 40 && !w.status().qr && w.status().estado !== "conectado" && w.status().estado !== "erro"; i++) await new Promise(r => setTimeout(r, 500));
          return send(res, 200, w.status());
        }
        if (p === "/api/whatsapp-dono/desconectar" && req.method === "POST") { await ponteWa.wa.desconectar(); return send(res, 200, ponteWa.wa.status()); }
      } catch (e) { return send(res, 400, { error: e.message }); }
      return send(res, 404, { error: "rota desconhecida" });
    }
    if (p === "/api/aprendizado" && req.method === "GET") { const m = motorNovoForcado(); return send(res, 200, m?.aprendizado?.tudo() || { perfil: [], jeitos: [] }); }
    if (p === "/api/aprendizado/esquecer" && req.method === "POST") { const b = await readBody(req); const m = motorNovoForcado(); return send(res, 200, { apagados: m?.aprendizado?.esquecer({ id: String(b.id || ""), texto: String(b.texto || "") }) || 0 }); }
    if (p === "/api/habilidades-agente" && req.method === "GET") { const m = motorNovoForcado(); return send(res, 200, { habilidades: m?.habilidades?.lista(m.desligadas()) || [] }); }
    if (p === "/api/habilidades-agente/instalar" && req.method === "POST") { const b = await readBody(req); const m = motorNovoForcado(); try { return send(res, 200, { instaladas: await m.habilidades.instalar(String(b.origem || "")) }); } catch (e) { return send(res, 400, { error: e.message }); } }
    if (p === "/api/habilidades-agente/remover" && req.method === "POST") { const b = await readBody(req); const m = motorNovoForcado(); return send(res, 200, { ok: !!m?.habilidades?.remover(String(b.id || "")) }); }
    if (p.startsWith("/api/professor/")) {
      const r = p.slice("/api/professor/".length);
      try {
        if (r === "estado" && req.method === "GET") return send(res, 200, professor.progresso());
        if (r.startsWith("som/") && req.method === "GET") { const f = professor.arquivoAudio(r.slice(4)); if (!f || !fs.existsSync(f)) return send(res, 404, { error: "não encontrado" }); res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "private, max-age=86400" }); return fs.createReadStream(f).pipe(res); }
        const b = req.method === "POST" ? await readBody(req) : {};
        if (r === "conversar") return send(res, 200, await professor.conversar({ texto: String(b.texto || ""), situacao: b.situacao, segundos: Number(b.segundos) || 60 }));
        if (r === "audio") { // fala do aluno (gravada no app) → texto → professor
          const dados = Buffer.from(String(b.base64 || ""), "base64"); if (!dados.length || dados.length > 15 * 1048576) return send(res, 400, { error: "áudio inválido" });
          const tmp = path.join(os.tmpdir(), "cda-aluno-" + Date.now() + "." + (String(b.ext || "m4a").replace(/[^a-z0-9]/gi, "") || "m4a"));
          fs.writeFileSync(tmp, dados);
          let texto = ""; try { texto = await transcreverNaNuvem(cloudProvider() || (brand.isOwner() ? ownerCloudProvider("avancado") : null), tmp); } finally { try { fs.rmSync(tmp, { force: true }); } catch {} }
          if (!String(texto || "").trim()) return send(res, 200, { erro: "Não entendi o áudio. Tente falar de novo, mais perto do microfone." });
          if (b.aula) return send(res, 200, { transcricao: texto, aula: await professor.aulaGuiada({ texto, segundos: Math.min(300, Number(b.segundos) || 30) }) });
          return send(res, 200, { transcricao: texto, ...(await professor.conversar({ texto, situacao: b.situacao, segundos: Math.min(300, Number(b.segundos) || 30) })) });
        }
        if (r === "nivelamento") return send(res, 200, await professor.nivelamento({ resposta: String(b.resposta || "") }));
        if (r === "aula-guiada") return send(res, 200, await professor.aulaGuiada({ texto: String(b.texto || ""), comecar: !!b.comecar, segundos: Number(b.segundos) || 60 }));
        if (r === "plano") return send(res, 200, await professor.planoDeEstudos({ refazer: !!b.refazer }));
        if (r === "aula") return send(res, 200, await professor.aulaDoDia({}));
        if (r === "corrigir") return send(res, 200, await professor.corrigirAula({ respostas: String(b.respostas || "") }));
        if (r === "configurar") return send(res, 200, professor.configurar(b));
        return send(res, 404, { error: "rota desconhecida" });
      } catch (e) { return send(res, 500, { error: e.message }); }
    }
    if (p === "/api/consumo" && req.method === "GET") { const m = motorNovoForcado(); return send(res, 200, m?.consumo?.status() || {}); }
    if (p === "/api/consumo/limites" && req.method === "POST") { const b = await readBody(req); const m = motorNovoForcado(); if (!m?.consumo) return send(res, 400, { error: "agente desligado" }); const limpo = {}; for (const k of ["dia", "semana", "mes"]) if (b[k] && typeof b[k] === "object") limpo[k] = { custo: Math.max(0, Number(b[k].custo) || 0), tokens: Math.max(0, Number(b[k].tokens) || 0) }; if (b.aviso_pct) limpo.aviso_pct = Math.min(99, Math.max(10, Number(b.aviso_pct))); if (["economia", "parar"].includes(b.ao_estourar)) limpo.ao_estourar = b.ao_estourar; if (b.precos && typeof b.precos === "object") limpo.precos = b.precos; return send(res, 200, m.consumo.salvarLimites(limpo)); }
    if (p === "/api/missoes" && req.method === "GET") { const m = motorNovoForcado(); return send(res, 200, { missoes: m?.missoes?.lista() || [] }); }
    if (p === "/api/missoes/parar" && req.method === "POST") { const b = await readBody(req); const m = motorNovoForcado(); return send(res, 200, { ok: !!m?.missoes?.parar(String(b.id || "")) }); }
    if (p === "/api/biblioteca" && req.method === "GET") return send(res, 200, { itens: bibListar() });
    if (p === "/api/biblioteca/apagar" && req.method === "POST") {
      const b = await readBody(req);
      const ids = Array.isArray(b.ids) ? b.ids : b.id ? [b.id] : [];
      const apagados = bibApagar(ids);
      return send(res, 200, { ok: true, apagados, itens: bibListar() });
    }
    if (p === "/api/biblioteca/arquivo" && req.method === "GET") {
      const f = bibCaminho(u.searchParams.get("id"), u.searchParams.get("caminho")); if (!f) return send(res, 404, { error: "arquivo não encontrado" });
      const ext = path.extname(f).slice(1).toLowerCase(); const ver = u.searchParams.get("ver") === "1" && BIB_MIME[ext];
      res.writeHead(200, { "content-type": ver ? BIB_MIME[ext] : "application/octet-stream", "content-disposition": `${ver ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(path.basename(f))}`, "cache-control": "no-store", "x-content-type-options": "nosniff", ...(ver && /html/.test(BIB_MIME[ext]) ? { "content-security-policy": "sandbox allow-scripts" } : {}) });
      return fs.createReadStream(f).pipe(res);
    }
    if (p === "/api/bateria" && req.method === "GET") return send(res, 200, { ligada: CFG.bateriaNoturna === true || (CFG.bateriaNoturna !== false && brand.isOwner()), rodando: bateria.rodandoAgora(), ultimo: bateria.ultimo() });
    if (p === "/api/bateria/ligar" && req.method === "POST") { const b = await readBody(req); CFG.bateriaNoturna = !!b.on; saveConfig(); return send(res, 200, { ligada: CFG.bateriaNoturna }); }
    if (p === "/api/bateria/rodar" && req.method === "POST") { bateria.rodar({ motivo: "manual" }).catch((e) => console.log("  bateria: " + e.message)); return send(res, 200, { ok: true, rodando: true }); }
    if (p.startsWith("/api/celular/")) {
      try {
        if (p === "/api/celular/conversa" && req.method === "GET") return send(res, 200, celular.conversa(Number(u.searchParams.get("depois")) || 0));
        if (p === "/api/celular/estado" && req.method === "GET") return send(res, 200, celular.estado());
        // Para o app conversar pelo cérebro da nuvem quando este PC estiver desligado (só com a sessão do celular já autenticada).
        if (p === "/api/celular/biblioteca" && req.method === "GET") return send(res, 200, { itens: celular.biblioteca() });
        if (p === "/api/celular/ideias" && req.method === "GET") return send(res, 200, { ideias: await painelCelular.gerarIdeias(u.searchParams.get("novas") === "1") });
        if (p === "/api/celular/ideias" && req.method === "POST") { const b = await readBody(req); return send(res, 200, { ideias: painelCelular.dispensarIdeia(String(b.dispensar || "")) }); }
        if (p === "/api/celular/metas" && req.method === "GET") return send(res, 200, { metas: painelCelular.listarMetas(), categorias: painelCelular.CATEGORIAS_META });
        if (p === "/api/celular/metas" && req.method === "POST") { const b = await readBody(req); return send(res, 200, { meta: painelCelular.salvarMeta(b), metas: painelCelular.listarMetas() }); }
        if (p === "/api/celular/nuvem" && req.method === "GET") {
          const c = cloudProvider() || ownerCloudProvider("padrao"); if (!c) return send(res, 404, { error: "nuvem indisponível" });
          let contexto = ""; try { contexto = String(motorNovoForcado()?.aprendizado?.contexto?.("") || "").slice(0, 3000); } catch {}
          let nome = ""; try { nome = celular.estado()?.mascote?.nome || ""; } catch {}
          return send(res, 200, { base: c.base, chave: c.key, marca: brand.appName(), nome, contexto, validade: Date.now() + 30 * 86400000 });
        }
        if (p === "/api/celular/arquivo" && req.method === "GET") {
          const f = celular.arquivo(u.searchParams.get("id")); if (!f) return send(res, 404, { error: "arquivo não encontrado" });
          res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(f))}`, "cache-control": "no-store" });
          return fs.createReadStream(f).pipe(res);
        }
        if (req.method === "POST") {
          const b = await readBody(req);
          if (p === "/api/celular/mensagem") return send(res, 200, await celular.enviar(b.texto));
          if (p === "/api/celular/aprovar") return send(res, 200, celular.aprovar(String(b.id || ""), !!b.sim));
          if (p === "/api/celular/parar") return send(res, 200, celular.parar());
          if (p === "/api/celular/limpar") return send(res, 200, celular.limpar());
        }
      } catch (e) { return send(res, 400, { error: e.message }); }
      return send(res, 404, { error: "rota desconhecida" });
    }
    if (p.startsWith("/api/extensao/")) {
      if (remote.isRemote(req)) return send(res, 403, { error: "Só pelo próprio computador." });
      if (p === "/api/extensao/status") return send(res, 200, { ok: true, conectada: extensaoConectada() });
      if (p === "/api/extensao/esperar" && req.method === "GET") {
        EXT.visto = Date.now();
        if (EXT.esperando) { const ant = EXT.esperando; EXT.esperando = null; clearTimeout(ant.timer); try { ant.res.writeHead(204); ant.res.end(); } catch {} }
        if (EXT.fila.length) return send(res, 200, EXT.fila.shift());
        const timer = setTimeout(() => { if (EXT.esperando?.res === res) { EXT.esperando = null; try { res.writeHead(204); res.end(); } catch {} } }, 25000);
        EXT.esperando = { res, timer };
        req.on("close", () => { if (EXT.esperando?.res === res) { clearTimeout(timer); EXT.esperando = null; } });
        return;
      }
      if (p === "/api/extensao/resposta" && req.method === "POST") {
        EXT.visto = Date.now();
        const b = await readBody(req); const pd = EXT.pend.get(String(b.id || ""));
        if (pd) { EXT.pend.delete(String(b.id)); b.ok ? pd.resolve(b.resultado) : pd.reject(new Error(b.erro || "falhou no Chrome")); }
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: "rota desconhecida" });
    }
    if (p === "/api/telegram-dono" || p.startsWith("/api/telegram-dono/")) {
      if (remote.isRemote(req) && req.method !== "GET") return send(res, 403, { error: "Só pelo próprio computador." });
      try {
        if (p === "/api/telegram-dono" && req.method === "GET") return send(res, 200, { ...tgDono.status(), clientes: !!CFG.telegramClientes });
        if (p === "/api/telegram-dono/clientes" && req.method === "POST") { const b = await readBody(req); CFG.telegramClientes = !!b.ligado; saveConfig(); return send(res, 200, { ...tgDono.status(), clientes: !!CFG.telegramClientes }); }
        if (p === "/api/telegram-dono/ligar" && req.method === "POST") { const b = await readBody(req); CFG.telegramProprio = !!b.ligado; saveConfig(); tgDono.ligar(CFG.telegramProprio); return send(res, 200, tgDono.status()); }
        if (p === "/api/telegram-dono/esquecer" && req.method === "POST") { tgDono.esquecerDonos(); return send(res, 200, tgDono.status()); }
      } catch (e) { return send(res, 400, { error: e.message }); }
      return send(res, 404, { error: "rota desconhecida" });
    }
    if (p.startsWith("/api/whatsapp-empresa")) {
      if (remote.isRemote(req) && p !== "/api/whatsapp-empresa/ferramenta" && req.method !== "GET") return send(res, 403, { error: "Só pelo próprio computador." });
      const b = req.method === "POST" ? await readBody(req, 65536) : {};
      try { const r = await waEmpresa.rota(p, req.method, b || {}); if (r) { if (req.method === "POST" && !p.endsWith("/ferramenta")) setTimeout(waEmpresaSincronizarMcp, 100); return send(res, 200, r); } }
      catch (e) { return send(res, 400, { error: e.message }); }
      return send(res, 404, { error: "rota desconhecida" });
    }
    // Versão de cliente sem licença válida: a Central abre, mas o agente não trabalha.
    const LICENSED = ["/api/chat", "/api/openclaw/rpc", "/api/routines"];
    if (LICENSED.includes(p) && req.method === "POST") { const L = brand.licenseState(); if (!L.ok) return send(res, 402, { error: "Sua licença não está ativa. Abra Configurações → Cobrança para assinar ou ativar.", code: "license" }); }
    // Versão de cliente: só o que as telas do cliente usam. O resto (IAs, motor, sistema, plugins, acesso
    // remoto, Claude, administração) nem existe para ele, mesmo que alguém chame direto.
    if (!brand.isOwner()) {
      const feats = brand.clientFeatures();
      const ok = ["/api/status", "/api/healthz", "/api/state", "/api/state/excluir", "/api/voz", "/api/voz/amostra", "/api/chat", "/api/search", "/api/search/web", "/api/page", "/api/save", "/api/remove", "/api/xlsx", "/api/open-folder",
        "/api/brand", "/api/enviar-arquivo", "/api/abrir-chrome", "/api/license/activate", "/api/license/claim", "/api/license/portal", "/api/license/usage", "/api/openclaw/events", "/api/openclaw/rpc", "/api/openclaw/reconnect",
        "/api/update", "/api/browser/live", "/api/browser/input", "/api/browser/extract", "/api/browser/network", "/api/browser/extension-info", "/api/browser/open-extension", "/api/browser/activate-extension", "/api/browser/launch-with-extension", "/api/agent/exec", "/api/vision/som", "/api/rpc/actuator", "/api/skills/bank", "/api/skills/search", "/api/knowledge/search", "/api/audio/transcribe", "/api/agent-skills", "/api/seguranca", "/api/conectores", "/api/modo-visivel", "/api/skills/register", "/api/orchestrator/run", "/api/orchestrator/hitl", "/api/orchestrator/routing", "/api/orchestrator/telemetry", "/api/image/generate", "/api/email", "/api/overlay/show", "/api/overlay/hide", "/api/restart", "/api/startup", "/api/system", "/api/motor"].includes(p)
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
      if (!owner) return send(res, 200, { ok: true, version: VERSION, update: updater.status(), web: true, nuvem: NUVEM, motorNovoJanela: !!CFG.motorNovoJanela, filesDir: NUVEM ? "" : FILES_DIR, owner, features: brand.clientFeatures(), tiers: brand.tiers(), cloud: !!cloudProvider(), providers: [], openclaw: { state: ocPublic().state, enabled: true, detail: OC.state === "error" ? String(OC.detail || "").replace(/OpenClaw/gi, "o agente").replace(/Conta → [^.]*\.?/g, "").slice(0, 200) : "" }, motor: clientMotor(ms), remote: brand.clientFeatures().includes("remoto") ? { ...remote.status(), here: remote.isRemote(req) } : undefined });
      return send(res, 200, { ok: true, version: VERSION, web: true, filesDir: FILES_DIR, owner, motorNovoJanela: !!CFG.motorNovoJanela, tiers: brand.tiers(), cloud: !!cloudProvider(), providers: CFG.order.map(id => publicProvider(CFG.providers.find(x => x.id === id))).filter(Boolean), openclaw: { ...ocPublic(), enabled: CFG.openclaw.enabled, hasToken: !!(CFG.openclaw.token) }, motor: motorPub, remote: { ...remote.status(), here: remote.isRemote(req) } });
    }
    if (p === "/api/update") {
      if (req.method === "GET") return send(res, 200, updater.status());
      const b = await readBody(req).catch(() => ({}));
      try { return send(res, 200, b.action === "apply" ? updater.apply() : await updater.check()); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === "/api/suporte") {
      if (req.method === "GET") return send(res, 200, support.status());
      const b = await readBody(req).catch(() => ({}));
      if (remote.isRemote(req) && ["ativar", "desativar", "criar-equipe", "novo-vinculo", "sair-equipe", "teste-local", "senha-portal", "encerrar", "bloqueio-ligar", "bloqueio-desligar"].includes(b.acao)) return send(res, 400, { error: "Faça isso no próprio computador." });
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
    // Tarefas excluídas ("lápides"): ficam guardadas no PC para que nenhuma janela (app, navegador, celular) com a lista
    // antiga traga de volta o que o dono apagou.
    if (p === "/api/state" && req.method === "GET") { const st = Object.fromEntries(STATE_KEYS.map(k => [k, readState(k)])); const exc = readState("excluidas") || {}; if (Array.isArray(st.tasks)) st.tasks = st.tasks.filter(t => !(t && exc[t.id] && !(t.id === "whatsapp" && (t.updated || 0) > exc[t.id]))); st.excluidas = exc; return send(res, 200, st); }
    if (p === "/api/state/excluir" && req.method === "POST") {
      const b = await readBody(req);
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter(x => x && x.length < 80).slice(0, 2000);
      if (!ids.length) return send(res, 400, { error: "nada para excluir" });
      const exc = readState("excluidas") || {}; const agora = Date.now();
      for (const id of ids) exc[id] = agora;
      const ord = Object.entries(exc).sort((a, c) => c[1] - a[1]).slice(0, 3000); writeState("excluidas", Object.fromEntries(ord));
      const tasks = readState("tasks"); if (Array.isArray(tasks)) writeState("tasks", tasks.filter(t => !(t && ids.includes(String(t.id)))));
      ocBroadcast({ type: "state", key: "tasks", from: String(b.from || "") });
      return send(res, 200, { ok: true, excluidas: ids.length });
    }
    if (p === "/api/state" && req.method === "POST") {
      const b = await readBody(req);
      if (!STATE_KEYS.includes(b.key)) return send(res, 400, { error: "chave inválida" });
      let valor = b.value ?? null;
      if (b.key === "tasks" && Array.isArray(valor)) { const exc = readState("excluidas") || {}; valor = valor.filter(t => !(t && exc[t.id] && !(t.id === "whatsapp" && (t.updated || 0) > exc[t.id]))); }
      writeState(b.key, valor);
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
    if (p === "/api/browser/extract" && req.method === "GET") {
      try { return send(res, 200, await live.extractDom()); }
      catch (e) { return send(res, 400, { ok: false, error: e.message }); }
    }
    if (p === "/api/browser/network" && req.method === "GET") {
      try { return send(res, 200, { ok: true, requests: live.getNetworkLog() }); }
      catch (e) { return send(res, 400, { ok: false, error: e.message }); }
    }
    if (p === "/api/agent/exec" && req.method === "POST") {
      const b = await readBody(req);
      if (!b.codigo && !b.code) return send(res, 400, { ok: false, error: "Informe o código a executar." });
      try {
        const resultado = await executarComAutoCorrecao({
          codigo: String(b.codigo || b.code),
          linguagem: String(b.linguagem || "python"),
          tarefa: String(b.tarefa || ""),
          args: Array.isArray(b.args) ? b.args.map(String) : [],
          maxTentativas: Math.max(1, Math.min(5, Number(b.maxTentativas) || 3)),
          timeout: Math.max(5000, Math.min(180000, Number(b.timeout) || 45000)),
          baseDir: DATA,
          chatFn: chat,
          skillBank,
          useDocker: !!b.useDocker,
        });
        if (resultado.ok && resultado.skillSaved) syncKnowledgeSoon();
        return send(res, resultado.blocked ? 403 : (resultado.ok ? 200 : 422), resultado);
      } catch (e) {
        return send(res, 500, { ok: false, error: e.message });
      }
    }
    if (p === "/api/vision/som" && req.method === "POST") {
      if (process.platform !== "win32") return send(res, 400, { ok: false, error: "Visão Set-of-Mark desktop disponível apenas no Windows." });
      const b = await readBody(req);
      const ferrDir = path.join(DATA, "motor", "casa", ".central", "workspace", "ferramentas");
      const somPs = path.join(ferrDir, "visao-som.ps1");
      try { motor.ensureTools?.(); } catch {}
      if (!fs.existsSync(somPs)) return send(res, 404, { ok: false, error: "Ferramenta visao-som.ps1 ainda não sincronizada. Inicie o motor primeiro." });
      const psRes = await new Promise((resolve) => execFile("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", somPs], { timeout: 60000, windowsHide: true, maxBuffer: 4 * 1048576 }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout || ""), stderr: String(stderr || "") })));
      if (!psRes.ok) return send(res, 500, { ok: false, error: psRes.stderr || "Falha ao capturar Set-of-Mark." });
      const printsDir = path.join(os.homedir(), "Pictures", "Prints da Central");
      const imgPath = path.join(printsDir, "print_som.png");
      const mapPath = path.join(printsDir, "som-mapa.json");
      let somMapa = {};
      let base64 = "";
      try { somMapa = JSON.parse(fs.readFileSync(mapPath, "utf8").replace(/^\uFEFF/, "")); } catch {}
      try { base64 = fs.readFileSync(imgPath).toString("base64"); } catch {}
      let decisao = null;
      if (b.objetivo && base64) {
        decisao = await invocarCerebroDoAgente([], base64, {
          somMapa,
          objetivo: String(b.objetivo),
          geminiKey: CFG.providers.find(x => x.id === "gemini")?.key || process.env.GEMINI_API_KEY || "",
          chatFn: chat,
          detector: rpcDetector,
        });
      }
      return send(res, 200, {
        ok: true,
        boxes: Object.keys(somMapa).length,
        somMapa,
        imagemPath: imgPath,
        ...(b.includeImage && base64 ? { base64 } : {}),
        ...(decisao ? { decisao } : {}),
      });
    }
    if (p === "/api/rpc/actuator" && req.method === "POST") {
      if (process.platform !== "win32") return send(res, 400, { ok: false, error: "Atuador Windows disponível apenas no Windows." });
      const b = await readBody(req);
      const check = validarComandoRpcAtuador(b, rpcDetector);
      if (!check.ok) return send(res, check.loopDetected ? 429 : 400, { ok: false, error: check.motivo, loopDetected: !!check.loopDetected });
      const ferrDir = path.join(DATA, "motor", "casa", ".central", "workspace", "ferramentas");
      const atuadorPs = path.join(ferrDir, "atuador-windows.ps1");
      try { motor.ensureTools?.(); } catch {}
      if (!fs.existsSync(atuadorPs)) return send(res, 404, { ok: false, error: "Ferramenta atuador-windows.ps1 ainda não sincronizada. Inicie o motor primeiro." });
      const c = check.comando;
      const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", atuadorPs, "-Acao", c.acao];
      if (c.caixa != null && !Number.isNaN(c.caixa)) args.push("-Caixa", String(c.caixa));
      if (c.x != null && !Number.isNaN(c.x)) args.push("-X", String(c.x));
      if (c.y != null && !Number.isNaN(c.y)) args.push("-Y", String(c.y));
      if (c.texto) args.push("-Texto", c.texto);
      if (c.janela) args.push("-Janela", c.janela);
      if (c.delta) args.push("-Delta", String(c.delta));
      const psRes = await new Promise((resolve) => execFile("powershell", args, { timeout: 30000, windowsHide: true, maxBuffer: 2 * 1048576 }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout || ""), stderr: String(stderr || "") })));
      return send(res, psRes.ok ? 200 : 500, { ok: psRes.ok, comando: c, stdout: psRes.stdout.trim(), stderr: psRes.stderr.trim() });
    }
    if (p === "/api/skills/bank" && req.method === "GET") {
      return send(res, 200, { ok: true, skills: skillBank.listar() });
    }
    if (p === "/api/skills/search" && req.method === "POST") {
      const b = await readBody(req);
      const query = String(b.query || b.tarefa || "");
      const hits = await skillBank.buscar(query, Number(b.topK) || 3, b.minScore ?? 0.25);
      const ragContext = await skillBank.construirContextoRag(query);
      return send(res, 200, { ok: true, hits, ragContext });
    }
    if (p === "/api/knowledge/search" && req.method === "POST") {
      const b = await readBody(req);
      if (b.sync || b.forceSync) await bancoVetorial.sincronizar({ force: !!(b.force || b.forceSync) });
      const query = String(b.query || b.tarefa || "").trim();
      const rag = query
        ? await bancoVetorial.construirContextoRag(query, { topK: Number(b.topK) || 6, minScore: b.minScore ?? 0.2, maxChars: Number(b.maxChars) || 5500 })
        : { text: "", hits: [], elapsedMs: 0 };
      return send(res, 200, { ok: true, ...rag, stats: bancoVetorial.stats() });
    }
    if (p === "/api/audio/transcribe" && req.method === "POST") {
      const b = await readBody(req);
      if (!b.contentBase64) return send(res, 400, { ok: false, error: "áudio ausente" });
      const buf = Buffer.from(String(b.contentBase64), "base64");
      const tr = await transcribeAudioBuffer(b.filename || "audio.wav", buf);
      return send(res, 200, { ok: true, text: tr.text, method: tr.method, ...(tr.motivo ? { motivo: tr.motivo } : {}) });
    }
    if (p === "/api/skills/register" && req.method === "POST") {
      const b = await readBody(req);
      const saved = await skillBank.salvar({
        task: String(b.task || b.tarefa || ""),
        description: String(b.description || b.descricao || ""),
        code: String(b.code || b.codigo || ""),
        linguagem: String(b.linguagem || "python"),
        params: Array.isArray(b.params) ? b.params.map(String) : [],
      });
      if (!saved) return send(res, 400, { ok: false, error: "Informe tarefa e código válidos." });
      syncKnowledgeSoon();
      return send(res, 200, { ok: true, skill: saved });
    }
    if (p === "/api/search/web" && req.method === "POST") {
      const b = await readBody(req);
      try {
        const result = await executarWebSearchAdapter({
          query: String(b.query || ""),
          search_recency_filter: String(b.search_recency_filter || "month"),
          limit: Number(b.limit) || 5
        });
        return send(res, 200, { ok: true, ...result });
      } catch (e) {
        return send(res, e.status || 500, { ok: false, error: e.message });
      }
    }
    if (p === "/api/orchestrator/routing" && req.method === "GET") {
      const routes = Object.keys(MODEL_ROUTING_MATRIX).map((k) => rotearModeloPorFuncao(k));
      return send(res, 200, { ok: true, routes });
    }
    if (p === "/api/orchestrator/run" && req.method === "POST") {
      const b = await readBody(req);
      const subtasks = Array.isArray(b.subtasks) ? b.subtasks : [];
      const result = await orquestrador.executarPlanoParalelo({
        subtasks,
        consolidateFileName: String(b.consolidateFileName || "")
      });
      return send(res, result.status === "PAUSED_FOR_HUMAN_APPROVAL" ? 202 : (result.ok ? 200 : 500), result);
    }
    if (p === "/api/orchestrator/hitl") {
      if (req.method === "GET") {
        return send(res, 200, { ok: true, pending: hitlManager.listarPendentes() });
      }
      if (req.method === "POST") {
        const b = await readBody(req);
        const resolved = hitlManager.resolverAprovacao(String(b.approvalId || ""), b.approved !== false);
        if (!resolved) return send(res, 404, { ok: false, error: "Aprovação HITL não encontrada." });
        return send(res, 200, { ok: true, approval: resolved });
      }
    }
    if (p === "/api/orchestrator/telemetry" && req.method === "GET") {
      const tracePath = path.join(DATA, "dados", "telemetry-traces.jsonl");
      let traces = [];
      try {
        if (fs.existsSync(tracePath)) {
          traces = fs.readFileSync(tracePath, "utf8").trim().split(/\r?\n/).filter(Boolean).slice(-50).map((l) => JSON.parse(l));
        }
      } catch {}
      return send(res, 200, { ok: true, count: traces.length, traces });
    }
    if (p === "/api/image/generate" && req.method === "POST") {
      const b = await readBody(req);
      const prompt = String(b.prompt || "").trim();
      if (!prompt) return send(res, 400, { ok: false, error: "Informe o prompt da imagem." });
      const rawName = path.basename(String(b.arquivo || `imagem_${Date.now()}.png`)).replace(/[^a-zA-Z0-9._-]/g, "_");
      const taskSeg = String(b.task || "gerador-imagens");
      const geminiKey = CFG.providers.find(x => x.id === "gemini")?.key || process.env.GEMINI_API_KEY || "";
      const openaiKey = process.env.OPENAI_API_KEY || "";
      const MIME_TO_EXT = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "image/bmp": ".bmp" };
      const alignExt = (name, mime) => {
        const wantExt = MIME_TO_EXT[mime] || ".png";
        const curExt = path.extname(name).toLowerCase();
        if (mime === "image/jpeg" && (curExt === ".jpg" || curExt === ".jpeg")) return name;
        if (curExt === wantExt) return name;
        return name.replace(/\.[^.]+$/, "") + wantExt;
      };

      // 1) Tenta OpenAI Images / DALL-E se chave disponivel
      if (openaiKey) {
        try {
          const r = await fetchT("https://api.openai.com/v1/images/generations", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${openaiKey}` },
            body: JSON.stringify({ model: "gpt-image-1", prompt, size: "1024x1024" })
          }, 30000);
          if (r.ok) {
            const j = await r.json();
            const b64 = j?.data?.[0]?.b64_json;
            if (b64) {
              const buf = Buffer.from(b64, "base64");
              const realMime = detectImageMime(buf);
              if (realMime) {
                const fname = alignExt(rawName, realMime);
                const full = saveFile(taskSeg, fname, buf);
                return send(res, 200, { ok: true, provider: "openai", arquivo: fname, full, mime: realMime, dataUrl: `data:${realMime};base64,${buf.toString("base64")}` });
              }
            }
          }
        } catch {}
      }

      // 2) Tenta gerador gratuito Pollinations (quando online) com validacao de bytes reais da imagem
      try {
        const imgUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=1024&height=1024&nologo=true`;
        const r = await fetchT(imgUrl, { headers: { "user-agent": UA } }, 18000);
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer());
          const realMime = detectImageMime(buf);
          if (realMime && buf.length > 512) {
            const fname = alignExt(rawName, realMime);
            const full = saveFile(taskSeg, fname, buf);
            return send(res, 200, { ok: true, provider: "pollinations", arquivo: fname, full, mime: realMime, dataUrl: `data:${realMime};base64,${buf.toString("base64")}` });
          }
        }
      } catch {}

      // 3) Fallback local deterministico: gera ilustracao vetorial SVG de alta definicao (sem depender de internet)
      const svgName = rawName.replace(/\.[^.]+$/, "") + ".svg";
      const safeTitle = prompt.slice(0, 72).replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]));
      const h1 = crypto.createHash("md5").update(prompt).digest("hex");
      const hue = parseInt(h1.slice(0, 2), 16) % 360;
      const hue2 = (hue + 55) % 360;
      const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 640" width="1024" height="640">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="hsl(${hue},48%,14%)"/>
      <stop offset="100%" stop-color="hsl(${hue2},55%,24%)"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="45%" r="55%">
      <stop offset="0%" stop-color="hsl(${hue},85%,62%)" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="hsl(${hue},85%,62%)" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1024" height="640" fill="url(#bg)"/>
  <circle cx="512" cy="285" r="280" fill="url(#glow)"/>
  <rect x="84" y="84" width="856" height="472" rx="28" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
  <circle cx="240" cy="260" r="88" fill="hsl(${hue},78%,58%)" opacity="0.82"/>
  <rect x="370" y="190" width="460" height="24" rx="12" fill="rgba(255,255,255,0.9)"/>
  <rect x="370" y="236" width="340" height="16" rx="8" fill="rgba(255,255,255,0.55)"/>
  <rect x="370" y="272" width="390" height="16" rx="8" fill="rgba(255,255,255,0.38)"/>
  <text x="512" y="470" text-anchor="middle" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="28" font-weight="700">${safeTitle}</text>
  <text x="512" y="512" text-anchor="middle" fill="rgba(255,255,255,0.72)" font-family="Segoe UI, Arial, sans-serif" font-size="18">Arte Gerada · Central de Agentes (${geminiKey ? "Multimodal" : "Vetor SVG"})</text>
</svg>`;
      const full = saveFile(taskSeg, svgName, svg);
      return send(res, 200, { ok: true, provider: "local-svg", arquivo: svgName, full, mime: "image/svg+xml", svgContent: svg, dataUrl: `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}` });
    }
    if (p === "/api/email" && req.method === "POST") {
      const b = await readBody(req);
      const acao = String(b.acao || "listar").toLowerCase();
      const mailboxPath = path.join(DATA, "dados", "emails-local.json");
      const readBox = () => {
        try {
          if (fs.existsSync(mailboxPath)) return JSON.parse(fs.readFileSync(mailboxPath, "utf8"));
        } catch {}
        return {
          inbox: [
            { id: "mail_01", de: "financeiro@cliente.com.br", assunto: "Dúvida sobre proposta comercial", data: new Date().toISOString(), corpo: "Olá, poderiam confirmar o prazo de entrega e condições?" }
          ],
          sent: []
        };
      };
      const writeBox = (box) => {
        fs.mkdirSync(path.dirname(mailboxPath), { recursive: true });
        fs.writeFileSync(mailboxPath, JSON.stringify(box, null, 2), "utf8");
      };

      if (acao === "listar" || acao === "ler") {
        // Tenta ler Outlook local no Windows se disponivel; senao retorna caixa local persistente
        if (process.platform === "win32" && b.usarOutlook !== false) {
          const psScript = `
            try {
              $ol = New-Object -ComObject Outlook.Application -ErrorAction Stop
              $ns = $ol.GetNamespace("MAPI")
              $inbox = $ns.GetDefaultFolder(6)
              $items = $inbox.Items
              $items.Sort("[ReceivedTime]", $true)
              $out = @()
              $count = 0
              foreach ($m in $items) {
                if ($count -ge 10) { break }
                $out += @{ id = [string]$m.EntryID; de = [string]$m.SenderEmailAddress; assunto = [string]$m.Subject; data = ([datetime]$m.ReceivedTime).ToString("o"); corpo = ([string]$m.Body).Substring(0, [Math]::Min(600, ([string]$m.Body).Length)) }
                $count++
              }
              $out | ConvertTo-Json -Depth 3 -Compress
            } catch { Write-Output "OUTLOOK_UNAVAILABLE" }
          `;
          const olOut = await new Promise((resolve) => {
            execFile("powershell.exe", ["-NoProfile", "-Command", psScript], { timeout: 8000, windowsHide: true }, (err, stdout) => {
              resolve(err ? "" : String(stdout || "").trim());
            });
          });
          if (olOut && olOut !== "OUTLOOK_UNAVAILABLE" && /^[\[{]/.test(olOut)) {
            try {
              const parsed = JSON.parse(olOut);
              const list = Array.isArray(parsed) ? parsed : [parsed];
              if (acao === "ler" && b.id) {
                const found = list.find(x => x.id === b.id);
                if (found) return send(res, 200, { ok: true, origem: "outlook", email: found });
              }
              return send(res, 200, { ok: true, origem: "outlook", inbox: list });
            } catch {}
          }
        }
        const box = readBox();
        if (acao === "ler" && b.id) {
          const found = box.inbox.find(x => x.id === b.id) || box.sent.find(x => x.id === b.id);
          return send(res, found ? 200 : 404, found ? { ok: true, origem: "local", email: found } : { ok: false, error: "E-mail não encontrado." });
        }
        return send(res, 200, { ok: true, origem: "local", inbox: box.inbox, sentCount: box.sent.length });
      }

      if (acao === "enviar" || acao === "responder") {
        const para = String(b.para || "").trim();
        const assunto = String(b.assunto || (acao === "responder" ? "Re: Resposta automática" : "")).trim();
        const corpo = String(b.corpo || "").trim();
        if (!para || !corpo) return send(res, 400, { ok: false, error: "Informe destinatário ('para') e 'corpo' do e-mail." });

        const hitl = verificarInterrupcaoHITL({
          actionName: "send_email",
          instruction: `${acao} e-mail para ${para}: ${assunto}`,
          args: { para, assunto },
          approved: !!b.autorizadoPeloDono
        });
        if (hitl.interrupted) {
          return send(res, 202, { ok: false, status: "PAUSED_FOR_HUMAN_APPROVAL", hitl });
        }

        // Tenta enviar pelo Outlook desktop no Windows se disponivel e autorizado pelo dono
        let sentVia = "local-outbox";
        if (process.platform === "win32" && b.usarOutlook !== false) {
          const psSend = `
            try {
              $ol = New-Object -ComObject Outlook.Application -ErrorAction Stop
              $mail = $ol.CreateItem(0)
              $mail.To = ${JSON.stringify(para)}
              $mail.Subject = ${JSON.stringify(assunto)}
              $mail.Body = ${JSON.stringify(corpo)}
              $mail.Send()
              Write-Output "OUTLOOK_SENT"
            } catch { Write-Output "OUTLOOK_UNAVAILABLE" }
          `;
          const resOl = await new Promise((resolve) => {
            execFile("powershell.exe", ["-NoProfile", "-Command", psSend], { timeout: 10000, windowsHide: true }, (err, stdout) => {
              resolve(err ? "" : String(stdout || "").trim());
            });
          });
          if (resOl.includes("OUTLOOK_SENT")) sentVia = "outlook";
        }

        const box = readBox();
        const msgRecord = { id: `sent_${Date.now()}`, para, assunto, corpo, emRespostaA: b.id || null, enviadoEm: new Date().toISOString(), via: sentVia };
        box.sent.unshift(msgRecord);
        writeBox(box);
        return send(res, 200, { ok: true, status: "SENT", via: sentVia, message: msgRecord });
      }

      return send(res, 400, { ok: false, error: `Ação de e-mail desconhecida: ${acao}` });
    }
    if (p === "/api/browser/extension-info" && req.method === "GET") {
      if (remote.isRemote(req)) return send(res, 403, { error: "O pareamento da extensão só pode ser feito no próprio computador." });
      const extDir = path.join(DIR, "extensao-chrome");
      const secretPath = path.join(DATA, "motor", "casa", ".central", "credentials", "browser-extension-relay.secret");
      let secret = "";
      try { secret = fs.readFileSync(secretPath, "utf8").trim(); } catch {}
      const relayPort = Number(process.env.CDA_MOTOR_PORT || 18790);
      const pairingString = secret ? `ws://127.0.0.1:${relayPort}/browser/extension?gateway=${encodeURIComponent("ws://127.0.0.1:" + relayPort)}#${secret}` : "";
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
        const r = b.routine || {}; const clean = { id: r.id || crypto.randomBytes(5).toString("hex"), name: String(r.name || "Rotina").slice(0, 80), text: String(r.text || "").slice(0, 4000), time: /^\d{2}:\d{2}$/.test(r.time) ? r.time : "08:00", days: (Array.isArray(r.days) ? r.days : [1, 2, 3, 4, 5]).map(Number).filter(d => d >= 0 && d <= 6), on: r.on !== false,
          // gatilho: confere a cada N minutos (dentro da janela de horário) e só avisa quando a condição acontece
          ...(Number(r.intervalo) >= 5 ? { tipo: "gatilho", intervalo: Math.min(1440, Math.round(Number(r.intervalo))), janela: /^\d{2}:\d{2}-\d{2}:\d{2}$/.test(r.janela || "") ? r.janela : "07:00-20:00", condicao: String(r.condicao || "").slice(0, 600), acao: String(r.acao || "").slice(0, 1500) } : { tipo: r.tipo === "avancada" ? "avancada" : "agendamento", intervalo: undefined }) };
        if (clean.tipo === "gatilho" && clean.condicao) clean.text = `GATILHO — confira agora se aconteceu: ${clean.condicao}\nSe NÃO aconteceu nada novo desde a última conferência, responda exatamente NO_REPLY (não avise o dono).\nSe aconteceu: ${clean.acao || "avise o dono com um resumo curto"}. Ações de enviar, publicar, pagar ou apagar continuam pedindo o SIM do dono.`;
        if (!clean.text.trim()) return send(res, 400, { error: "Escreva o que o agente deve fazer." });
        const i = CFG.routines.findIndex(x => x.id === clean.id); if (i >= 0) CFG.routines[i] = { ...CFG.routines[i], ...clean }; else CFG.routines.push(clean);
        saveConfig(); return send(res, 200, { list: routinePublic() });
      }
      if (b.action === "delete") { CFG.routines = CFG.routines.filter(x => x.id !== b.id); saveConfig(); return send(res, 200, { list: routinePublic() }); }
      if (b.action === "toggle") { const r = CFG.routines.find(x => x.id === b.id); if (r) { r.on = !!b.on; saveConfig(); } return send(res, 200, { list: routinePublic() }); }
      if (b.action === "run") { const r = CFG.routines.find(x => x.id === b.id); if (!r) return send(res, 404, { error: "rotina não encontrada" }); runRoutine(r, true); return send(res, 200, { list: routinePublic() }); }
      if (b.action === "result") {
        const r = CFG.routines.find(x => x.id === b.id);
        if (r?.script && r.lastOutput && !/^erro/.test(r.lastStatus || "")) return send(res, 200, { text: "```\n" + r.lastOutput.slice(-3000) + "\n```" });
        if (!r?.script && r?.lastOutput && motorCentral?.temSessao(r.sessionKey || "")) return send(res, 200, { text: r.lastOutput.slice(-3000) });
        if (!r?.sessionKey) return send(res, 200, { text: r?.lastOutput ? "```\n" + r.lastOutput.slice(-3000) + "\n```" : "" });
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
      syncProviderEnv(CFG);
      return send(res, 200, { ok: true });
    }
    if (p === "/api/test" && req.method === "POST") {
      const b = await readBody(req); const pr = CFG.providers.find(x => x.id === b.id);
      if (!pr) return send(res, 404, { error: "provedor desconhecido" });
      if (pr.id === "tavily") {
        if (!pr.key) return send(res, 200, { ok: false, error: "Cole a chave da Tavily e clique em Salvar antes de testar." });
        try {
          const r = await executarWebSearchAdapter({ query: "Central de Agentes", maxResults: 1, env: { PERPLEXITY_API_KEY: "", TAVILY_API_KEY: pr.key } });
          return send(res, 200, { ok: true, reply: `Busca Tavily ativa (${(r.results || []).length} resultado)` });
        } catch (e) {
          return send(res, 200, { ok: false, error: e.message });
        }
      }
      try { const r = await callProvider(pr, { messages: [{ role: "user", content: "Responda só: ok" }] }); return send(res, 200, { ok: true, reply: r.message.content.slice(0, 80) }); }
      catch (e) {
        let msg = e.message;
        if (pr.id === "ollama" && / 401 /.test(msg)) msg = "Esse modelo roda na nuvem do Ollama: abra o app do Ollama no PC e entre na sua conta (é grátis). Depois clique em Testar de novo.";
        else if (pr.id === "ollama" && /fetch failed|ECONNREFUSED/i.test(msg)) msg = "O Ollama não está aberto neste PC. Abra o app do Ollama e tente de novo.";
        else if (isNoCreditsOrAuthError(msg, e.status)) {
          pr.enabled = false;
          saveConfig();
          syncProviderEnv(CFG);
          setTimeout(() => motor.action("keysChanged").catch(() => {}), 200);
          const motivo = /no credits|insufficient_quota|credit balance|billing/i.test(msg)
            ? `Esta chave está sem créditos na conta do provedor (${pr.name}).`
            : `Chave recusada ou sem autorização em ${pr.name}.`;
          return send(res, 200, {
            ok: false,
            disabled: true,
            error: `${motivo} Desativei este conector automaticamente para não atrasar o agente — as outras IAs configuradas assumem o lugar dele sozinhas.`,
            raw: msg,
          });
        }
        return send(res, 200, { ok: false, error: msg });
      }
    }
    if (p === "/api/models" && req.method === "POST") {
      const b = await readBody(req); const pr = CFG.providers.find(x => x.id === b.id);
      if (!pr) return send(res, 404, { error: "provedor desconhecido" });
      if (pr.id === "anthropic") return send(res, 200, { ok: true, models: ["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] });
      if (pr.id === "perplexity") return send(res, 200, { ok: true, models: ["sonar-pro", "sonar", "sonar-reasoning-pro", "sonar-reasoning", "sonar-deep-research"] });
      if (pr.id === "tavily") return send(res, 200, { ok: true, models: ["search-advanced", "search-basic"] });
      const MODEL_FALLBACKS = {
        openai: ["gpt-6-astra", "gpt-4.1", "gpt-4.1-mini", "gpt-4o", "o3-mini"],
        deepseek: ["deepseek-chat", "deepseek-reasoner", "deepseek-v4.1-flash"],
        xai: ["grok-3", "grok-3-mini", "grok-2-vision-1212"],
      };
      try {
        const headers = pr.key ? { authorization: "Bearer " + pr.key } : {};
        const r = await fetchT(pr.base.replace(/\/+$/, "") + "/models", { headers }, 20000);
        const j = await r.json().catch(() => null);
        if (!r.ok) {
          if (MODEL_FALLBACKS[pr.id]) return send(res, 200, { ok: true, models: MODEL_FALLBACKS[pr.id] });
          return send(res, 200, { ok: false, error: `${pr.name}: ${r.status} ${(j && (j.error?.message || j.message)) || ""}`.trim() });
        }
        const arr = Array.isArray(j) ? j : (j?.data || j?.models || []);
        const chatLike = (m) => !m.type || /chat|language|text/i.test(m.type);
        const ids = [...new Set(arr.filter(m => typeof m === "string" || chatLike(m)).map(m => typeof m === "string" ? m : (m.id || m.name)).filter(Boolean).map(x => String(x).replace(/^models\//, "")))].sort().slice(0, 500);
        if (pr.id === "ollama") for (const c of ["gpt-oss:120b-cloud", "minimax-m3:cloud", "glm-5.2:cloud", "deepseek-v4-flash:cloud", "kimi-k3:cloud", "inkling-2-small:cloud"]) if (!ids.includes(c)) ids.unshift(c);
        return send(res, 200, { ok: true, models: ids });
      } catch (e) {
        if (MODEL_FALLBACKS[pr.id]) return send(res, 200, { ok: true, models: MODEL_FALLBACKS[pr.id] });
        return send(res, 200, { ok: false, error: e.message });
      }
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
        // Portal de cobrança da Stripe: o cliente vê e baixa as faturas, troca o cartão ou cancela a assinatura.
        if (p === "/api/license/portal") {
          const srv = brand.licenseServer();
          if (!srv) return send(res, 400, { error: "Portal de cobrança indisponível. Fale com o suporte." });
          const L = brand.licenseState() || {};
          const base = srv.replace(/\/+$/, "");
          const fallback = base + "/cobranca" + (L.email ? "?email=" + encodeURIComponent(L.email) : "");
          // Entrada direta no portal (sem pedir e-mail); se o servidor não puder, cai na tela de login da Stripe.
          try {
            const r = await fetch(base + "/portal", { method: "POST", headers: { authorization: "Bearer " + brand.supportBearer() }, signal: AbortSignal.timeout(15000) });
            const j = await r.json().catch(() => ({}));
            if (r.ok && j.url) return send(res, 200, { url: j.url, modo: j.modo || "" });
          } catch {}
          return send(res, 200, { url: fallback, modo: "login" });
        }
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
    if (p === "/api/save" && req.method === "POST") { const b = await readBody(req); const full = saveFile(b.task, b.path, String(b.content ?? "")); if (/\.(md|txt|csv|json|html?)$/i.test(String(b.path || ""))) syncKnowledgeSoon(); return send(res, 200, { ok: true, full }); }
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
        // Caixa de entrada: clientes da API oficial (WhatsApp/Instagram) + conversas do WhatsApp da empresa, por data.
        "GET /api/business": () => { let wae = []; try { if (waEmpresa.status().ligado) wae = waEmpresa.caixa(80); } catch {} return { ...B.status(), inbox: [...B.inbox(), ...wae].sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0)), knowledge: B.knowledge.list() }; },
        "POST /api/business/config": () => { B.setConfig(b); syncKnowledgeSoon(); return B.status(); },
        "POST /api/business/tunnel": () => b.on ? B.startTunnel() : (B.stopTunnel(), B.status()),
        "POST /api/business/register": () => B.registerWebhooks(),
        "POST /api/business/test": () => B.test(),
        "GET /api/business/conv": () => { const id = u.searchParams.get("id") || ""; return id.startsWith("wae:") ? waEmpresa.conversaCaixa(id) : B.getConv(id); },
        "POST /api/business/reply": () => String(b.id || "").startsWith("wae:") ? waEmpresa.responderCaixa(b.id, b.text) : B.humanReply(b.id, b.text),
        "POST /api/business/takeover": () => String(b.id || "").startsWith("wae:") ? waEmpresa.resumoDe(String(b.id).slice(4)) : B.takeover(b.id, b.on),
        "GET /api/business/knowledge": () => B.knowledge.list(),
        "POST /api/business/knowledge/upload": async () => {
          if (!b.filename || !b.contentBase64) throw new Error("arquivo ou conteúdo ausente");
          const buf = Buffer.from(b.contentBase64, "base64");
          let preText = "";
          if (AUDIO_EXT_RE.test(b.filename)) {
            const tr = await transcribeAudioBuffer(b.filename, buf);
            preText = tr.text || "";
          }
          const r = B.knowledge.add(b.filename, buf, preText);
          syncKnowledgeSoon();
          return r;
        },
        "POST /api/business/knowledge/delete": () => {
          if (!b.filename) throw new Error("nome do arquivo ausente");
          const r = B.knowledge.delete(b.filename);
          syncKnowledgeSoon();
          return r;
        },
        "POST /api/business/knowledge/ask": () => {
          if (!b.query) throw new Error("pergunta vazia");
          return B.knowledge.ask(b.query, b.provider);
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
    // Abre o Chrome do dono pela própria Central (processo independente): aberto por um comando do agente, ele é
    // fechado junto quando o comando termina. Só deste computador.
    if (p === "/api/abrir-chrome" && req.method === "POST") {
      const ip = String(req.socket.remoteAddress || "");
      const local = /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip) && !req.headers["cf-connecting-ip"] && !req.headers["x-forwarded-for"];
      if (!local) return send(res, 403, { error: "Só neste computador." });
      const b = await readBody(req);
      const url = /^https?:\/\//i.test(String(b.url || "")) ? String(b.url) : "";
      const cands = process.platform === "win32" ? [path.join(process.env.ProgramFiles || "", "Google", "Chrome", "Application", "chrome.exe"), path.join(process.env["ProgramFiles(x86)"] || "", "Google", "Chrome", "Application", "chrome.exe"), path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe")] : [];
      const exe = cands.find(x => { try { return fs.existsSync(x); } catch { return false; } });
      if (!exe) return send(res, 404, { error: "O Google Chrome não está instalado neste computador." });
      // Com vários perfis o Chrome abre na tela "Quem está usando o Chrome?" e nenhum perfil liga (nem a extensão).
      // Abre direto no último perfil usado (o mesmo onde a extensão foi pareada).
      // Perfil onde a extensão está pareada: o escolhido em motor/chrome-perfil.txt ou o principal ("Default").
      // (O "último usado" muda quando a pessoa entra em outro perfil e a extensão lá não está pareada.)
      let perfil = "Default";
      try { const f = String(fs.readFileSync(path.join(DATA, "motor", "chrome-perfil.txt"), "utf8")).trim(); if (/^[\w ]{1,40}$/.test(f)) perfil = f; } catch {}
      if (b.perfil && /^[\w ]{1,40}$/.test(String(b.perfil))) perfil = String(b.perfil);
      try { spawn(exe, ["--profile-directory=" + perfil, ...(url ? [url] : [])], { detached: true, stdio: "ignore", windowsHide: false }).unref(); return send(res, 200, { ok: true, perfil }); }
      catch (e) { return send(res, 500, { error: e.message }); }
    }
    // Envio de arquivo para o WhatsApp/Telegram pelo agente (script enviar-arquivo.ps1). Só deste computador, nunca pelo acesso remoto.
    if (p === "/api/enviar-arquivo" && req.method === "POST") {
      const ip = String(req.socket.remoteAddress || "");
      const local = /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip) && !req.headers["cf-connecting-ip"] && !req.headers["x-forwarded-for"];
      if (!local) return send(res, 403, { error: "Envio permitido só neste computador." });
      const b = await readBody(req);
      const arquivo = String(b.arquivo || ""), para = String(b.para || "").trim(), canal = String(b.canal || "whatsapp").toLowerCase();
      if (!arquivo || !fs.existsSync(arquivo)) return send(res, 400, { error: "Arquivo não encontrado: " + arquivo });
      if (!para) return send(res, 400, { error: "Informe para quem enviar." });
      if (!["whatsapp", "telegram"].includes(canal)) return send(res, 400, { error: "Canal não suportado: " + canal });
      try {
        const r = await enviarCanal({ to: para, channel: canal, message: String(b.legenda || ""), mediaUrl: arquivo, idempotencyKey: "arq-" + crypto.randomUUID() }, 90000);
        return send(res, 200, { ok: true, result: r });
      } catch (e) { return send(res, 502, { error: e.message || String(e) }); }
    }
    if (p === "/api/seguranca") {
      const f = path.join(DATA, "motor", "seguranca.json");
      if (req.method === "POST") {
        const b = await readBody(req); const nivel = ["equilibrado", "total", "cauteloso"].includes(b.nivel) ? b.nivel : null;
        if (!nivel) return send(res, 400, { error: "nível inválido" });
        try { fs.writeFileSync(f, JSON.stringify({ nivel }, null, 2)); } catch (e) { return send(res, 500, { error: e.message }); }
        return send(res, 200, { ok: true, nivel });
      }
      let nivel = "equilibrado"; try { nivel = JSON.parse(fs.readFileSync(f, "utf8")).nivel || nivel; } catch {}
      return send(res, 200, { ok: true, nivel });
    }
    // Habilidades prontas do agente (OpenClaw): lista e liga/desliga. A escolha fica em motor/habilidades.json e o motor respeita.
    // ---------- Conectores (apps ligados ao agente pelo padrão MCP, o mesmo do Claude) ----------
    if (p === "/api/conectores") {
      const motorDir = path.join(DATA, "motor");
      const conDir = path.join(motorDir, "conectores");
      const emailCfgF = path.join(conDir, "email.json");
      const lerEmailCfg = () => { try { return JSON.parse(fs.readFileSync(emailCfgF, "utf8")); } catch { return null; } };
      const agendaCfgF = path.join(conDir, "agenda.json");
      const githubCfgF = path.join(conDir, "github.json");
      const lerGithubCfg = () => { try { return JSON.parse(fs.readFileSync(githubCfgF, "utf8")); } catch { return null; } };
      const instalarGithub = () => { fs.mkdirSync(conDir, { recursive: true }); const f = path.join(conDir, "central-github.mjs"); try { if (!fs.existsSync(f) || fs.readFileSync(f, "utf8") !== CENTRAL_GITHUB_MJS) fs.writeFileSync(f, CENTRAL_GITHUB_MJS, "utf8"); return f; } catch { return ""; } };
      const lerAgendaCfg = () => { try { return JSON.parse(fs.readFileSync(agendaCfgF, "utf8")); } catch { return { outlook: false, ics: [] }; } };
      // Guarda um segredo (senha, endereço secreto da agenda) criptografado pelo Windows: só este usuário deste PC abre.
      const protegerDpapi = (texto) => new Promise((ok) => { if (process.platform !== "win32") return ok(""); const c = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser')))"], { windowsHide: true, timeout: 30000 }, (e, out) => ok(e ? "" : String(out || "").trim())); c.stdin.end(Buffer.from(String(texto), "utf8").toString("base64")); });
      const testarConector = (script, cfgF, servico) => new Promise((ok) => execFile(process.execPath, [script, "--config", cfgF, "--servico", servico, "--testar"], { windowsHide: true, timeout: 120000 }, (e, out) => ok(String(out || "") || (e?.message || ""))));
      // Liga/atualiza/desliga o conector de agenda conforme agenda.json (Outlook do PC e/ou agendas por endereço iCal).
      const aplicarAgenda = async (cfg) => {
        if (!cfg.outlook && !(cfg.ics || []).length) { try { fs.rmSync(agendaCfgF, { force: true }); } catch {} try { await ocJson(["mcp", "unset", "agenda"]); } catch {} return { ok: true, desligada: true }; }
        const script = motor.instalarConectorEmail();
        if (!script) return { ok: false, error: "Não consegui preparar o conector de agenda." };
        fs.mkdirSync(conDir, { recursive: true });
        fs.writeFileSync(agendaCfgF + ".novo", JSON.stringify(cfg, null, 2));
        const teste = await testarConector(script, agendaCfgF + ".novo", "agenda");
        if (!/^OK/.test(teste) || /⚠/.test(teste)) { try { fs.rmSync(agendaCfgF + ".novo", { force: true }); } catch {} return { ok: false, error: (teste.replace(/^(OK|ERRO)\s*/, "").split(/\r?\n/).filter(l => /⚠|Erro|Outlook|não/i.test(l)).join(" ") || teste).trim().slice(0, 400) || "Não consegui ler a agenda." }; }
        fs.renameSync(agendaCfgF + ".novo", agendaCfgF);
        await ocJson(["mcp", "set", "agenda", JSON.stringify({ command: process.execPath, args: [script, "--servico", "agenda", "--config", agendaCfgF], transport: "stdio", requestTimeoutMs: 120000 })]);
        return { ok: true, amostra: teste.replace(/^OK\s*/, "").trim().split(/\r?\n/).slice(0, 4).join("\n") };
      };
      const ocJson = async (args, timeout = 120000) => {
        // set/unset gravam direto; consultas ao agente anterior só se ele estiver ligado.
        if (args[0] === "mcp" && args[1] === "set") { mcpGravar(args[2], JSON.parse(args[3])); return { ok: true }; }
        if (args[0] === "mcp" && args[1] === "unset") { mcpGravar(args[2], null); return { ok: true }; }
        if (args[0] === "mcp" && args[1] === "status" && !agenteAnteriorAtivo()) return { servers: [] };
        const r = await motor.cli(args, { timeout });
        if (!r.ok) throw new Error((r.out || "falhou").split(/\r?\n/).filter(l => l.trim() && !/^\s*at /.test(l)).slice(-2).join(" ").slice(0, 300));
        try { const i = r.out.indexOf("{"); return JSON.parse(r.out.slice(i)); } catch { return r.out; }
      };
      const abrirNoNavegador = (url) => { try { if (process.platform === "win32") execFile("rundll32.exe", ["url.dll,FileProtocolHandler", url], { windowsHide: true }); else execFile(process.platform === "darwin" ? "open" : "xdg-open", [url]); } catch {} };
      const iniciarLogin = async (id, opc = {}) => {
        let def = {}; try { def = JSON.parse(fs.readFileSync(path.join(motorDir, "casa", ".central", "central.json"), "utf8")).mcp?.servers?.[id] || {}; } catch {}
        const r = await remotos.iniciarLogin(id, def, opc);
        const st = remotos.login(id); if (st) CONECTORES_LOGIN.set(id, st);
        return r;
      };
      // Estado do login de cada conector: a consulta ao motor leva ~10 s, então responde na hora com o último estado conhecido
      // e atualiza em segundo plano (a tela pergunta de novo enquanto "atualizando").
      const CS = CONECTORES_STATUS;
      const atualizar = () => { if (!CS.rodando) CS.rodando = (async () => { let sv = {}; try { sv = JSON.parse(fs.readFileSync(path.join(motorDir, "casa", ".central", "central.json"), "utf8")).mcp?.servers || {}; } catch {} return remotos.status(sv); })().then(s => { CS.porNome = s; CS.t = Date.now(); CS.erro = ""; }).catch(e => { CS.erro = e.message; CS.t = Date.now(); }).finally(() => { CS.rodando = null; }); return CS.rodando; };
      if (req.method === "GET") {
        let cfgServ = {}; try { cfgServ = JSON.parse(fs.readFileSync(path.join(motorDir, "casa", ".central", "central.json"), "utf8")).mcp?.servers || {}; } catch {}
        if (Date.now() - CS.t > 4000) atualizar();
        const servidores = Object.entries(cfgServ).map(([name, def]) => { const s = CS.porNome[name]; return { name, enabled: def?.enabled !== false, auth: def?.auth, launch: def?.url || "", authStatus: s ? (s.authStatus || {}) : null }; });
        const aviso = CS.erro || "";
        const porNome = Object.fromEntries(servidores.map(s => [s.name, s]));
        const lista = CONECTORES_CATALOGO.map(c => {
          const s = porNome[c.id];
          const login = CONECTORES_LOGIN.get(c.id);
          const auth = s?.authStatus;
          const conectado = !s || s.enabled === false ? false : auth === null ? null : (auth.hasTokens === true || auth.state === "authenticated");
          return { ...c, ligado: !!s && s.enabled !== false, conectado, entrando: !!(login && !login.fim && Date.now() - login.inicio < 10 * 60000), erro: login?.fim && !login.ok ? login.erro : "" };
        });
        try { for (const n of await nativos.status()) if (brand.isOwner() || n.ativado) lista.unshift({ id: "n-" + n.id, nome: n.nome, cat: n.cat, desc: n.desc + (n.conta ? " · " + n.conta : ""), ligado: n.ativado, conectado: n.conectado, entrando: !!n.entrando, erro: n.erro || (n.ativado ? "" : "Precisa ser ativado pelo administrador (credenciais do aplicativo de login)."), nativo: true, grupos: n.grupos }); } catch {}
        const outros = servidores.filter(s => s.name !== "email" && s.name !== "agenda" && s.name !== "github" && !CONECTORES_CATALOGO.some(c => c.id === s.name)).map(s => ({ id: s.name, nome: s.name, url: s.launch || "", conectado: s.auth !== "oauth" || s.authStatus?.hasTokens === true || s.authStatus?.state === "authenticated", oauth: s.auth === "oauth" }));
        const ec = lerEmailCfg();
        const ag = lerAgendaCfg();
        const agenda = { configurado: !!porNome.agenda, outlook: !!ag.outlook, ics: (ag.ics || []).map(x => ({ nome: x.nome })) };
        let pastas = []; try { pastas = motor.pastasNuvem(); } catch {}
        const ghc = lerGithubCfg();
        const github = { configurado: !!(ghc && porNome.github), usuario: ghc?.usuario || "" };
        return send(res, 200, { ok: true, aviso, atualizando: !!CS.rodando, agenda, pastas, github, conectores: lista, outros, email: ec ? { configurado: !!porNome.email, modo: ec.modo, email: ec.email, nome: ec.nome || "", imapHost: ec.imapHost || "", imapPort: ec.imapPort || 993, smtpHost: ec.smtpHost || "", smtpPort: ec.smtpPort || 465, smtpTls: ec.smtpTls || "", temSenha: !!ec.senhaDpapi } : { configurado: false } });
      }
      const b = await readBody(req);
      const acao = String(b.acao || "");
      CS.t = 0;
      const idOk = (x) => /^[a-z][a-z0-9-]{1,40}$/.test(String(x || ""));
      try {
        if (/^n-[a-z]+$/.test(String(b.id || "")) && (acao === "ligar" || acao === "entrar")) {
          const daqui = remote.isRemote(req);
          const r = await nativos.iniciar(String(b.id).slice(2), { grupos: Array.isArray(b.grupos) ? b.grupos : null, remoto: daqui });
          if (!r.ok) return send(res, 200, { ok: false, error: r.error, precisaAtivar: !!r.precisaAtivar });
          if (b.abrir !== false && !daqui) abrirNoNavegador(r.url);
          return send(res, 200, { ok: true, url: r.url });
        }
        if (acao === "nativo-sair" && /^n-[a-z]+$/.test(String(b.id || ""))) { await nativos.sair(String(b.id).slice(2)); return send(res, 200, { ok: true }); }
        if (acao === "nativo-app" && /^n-[a-z]+$/.test(String(b.id || ""))) {
          if (!brand.isOwner()) return send(res, 403, { error: "Só o administrador da Central ativa este conector." });
          if (remote.isRemote(req)) return send(res, 403, { error: "Cadastre as credenciais do aplicativo de login no próprio computador da Central." });
          await nativos.salvarApp(String(b.id).slice(2), { clientId: b.clientId, clientSecret: b.clientSecret }); return send(res, 200, { ok: true });
        }
        if (acao === "ligar" || acao === "entrar") {
          const c = CONECTORES_CATALOGO.find(x => x.id === b.id) || (acao === "entrar" && idOk(b.id) ? { id: b.id } : null);
          if (!c) return send(res, 400, { error: "Conector desconhecido." });
          if (acao === "ligar") await ocJson(["mcp", "set", c.id, JSON.stringify({ url: c.url, transport: c.transporte || "streamable-http", auth: "oauth", connectionTimeoutMs: 30000, requestTimeoutMs: 60000 })]);
          const daqui = remote.isRemote(req); // pelo celular: abre o login no próprio celular e volta pelo endereço público
          const r = await iniciarLogin(c.id, { remoto: daqui });
          if (!r.ok) return send(res, 200, { ok: false, error: r.error });
          if (b.abrir !== false && !daqui) abrirNoNavegador(r.url);
          return send(res, 200, { ok: true, url: r.url });
        }
        if (acao === "codigo") { // o navegador não conseguiu voltar para a Central (ex.: aprovou pelo celular): cola o endereço final
          if (!idOk(b.id)) return send(res, 400, { error: "Conector inválido." });
          const txt = String(b.codigo || "").trim();
          const code = (/[?&]code=([^&#\s]+)/.exec(txt) || [null, txt])[1];
          if (!code || code.length > 2000 || /\s/.test(code)) return send(res, 400, { error: "Cole o endereço completo que apareceu no navegador depois de aprovar." });
          const ant = CONECTORES_LOGIN.get(b.id); if (ant?.proc && !ant.fim) { try { ant.proc.kill(); } catch {} }
          await remotos.concluirComCodigo(b.id, decodeURIComponent(code));
          return send(res, 200, { ok: true });
        }
        if (acao === "desligar") {
          if (!idOk(b.id)) return send(res, 400, { error: "Conector inválido." });
          const pend = CONECTORES_LOGIN.get(b.id); if (pend?.proc && !pend.fim) { try { pend.proc.kill(); } catch {} } CONECTORES_LOGIN.delete(b.id);
          try { await remotos.sair(b.id); } catch {}
          await ocJson(["mcp", "unset", b.id]);
          if (b.id === "email") { try { fs.rmSync(emailCfgF, { force: true }); } catch {} }
          if (b.id === "agenda") { try { fs.rmSync(agendaCfgF, { force: true }); } catch {} }
          if (b.id === "github") { try { fs.rmSync(githubCfgF, { force: true }); } catch {} }
          return send(res, 200, { ok: true });
        }
        if (acao === "adicionar") { // outro serviço pela URL (avançado)
          const nome = String(b.nome || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);
          let u; try { u = new URL(String(b.url || "").trim()); } catch { return send(res, 400, { error: "Endereço inválido." }); }
          if (u.protocol !== "https:" || !idOk(nome) || nome === "email") return send(res, 400, { error: "Use um nome simples e um endereço https://" });
          await ocJson(["mcp", "set", nome, JSON.stringify({ url: u.href, transport: /\/sse\/?$/.test(u.pathname) ? "sse" : "streamable-http", auth: "oauth", connectionTimeoutMs: 30000, requestTimeoutMs: 60000 })]);
          const daqui = remote.isRemote(req);
          const r = await iniciarLogin(nome, { remoto: daqui });
          if (r.ok && b.abrir !== false && !daqui) abrirNoNavegador(r.url);
          return send(res, 200, r.ok ? { ok: true, id: nome, url: r.url } : { ok: false, id: nome, error: r.error });
        }
        if (acao === "abrir-link") { // links fixos (nunca vindos do pedido): baixa/abre no navegador padrão do PC
          const LINKS = { gdrive: "https://dl.google.com/drive-file-stream/GoogleDriveSetup.exe", onedrive: "https://go.microsoft.com/fwlink/?linkid=844652" };
          const u = LINKS[b.qual]; if (!u) return send(res, 400, { error: "link desconhecido" });
          abrirNoNavegador(u); return send(res, 200, { ok: true });
        }
        if (acao === "agenda-salvar") {
          const cfg = lerAgendaCfg(); cfg.ics = Array.isArray(cfg.ics) ? cfg.ics : [];
          if (typeof b.outlook === "boolean") cfg.outlook = b.outlook;
          if (b.remover) cfg.ics = cfg.ics.filter(x => x.nome !== String(b.remover));
          if (b.url) {
            let u; try { u = new URL(String(b.url).trim().replace(/^webcal:/i, "https:")); } catch { return send(res, 400, { error: "Endereço inválido. Copie o \"endereço secreto no formato iCal\" da sua agenda." }); }
            if (u.protocol !== "https:") return send(res, 400, { error: "O endereço precisa começar com https://" });
            const nome = String(b.nome || "").trim().slice(0, 40) || (/google\.com/.test(u.hostname) ? "Google Agenda" : u.hostname);
            const enc = await protegerDpapi(u.href);
            if (!enc) return send(res, 500, { error: "Não consegui proteger o endereço no Windows." });
            cfg.ics = [...cfg.ics.filter(x => x.nome !== nome), { nome, urlDpapi: enc }];
          }
          const r = await aplicarAgenda(cfg);
          return send(res, 200, r);
        }
        if (acao === "email-detectar") {
          const em = String(b.email || "").trim().toLowerCase();
          const dom = (/@([a-z0-9.-]+\.[a-z]{2,})$/.exec(em) || [])[1];
          if (!dom) return send(res, 400, { error: "Digite o e-mail completo." });
          const pre = EMAIL_PROVEDORES.find(x => x.dominios.includes(dom));
          if (pre) return send(res, 200, { ok: true, ...pre, dominios: undefined, mx: undefined });
          let mx = "";
          try { const dns = await import("node:dns/promises"); mx = (await dns.resolveMx(dom)).sort((a, z) => a.priority - z.priority).map(x => x.exchange.toLowerCase()).join(" "); } catch {}
          const porMx = EMAIL_PROVEDORES.find(x => x.mx && x.mx.test(mx));
          if (porMx) return send(res, 200, { ok: true, ...porMx, ...(porMx.porDominio ? { imapHost: "mail." + dom, smtpHost: "mail." + dom } : {}), dominios: undefined, mx: undefined, porDominio: undefined });
          try {
            const xr = await fetch(`https://autoconfig.thunderbird.net/v1.1/${dom}`, { signal: AbortSignal.timeout(8000) });
            if (xr.ok) {
              const x = await xr.text();
              const srv = (tipo) => { const m = new RegExp(`<(incoming|outgoing)Server type="${tipo}">([\\s\\S]*?)</\\1Server>`).exec(x); if (!m) return null; const g = (t) => (new RegExp(`<${t}>([^<]*)</${t}>`).exec(m[2]) || [])[1]; return { host: g("hostname"), port: Number(g("port")), sock: g("socketType") }; };
              const i = srv("imap"), s = srv("smtp");
              if (i?.host && s?.host) return send(res, 200, { ok: true, nome: dom, imapHost: i.host.replace("%EMAILDOMAIN%", dom), imapPort: i.port || 993, smtpHost: s.host.replace("%EMAILDOMAIN%", dom), smtpPort: s.port || 465, smtpTls: s.sock === "SSL" ? "ssl" : "starttls" });
            }
          } catch {}
          return send(res, 200, { ok: true, nome: dom, imapHost: "mail." + dom, imapPort: 993, smtpHost: "mail." + dom, smtpPort: 465, smtpTls: "ssl", palpite: true, aviso: "Não achei os dados do seu provedor; preenchi o mais comum. Se não conectar, confira com quem cuida do seu e-mail (servidor IMAP e SMTP)." });
        }
        // GitHub: o dono cola um token pessoal (gerado por ele no site do GitHub). Fica criptografado pelo Windows; testa antes de ligar.
        if (acao === "github-salvar") {
          const tok = String(b.token || "").trim();
          if (!/^(github_pat_|ghp_|gho_|ghu_)[A-Za-z0-9_]{20,}$/.test(tok)) return send(res, 200, { ok: false, error: "Isso não parece um token do GitHub (começa com github_pat_ ou ghp_). Gere um em github.com → Settings → Developer settings → Personal access tokens." });
          if (process.platform !== "win32") return send(res, 200, { ok: false, error: "Guardar o token com segurança só funciona no Windows." });
          const enc = await protegerDpapi(tok);
          if (!enc) return send(res, 500, { error: "Não consegui proteger o token no Windows." });
          const script = instalarGithub(); if (!script) return send(res, 500, { error: "Não consegui preparar o conector do GitHub." });
          fs.writeFileSync(githubCfgF + ".novo", JSON.stringify({ tokenDpapi: enc }, null, 2));
          const teste = await new Promise((ok) => execFile(process.execPath, [script, "--config", githubCfgF + ".novo", "--testar"], { windowsHide: true, timeout: 60000 }, (e, out) => ok(String(out || "") || (e?.message || ""))));
          const usuario = (/Conectado como (\S+)/.exec(teste) || [])[1] || "";
          if (!/^OK/.test(teste) || !usuario) { try { fs.rmSync(githubCfgF + ".novo", { force: true }); } catch {} return send(res, 200, { ok: false, error: teste.replace(/^ERRO\s*/, "").trim().slice(0, 300) || "O GitHub não aceitou o token." }); }
          fs.writeFileSync(githubCfgF, JSON.stringify({ usuario, tokenDpapi: enc }, null, 2)); try { fs.rmSync(githubCfgF + ".novo", { force: true }); } catch {}
          await ocJson(["mcp", "set", "github", JSON.stringify({ command: process.execPath, args: [script, "--config", githubCfgF], transport: "stdio", requestTimeoutMs: 120000 })]);
          return send(res, 200, { ok: true, usuario, amostra: teste.replace(/^OK\s*/, "").trim().split(/\r?\n/)[0] });
        }
        if (acao === "email-salvar") {
          const modo = b.modo === "outlook" ? "outlook" : "imap";
          const ant = lerEmailCfg() || {};
          const cfg = { modo, email: String(b.email || "").trim(), nome: String(b.nome || "").trim().slice(0, 80) };
          if (modo === "imap") {
            Object.assign(cfg, { usuario: String(b.usuario || "").trim() || undefined, imapHost: String(b.imapHost || "").trim(), imapPort: Number(b.imapPort) || 993, smtpHost: String(b.smtpHost || "").trim(), smtpPort: Number(b.smtpPort) || 465, smtpTls: b.smtpTls === "starttls" ? "starttls" : b.smtpTls === "ssl" ? "ssl" : undefined });
            if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cfg.email) || !/^[a-z0-9.-]+$/i.test(cfg.imapHost) || !/^[a-z0-9.-]+$/i.test(cfg.smtpHost)) return send(res, 400, { error: "Confira o e-mail e os servidores." });
            const senhaNova = typeof b.senha === "string" ? b.senha : "";
            if (senhaNova) {
              if (process.platform !== "win32") return send(res, 400, { error: "Guardar a senha com segurança só funciona no Windows." });
              const enc = await new Promise((ok) => { const c = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser')))"], { windowsHide: true, timeout: 30000 }, (e, out) => ok(e ? "" : String(out || "").trim())); c.stdin.end(Buffer.from(senhaNova, "utf8").toString("base64")); });
              if (!enc) return send(res, 500, { error: "Não consegui proteger a senha no Windows." });
              cfg.senhaDpapi = enc;
            } else if (ant.senhaDpapi && ant.email === cfg.email) cfg.senhaDpapi = ant.senhaDpapi;
            else return send(res, 400, { error: "Digite a senha do e-mail (no Gmail, a senha de app)." });
          }
          const script = motor.instalarConectorEmail();
          if (!script) return send(res, 500, { error: "Não consegui preparar o conector de e-mail." });
          fs.mkdirSync(conDir, { recursive: true });
          fs.writeFileSync(emailCfgF + ".novo", JSON.stringify(cfg, null, 2));
          const anexos = path.join(os.homedir(), "Downloads", "Anexos de e-mail");
          const teste = await new Promise((ok) => execFile(process.execPath, [script, "--config", emailCfgF + ".novo", "--testar"], { windowsHide: true, timeout: 90000 }, (e, out) => ok(String(out || "") || (e?.message || ""))));
          if (!/^OK/.test(teste)) { try { fs.rmSync(emailCfgF + ".novo", { force: true }); } catch {} return send(res, 200, { ok: false, error: teste.replace(/^ERRO\s*/, "").trim().slice(0, 400) || "Não consegui entrar no e-mail." }); }
          fs.renameSync(emailCfgF + ".novo", emailCfgF);
          await ocJson(["mcp", "set", "email", JSON.stringify({ command: process.execPath, args: [script, "--config", emailCfgF, "--anexos", anexos], transport: "stdio", requestTimeoutMs: 120000 })]);
          let agendaLigada = false;
          if (modo === "outlook") { const ag = lerAgendaCfg(); if (!ag.outlook) { ag.outlook = true; const ra = await aplicarAgenda(ag).catch(() => ({ ok: false })); agendaLigada = !!ra.ok; } else agendaLigada = true; }
          return send(res, 200, { ok: true, agendaLigada, amostra: teste.replace(/^OK\s*/, "").trim().split(/\r?\n/).slice(0, 3).join("\n") });
        }
      } catch (e) { return send(res, 200, { ok: false, error: e.message || String(e) }); }
      return send(res, 400, { error: "ação inválida" });
    }
    // ---------- Modo visível: o agente usa o computador pela tela, como uma pessoa ----------
    if (p === "/api/modo-visivel") {
      if (req.method === "GET") return send(res, 200, { ok: true, ligado: motor.modoVisivel() });
      const b = await readBody(req);
      motor.setModoVisivel(!!b.ligado);
      try { espelhoDesligar(); } catch {}
      return send(res, 200, { ok: true, ligado: motor.modoVisivel() });
    }
    if (p === "/api/agent-skills") {
      const motorDir = path.join(DATA, "motor");
      const escolhasF = path.join(motorDir, "habilidades.json");
      let escolhas = {}; try { escolhas = JSON.parse(fs.readFileSync(escolhasF, "utf8")) || {}; } catch {}
      if (req.method === "GET") {
        let st; try { if (OC.state !== "connected") throw new Error("motor antigo desligado"); st = await ocReq("skills.status", {}, 30000); } catch (e) {
          // Sem o motor antigo: lê as habilidades direto da pasta (as mesmas que o novo agente usa).
          const dirSk = path.join(motorDir, "casa", ".central", "workspace", "skills"); const proprias = [];
          const achar = (dir, nivel) => { try { for (const d of fs.readdirSync(dir, { withFileTypes: true })) { if (!d.isDirectory()) continue; const f = path.join(dir, d.name); if (fs.existsSync(path.join(f, "SKILL.md"))) { let desc = ""; try { desc = (fs.readFileSync(path.join(f, "SKILL.md"), "utf8").match(/description:\s*"?([^\n"]+)/) || [])[1] || ""; } catch {} proprias.push({ name: d.name, description: desc }); } else if (nivel < 3) achar(f, nivel + 1); } } catch {} };
          achar(dirSk, 1);
          if (!proprias.length) return send(res, 200, { ok: true, skills: [], aviso: e.message || String(e) });
          st = { skills: proprias };
        }
        const lista = Array.isArray(st?.skills) ? st.skills : Array.isArray(st) ? st : [];
        const skills = lista.map(s => {
          const name = String(s.name || s.skillKey || s.key || "");
          const off = s.disabled === true || s.enabled === false || escolhas[name] === false;
          const miss = s.missing && typeof s.missing === "object" ? Object.values(s.missing).flat().filter(x => typeof x === "string") : [];
          return { name, description: String(s.description || ""), enabled: !off, disponivel: off || s.eligible !== false, falta: miss.slice(0, 4).join(", ") };
        }).filter(s => s.name && !/^central-/i.test(s.name));
        return send(res, 200, { ok: true, skills });
      }
      if (req.method === "POST") {
        const b = await readBody(req);
        const name = String(b.name || "");
        if (!/^[a-z0-9._-]{1,80}$/i.test(name)) return send(res, 400, { error: "habilidade inválida" });
        escolhas[name] = !!b.enabled;
        try { fs.writeFileSync(escolhasF, JSON.stringify(escolhas, null, 2)); } catch (e) { return send(res, 500, { error: "não consegui salvar: " + e.message }); }
        try {
          const cf = path.join(motorDir, "casa", ".central", "central.json");
          const c = JSON.parse(fs.readFileSync(cf, "utf8"));
          c.skills ||= {}; c.skills.entries ||= {};
          c.skills.entries[name] = { ...(c.skills.entries[name] || {}), enabled: !!b.enabled };
          fs.writeFileSync(cf, JSON.stringify(c, null, 2));
        } catch (e) { return send(res, 500, { error: "não consegui aplicar no agente: " + e.message }); }
        return send(res, 200, { ok: true });
      }
    }
    // Voz das respostas em áudio (WhatsApp): por padrão é a mesma voz do mascote da tela; dá para escolher outra.
    if (p === "/api/voz" || p === "/api/voz/amostra") {
      if (p === "/api/voz/amostra") {
        const per = vozPor(u.searchParams.get("voz") || "");
        if (!per) return send(res, 400, { error: "voz inválida" });
        const dirA = path.join(DATA, "dados", "voz-amostras"); fs.mkdirSync(dirA, { recursive: true });
        const f = path.join(dirA, `${per.voz}_${per.pitch}_${per.rate}.mp3`.replace(/[^\w.+-]/g, "_"));
        if (!fs.existsSync(f) || fs.statSync(f).size < 2000) {
          try {
            const { EdgeTTS } = await carregarComponente(DATA, "node-edge-tts");
            await new EdgeTTS({ voice: per.voz, lang: "pt-BR", outputFormat: "audio-24khz-48kbitrate-mono-mp3", pitch: per.pitch, rate: per.rate, timeout: 30000 })
              .ttsPromise(`Oi! É assim que vou te responder quando você mandar um áudio.`, f);
          } catch (e) { try { fs.rmSync(f, { force: true }); } catch {} return send(res, 502, { error: "Não consegui gerar a amostra agora: " + (e?.message || e) }); }
        }
        return send(res, 200, fs.readFileSync(f), "audio/mpeg");
      }
      if (req.method === "POST") {
        const b = await readBody(req);
        const id = String(b.voz || "");
        if (id !== "mascote" && !VOZES_ZAP.some((x) => x.id === id)) return send(res, 400, { error: "voz inválida" });
        try { fs.mkdirSync(path.dirname(VOZ_F), { recursive: true }); fs.writeFileSync(VOZ_F, JSON.stringify({ escolha: id })); } catch (e) { return send(res, 500, { error: "não consegui salvar: " + e.message }); }
        if (!aplicarVozZap()) return send(res, 503, { error: "O agente ainda está ligando. Tente de novo em instantes." });
        return send(res, 200, { ok: true, voz: id });
      }
      const va = mascote.vozAtual();
      return send(res, 200, { vozes: [{ id: "mascote", nome: "Igual ao mascote", desc: `a mesma voz do ${va.mascote}, da tela` }, ...VOZES_ZAP], atual: escolhaVoz() });
    }
    if (p === "/api/openclaw/rpc" && req.method === "POST") {
      const b = await readBody(req);
      // Novo agente também na janela da Central (chave em Configurações). A tela recebe os mesmos eventos de sempre.
      if (CFG.motorNovoJanela && motorNovoForcado()) {
        const r = await janelaMotorNovo(b.method, b.params || {});
        if (r !== undefined) return send(res, 200, r);
      }
      const allowed = ["chat.send", "chat.abort", "chat.history", "exec.approval.resolve", "plugin.approval.resolve", "sessions.messages.subscribe", "sessions.list"];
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
  try { motor.ensureTools?.(); } catch {}
  motor.ensure().catch(e => console.log("motor:", e.message));
  ocConnect();
  remote.boot();
  support.boot();
  syncKnowledgeSoon();
  if (!NUVEM) setTimeout(() => mascote.iniciar().catch(() => {}), 5000);
  if (!NUVEM) { setTimeout(() => waEmpresa.iniciar(), 20000); setInterval(waEmpresaSincronizarMcp, 20000); }
  if (!NUVEM) {
    setTimeout(() => ponteWa.iniciar(), 15000);
    if (CFG.telegramProprio) setTimeout(() => tgDono.ligar(true), 20000);
    // Com o canal próprio ligado, o WhatsApp antigo (do motor) é desconectado para não responder duas vezes.
    let antigoDesligado = false;
    setInterval(async () => { if (antigoDesligado || !ponteWa.conectado() || OC.state !== "connected") return; try { await ocReq("channels.logout", { channel: "whatsapp" }, 30000); antigoDesligado = true; console.log("WhatsApp antigo do motor desconectado (o canal próprio assumiu)."); } catch {} }, 30000);
  }
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { motor.shutdown(); channels.shutdown(); remote.shutdown(); setTimeout(() => process.exit(0), 300); });
process.on("exit", () => { motor.shutdown(); channels.shutdown(); remote.shutdown(); live.shutdown(); try { mascote.parar(); } catch {} });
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
