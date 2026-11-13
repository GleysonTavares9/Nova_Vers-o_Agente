// Configurar tudo (só no PC do dono). Rode com dois cliques em "configurar-tudo.cmd".
// 1) Envia as chaves de IA da sua Central para o servidor de licenças (direto do seu PC para a Cloudflare).
// 2) Publica a versão mais nova do servidor de licenças.
// 3) Testa os modelos Rápido, Padrão e Avançado.
// 4) Gera o instalador do Windows e o pacote da versão web.
import fs from "node:fs";
import path from "node:path";
import { spawnSync, exec } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createBrand } from "./marca.mjs";
import { publishVersion } from "./publicar-versao.mjs";
import { carregarVariaveisAmbiente } from "./cerebro.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
carregarVariaveisAmbiente(path.join(DIR, ".env"));
const LIC = path.join(DIR, "servidor-de-licencas");
const ok = (t) => console.log("  [OK] " + t), bad = (t) => console.log("  [!!] " + t), info = (t) => console.log("       " + t);
const title = (t) => console.log("\n== " + t + " ==");
const CONFIG = path.join(DIR, "config.json");
let cfg = {}; try { cfg = JSON.parse(fs.readFileSync(CONFIG, "utf8")); } catch { console.log("Não achei o config.json. Abra a Central uma vez antes."); process.exit(1); }
const saveConfig = () => fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));
const version = (fs.readFileSync(path.join(DIR, "servidor.mjs"), "utf8").match(/const VERSION = "([^"]+)"/) || [])[1] || "1.0.0";
const brand = createBrand({ dir: DIR, cfg, saveConfig, version });
if (!brand.isOwner()) { console.log("Este programa é só para a Central do dono."); process.exit(1); }
const server = (JSON.parse(fs.readFileSync(path.join(DIR, "marca.json"), "utf8")).license || {}).server || "";
const wrangler = (args, input) => spawnSync("npx --yes wrangler " + args.join(" "), { cwd: LIC, input, encoding: "utf8", shell: true, timeout: 180000 });

// ---------- 0. Quais IAs respondem (com o modelo exato da sua Central) ----------
title("0. Testando as suas IAs (no seu PC)");
const MAP = {
  groq: "GROQ_KEY",
  gemini: "GEMINI_KEY",
  openrouter: "OPENROUTER_KEY",
  sambanova: "SAMBANOVA_KEY",
  cerebras: "CEREBRAS_KEY",
  anthropic: "ANTHROPIC_KEY",
  aimlapi: "AIMLAPI_KEY",
  openai: "OPENAI_KEY",
  deepseek: "DEEPSEEK_KEY",
  perplexity: "PERPLEXITY_API_KEY",
  xai: "XAI_KEY",
  tavily: "TAVILY_API_KEY",
};
const working = [];
const secretOnly = [];
for (const p of cfg.providers || []) {
  if (!MAP[p.id] || !p.key) continue;
  if (p.id === "tavily") { p.enabled = true; saveConfig(); secretOnly.push(p); ok(`${p.name} configurada (${MAP[p.id]})`); continue; }
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 40000);
    const r = await fetch(p.base.replace(/\/+$/, "") + "/chat/completions", { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", authorization: "Bearer " + p.key }, body: JSON.stringify({ model: p.model, messages: [{ role: "user", content: "Responda apenas: ok" }], max_tokens: 20 }) }).finally(() => clearTimeout(t));
    if (r.ok) { p.enabled = true; saveConfig(); ok(`${p.name} (${p.model}) respondeu`); working.push(p); }
    else {
      const j = await r.json().catch(() => ({}));
      const errMsg = String(j.error?.message || j.message || "").slice(0, 120);
      const noCreds = r.status === 401 || r.status === 402 || /no credits|insufficient_quota|insufficient balance|credit balance|billing|quota exceeded|invalid_api_key/i.test(errMsg);
      bad(`${p.name} (${p.model}): ${r.status} ${errMsg}`);
      if (noCreds) {
        if (p.enabled !== false) { p.enabled = false; saveConfig(); }
      } else if (r.status === 429) {
        working.push(p);
      }
    }
  } catch (e) { bad(`${p.name}: sem resposta (${e.name === "AbortError" ? "demorou demais" : e.message})`); }
}
// Orquestração: cada modelo da marca tenta estas IAs nesta ordem (só as que você tem e que responderam), mesclando com rotas já ativas na Cloudflare.
const ORDER = {
  rapido: ["groq", "cerebras", "gemini", "sambanova", "perplexity", "openrouter", "openai", "deepseek", "xai", "aimlapi", "anthropic"],
  padrao: ["gemini", "groq", "openai", "deepseek", "sambanova", "openrouter", "perplexity", "cerebras", "xai", "aimlapi", "anthropic"],
  avancado: ["anthropic", "openai", "gemini", "deepseek", "perplexity", "sambanova", "aimlapi", "openrouter", "xai", "groq", "cerebras"],
};
const localRoutes = Object.fromEntries(Object.entries(ORDER).map(([tier, ids]) => [tier, ids.map(id => working.find(p => p.id === id)).filter(Boolean).map(p => ({ base: p.base.replace(/\/+$/, ""), model: p.model, key: MAP[p.id] }))]));
if (working.length) {
  const tomlPath = path.join(LIC, "wrangler.toml"); let toml = fs.readFileSync(tomlPath, "utf8");
  let existingRoutes = {};
  const mExisting = toml.match(/^ROUTES = '(.*)'/m);
  if (mExisting) { try { existingRoutes = JSON.parse(mExisting[1]); } catch {} }
  const merged = {};
  for (const tier of ["rapido", "padrao", "avancado"]) {
    const loc = localRoutes[tier] || [];
    const ext = Array.isArray(existingRoutes[tier]) ? existingRoutes[tier] : [];
    const seen = new Set(loc.map(x => x.key + "|" + x.base));
    merged[tier] = [...loc, ...ext.filter(x => !seen.has(x.key + "|" + x.base))];
  }
  const line = `ROUTES = '${JSON.stringify(merged)}'`;
  toml = /^ROUTES = .*$/m.test(toml) ? toml.replace(/^ROUTES = .*$/m, line) : toml.replace(/\[vars\]\r?\n/, (m) => m + line + "\n");
  fs.writeFileSync(tomlPath, toml);
  ok("Orquestração montada: " + Object.entries(merged).map(([t, r]) => `${t} = ${r.map(x => x.model).join(" > ") || "(nenhuma)"}`).join(" | "));
} else {
  ok("Nenhuma chave local válida no PC; mantendo as rotas e chaves já configuradas na Cloudflare.");
}

// ---------- 1. Chaves das IAs ----------
title("1. Chaves das IAs no servidor de licenças");
let sent = 0;
for (const p of [...working, ...secretOnly]) {
  const name = MAP[p.id]; if (!name || !p.key) continue;
  const r = wrangler(["secret", "put", name], p.key + "\n");
  if (r.status === 0) { ok(`${p.name || p.id} enviada (${name})`); sent++; }
  else { bad(`${p.name || p.id}: não consegui enviar`); info(String(r.stderr || r.stdout || "").split("\n").filter(Boolean).slice(-2).join(" | ").slice(0, 300)); }
}
for (const envName of ["OPENAI_KEY", "PERPLEXITY_API_KEY", "TAVILY_API_KEY"]) {
  const val = String(process.env[envName] || (envName === "OPENAI_KEY" ? process.env.OPENAI_API_KEY : "") || "").trim();
  if (!val) continue;
  const r = wrangler(["secret", "put", envName], val + "\n");
  if (r.status === 0) { ok(`Variável ${envName} enviada para a nuvem`); sent++; }
}
if (!sent) ok("As chaves já estão salvas e ativas no servidor de licenças da Cloudflare.");

// ---------- 2. Publicar ----------
title("2. Publicando o servidor de licenças");
const d = wrangler(["deploy"]);
if (d.status === 0) ok("Servidor publicado: " + ((String(d.stdout).match(/https:\/\/\S+workers\.dev/) || [server])[0]));
else { bad("A publicação falhou."); info(String(d.stderr || d.stdout).split("\n").filter(Boolean).slice(-3).join(" | ").slice(0, 400)); }

// ---------- 3. Teste das IAs ----------
title("3. Testando a IA dos clientes");
let aiOk = false;
if (!server) bad("O endereço do servidor de licenças não está configurado (Administração > Pagamentos).");
else {
  await new Promise(r => setTimeout(r, 4000)); // a Cloudflare leva alguns segundos para usar as chaves novas
  const testBearer = cfg.license?.key ? `${cfg.license.key}:${cfg.machineId}` : `trial:cfg${Date.now().toString(36)}diag`;
  for (const tier of ["rapido", "padrao", "avancado"]) {
    try {
      const r = await fetch(server + "/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + testBearer }, body: JSON.stringify({ model: tier, messages: [{ role: "user", content: "Responda apenas: funcionando" }] }) });
      const j = await r.json().catch(() => ({}));
      const txt = j.choices?.[0]?.message?.content;
      if (r.ok && txt) { ok(`${tier}: respondeu "${String(txt).trim().slice(0, 40)}"`); aiOk = true; }
      else bad(`${tier}: ${j.error?.message || r.status}`);
    } catch (e) { bad(`${tier}: sem conexão (${e.message})`); }
  }
  if (!aiOk) info("Sem resposta das IAs: confira as chaves (item 1). As grátis podem estar no limite; tente de novo em alguns minutos.");
}

// ---------- 4. Instalador e pacote web ----------
title("4. Instalador do Windows e pacote da versão web");
try { const c = brand.buildCloudNow(); ok("Pacote da versão web: " + c.folder); } catch (e) { bad("Pacote web: " + e.message); }
if (process.platform === "win32") {
  try {
    let st = brand.buildNow();
    for (let i = 0; i < 300 && (st.state === "building" || st.state === "installing"); i++) { await new Promise(r => setTimeout(r, 2000)); st = brand.buildStatus(); if (i % 10 === 0) info(st.detail); }
    if (st.state === "done") ok("Instalador: " + st.file);
    else if (st.state === "off" && /Inno Setup instalado/.test(st.detail)) {
      st = brand.buildNow();
      for (let i = 0; i < 300 && st.state === "building"; i++) { await new Promise(r => setTimeout(r, 2000)); st = brand.buildStatus(); }
      st.state === "done" ? ok("Instalador: " + st.file) : bad("Instalador: " + st.detail);
    } else { bad("Instalador: " + st.detail); if (st.log) info(st.log.split("\n").slice(-4).join(" | ")); }
  } catch (e) { bad("Instalador: " + e.message); }
  // ---------- 5. Publicar para download e atualização automática ----------
  title("5. Publicando a versão para download e atualização dos clientes");
  try { const m = await publishVersion({ log: info }); ok(`Versão ${m.version} publicada: o site entrega esta versão e as Centrais dos clientes se atualizam sozinhas.`); }
  catch (e) { bad(e.message); }
  exec(`explorer "${path.join(DIR, "instaladores")}"`);
} else info("O instalador do Windows só é gerado no Windows.");

console.log("\nTerminado. " + (aiOk ? "A IA dos clientes está funcionando." : "Atenção: a IA dos clientes ainda não respondeu (veja o item 3)."));
process.exit(0);
