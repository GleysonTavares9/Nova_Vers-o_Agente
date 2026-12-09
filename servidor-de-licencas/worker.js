// Servidor de licenças (Cloudflare Workers).
// 1) O Stripe avisa (webhook) que alguém pagou -> cria a chave do cliente.
// 2) O cliente vê a chave na página /obrigado depois do pagamento.
// 3) O aplicativo do cliente pergunta em /verify se a chave está ativa -> resposta assinada (Ed25519),
//    que o aplicativo confere com a chave pública que vai dentro do instalador. Não dá para falsificar sem a chave privada.
//
// 4) Orquestração de IA (/v1/chat/completions): o app do cliente só pede "rapido", "padrao" ou "avancado".
//    Aqui o servidor escolhe a IA, usa as SUAS chaves (que nunca vão para o PC do cliente), troca de IA se uma falhar
//    e devolve a resposta sem dizer qual IA respondeu. Também conta o uso por dia de cada licença.
//
// Segredos (wrangler secret put): STRIPE_WEBHOOK_SECRET, PRIVATE_KEY, STRIPE_SECRET_KEY (chave restrita: só "Portal do cliente")
//   Chaves de IA (coloque as que tiver): GROQ_KEY, CEREBRAS_KEY, GEMINI_KEY, OPENROUTER_KEY, SAMBANOVA_KEY, ANTHROPIC_KEY, OPENAI_KEY
// Conectores nativos (opcional): GOOGLE_CLIENT_ID/SECRET, MICROSOFT_CLIENT_ID/SECRET, META_APP_ID/SECRET, GITHUB_CLIENT_ID/SECRET — ver PORTEIRO DOS LOGINS.
// Banco: KV com o nome LICENSES.
// Opcionais (vars): MAX_MACHINES (padrão 2), APP_NAME, TRIAL_DAYS (padrão 7),
//   LIMITS (pedidos por dia por plano, JSON, padrão {"teste":60,"*":1500}), ROUTES (JSON, troca as IAs de cada modelo).

// Central na nuvem (agente sem o PC): ver nuvem.js
import { AgenteNuvem, configurarNuvem, rotasNuvem, guardarConectorNuvem } from "./nuvem.js";
import { paginaNuvem } from "./nuvem-app.js";
export { AgenteNuvem };

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const json = (o, status = 200, extraHeaders = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", ...extraHeaders } });
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function newKey() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; const r = crypto.getRandomValues(new Uint8Array(12));
  const s = [...r].map((x) => A[x % A.length]).join("");
  return `CDA-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}
function newEnrollToken() {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}
async function hmacHex(secret, data) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function stripeEvent(req, env) {
  const raw = await req.text();
  const secret = (env.STRIPE_WEBHOOK_SECRET || "").trim();
  const sig = req.headers.get("stripe-signature") || "";
  const t = (sig.match(/t=(\d+)/) || [])[1]; const v1s = [...sig.matchAll(/v1=([0-9a-f]+)/g)].map((m) => m[1]);
  if (!t || !v1s.length) throw new Error("sem assinatura");
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) throw new Error("assinatura velha");
  const expect = await hmacHex(secret, `${t}.${raw}`);
  if (!v1s.includes(expect)) throw new Error("assinatura inválida");
  return JSON.parse(raw);
}
async function sign(env, payload) {
  const b64 = (env.PRIVATE_KEY || "").trim().replace(/\s+/g, "");
  const der = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "Ed25519" }, false, ["sign"]);
  const p = enc.encode(JSON.stringify(payload));
  const s = await crypto.subtle.sign({ name: "Ed25519" }, key, p);
  return `${b64url(p)}.${b64url(s)}`;
}
const get = async (env, k) => { const v = await env.LICENSES.get(k); return v ? JSON.parse(v) : null; };
const put = (env, k, v) => env.LICENSES.put(k, JSON.stringify(v));


// ---------------- Orquestração de IA ----------------
// Cada modelo da sua marca é uma lista de IAs em ordem; se uma falhar ou estiver no limite, passa para a próxima.
const DEFAULT_ROUTES = {
  rapido: [
    { base: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", key: "GROQ_KEY" },
    { base: "https://api.cerebras.ai/v1", model: "gpt-oss-120b", key: "CEREBRAS_KEY" },
    { base: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-flash-latest", key: "GEMINI_KEY" },
    { base: "https://api.openai.com/v1", model: "gpt-4.1-mini", key: "OPENAI_KEY" },
    { base: "https://api.perplexity.ai", model: "sonar", key: "PERPLEXITY_API_KEY" },
  ],
  padrao: [
    { base: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-flash-latest", key: "GEMINI_KEY" },
    { base: "https://api.anthropic.com/v1", model: "claude-haiku-5-5", key: "ANTHROPIC_KEY" },
    { base: "https://api.openai.com/v1", model: "gpt-4.1-mini", key: "OPENAI_KEY" },
    { base: "https://api.deepseek.com/v1", model: "deepseek-chat", key: "DEEPSEEK_KEY" },
    { base: "https://api.sambanova.ai/v1", model: "DeepSeek-V3.1", key: "SAMBANOVA_KEY" },
    { base: "https://api.x.ai/v1", model: "grok-3-mini", key: "XAI_KEY" },
    { base: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile", key: "GROQ_KEY" },
    { base: "https://openrouter.ai/api/v1", model: "openai/gpt-oss-120b:free", key: "OPENROUTER_KEY" },
  ],
  avancado: [
    { base: "https://api.anthropic.com/v1", model: "claude-sonnet-5-5", key: "ANTHROPIC_KEY" },
    { base: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-pro-latest", key: "GEMINI_KEY" },
    { base: "https://api.openai.com/v1", model: "gpt-4.1", key: "OPENAI_KEY" },
    { base: "https://api.deepseek.com/v1", model: "deepseek-chat", key: "DEEPSEEK_KEY" },
    { base: "https://api.sambanova.ai/v1", model: "DeepSeek-V3.1", key: "SAMBANOVA_KEY" },
    { base: "https://api.perplexity.ai", model: "sonar-pro", key: "PERPLEXITY_API_KEY" },
    { base: "https://api.x.ai/v1", model: "grok-3", key: "XAI_KEY" },
    { base: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-flash-latest", key: "GEMINI_KEY" },
  ],
};
const TIERS = ["rapido", "padrao", "avancado"];

// ---------------- Lucro garantido: orçamento de custo de IA por cliente ----------------
// Cada plano tem um teto de CUSTO de IA por ciclo (em reais). O cliente usa à vontade até 60% do teto; depois o
// "avançado" passa a usar a IA "padrão" (mais barata) e, acima de 85%, a "rápida". No teto, pausa até renovar.
// Assim o custo de IA nunca passa do teto, e o teto é uma fração do preço do plano.
// Ajuste sem mexer no código: variáveis CUSTO_LIMITES (JSON, R$ por ciclo) e DOLAR (cotação).
const DEFAULT_CUSTO_LIMITES = { teste: 2, basico: 8, iniciante: 8, pago: 15, padrao: 15, pro: 15, "pro-anual": 12, intermediario: 25, avancado: 30, empresa: 60, "*": 15 };
// US$ por milhão de tokens [entrada, saída]. A primeira regra que casar com o nome do modelo vale.
const PRECOS = [
  [/:free$/i, 0, 0], [/claude-.*opus/i, 4, 20], [/claude-.*sonnet/i, 2, 10], [/claude-.*haiku/i, 1, 5],
  [/gemini-4-neon/i, 3, 15], [/gemini-4-carbon/i, 6, 30], [/gemini.*pro/i, 2, 12],
  // Gemini 3.6/3.7/3.8 Flash: preço promocional até 31/12/2026; a partir de 2027 dobra (US$ 1,50 / 7,50).
  // (o dobro a partir de 2027 é aplicado em custoChamada, na hora de cada chamada)
  [/gemini-3\.[678]-flash(?!-lite)/i, 0.75, 3.75], [/gemini.*flash-lite/i, 0.3, 2.5], [/gemini.*flash/i, 0.75, 3.75],
  [/gpt-4\.1-mini/i, 0.4, 1.6], [/gpt-4\.1/i, 2, 8], [/gpt-oss/i, 0.25, 0.7], [/deepseek/i, 0.6, 1.7],
  [/llama/i, 0.6, 0.8], [/grok-3-mini/i, 0.3, 0.5], [/grok/i, 3, 15], [/sonar-pro/i, 3, 15], [/sonar/i, 1, 1],
  [/./, 2, 10],
];
function custoChamada(model, usage, fallbackIn, fallbackOut) {
  let [, pin, pout] = PRECOS.find(([re]) => re.test(model || ""));
  if (/gemini-3\.[678]-flash(?!-lite)/i.test(model || "") && Date.now() >= Date.UTC(2027, 0, 1)) { pin *= 2; pout *= 2; }
  const tin = Number(usage?.prompt_tokens) || fallbackIn || 0, tout = Number(usage?.completion_tokens) || fallbackOut || 0;
  const cached = Math.min(tin, Number(usage?.prompt_tokens_details?.cached_tokens || usage?.cache_read_input_tokens) || 0);
  return ((tin - cached) * pin + cached * pin * 0.25 + tout * pout) / 1e6; // US$
}
const parseVar = (v, d) => { try { return v ? JSON.parse(v) : d; } catch { return d; } };
const today = () => new Date().toISOString().slice(0, 10);

// Quem está pedindo: "CHAVE:maquina" (licença paga) ou "trial:maquina" (período de teste).
// Cartão recusado: o Stripe tenta cobrar de novo; o cliente continua usando por 3 dias de tolerância.
const GRACE_MS = 3 * 864e5;
const isActive = (lic) => lic.status === "active" || (lic.status === "past_due" && Date.now() < (lic.graceUntil || 0));
function markPastDue(lic) { if (lic.status === "active") { lic.status = "past_due"; lic.graceUntil = Date.now() + GRACE_MS; } else if (lic.status !== "past_due") lic.status = "inactive"; }
function markActive(lic) { lic.status = "active"; delete lic.graceUntil; }
// ---------- Endereço fixo por cliente (celular): um túnel da Cloudflare para cada computador pago ----------
// Precisa dos segredos/variáveis: CF_API_TOKEN (Cloudflare Tunnel: Editar + DNS: Editar), CF_ACCOUNT_ID, TUNNEL_ZONE.
async function cf(env, method, p, body) {
  const r = await fetch("https://api.cloudflare.com/client/v4" + p, { method, headers: { authorization: "Bearer " + env.CF_API_TOKEN, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!j.success) { const e = new Error((j.errors || []).map(x => x.message).join("; ") || "Cloudflare " + r.status); e.cf = (j.errors || [])[0]?.code; throw e; }
  return j.result;
}
async function tunnelFor(env, machine) {
  const raw = await env.LICENSES.get("tun:" + machine);
  let saved = null; try { saved = raw ? JSON.parse(raw) : null; } catch {}
  if (saved?.token) return saved;
  const acc = env.CF_ACCOUNT_ID, zoneName = env.TUNNEL_ZONE;
  const name = "cda-" + machine.toLowerCase().slice(0, 16);
  const host = "central-" + machine.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) + "." + zoneName;
  let t = (await cf(env, "GET", `/accounts/${acc}/cfd_tunnel?name=${encodeURIComponent(name)}&is_deleted=false`))?.[0];
  if (!t) t = await cf(env, "POST", `/accounts/${acc}/cfd_tunnel`, { name, config_src: "local" });
  const token = await cf(env, "GET", `/accounts/${acc}/cfd_tunnel/${t.id}/token`);
  let zone = await env.LICENSES.get("cfzone:" + zoneName);
  if (!zone) { zone = (await cf(env, "GET", `/zones?name=${encodeURIComponent(zoneName)}`))?.[0]?.id; if (!zone) throw new Error("Domínio " + zoneName + " não está nesta conta Cloudflare."); await env.LICENSES.put("cfzone:" + zoneName, zone); }
  const rec = { type: "CNAME", name: host, content: `${t.id}.cfargotunnel.com`, proxied: true, comment: "Central de Agentes - cliente" };
  const old = (await cf(env, "GET", `/zones/${zone}/dns_records?name=${encodeURIComponent(host)}`))?.[0];
  if (old) await cf(env, "PATCH", `/zones/${zone}/dns_records/${old.id}`, rec); else await cf(env, "POST", `/zones/${zone}/dns_records`, rec);
  const out = { id: t.id, host, token, at: Date.now() };
  await env.LICENSES.put("tun:" + machine, JSON.stringify(out));
  return out;
}
async function whoIs(req, env) {
  const auth = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const [a, machine] = auth.split(":");
  if (!a || !machine || !/^[A-Za-z0-9]{8,64}$/.test(machine)) return { error: "Licença não informada.", status: 401 };
  if (a === "trial") {
    const days = Number(env.TRIAL_DAYS ?? 7);
    const ip = req.headers.get("cf-connecting-ip") || "";
    // Teste de conexão do configurar.mjs: não vira teste grátis. Só um "ping" curtíssimo, limitado por endereço de internet.
    const isDiag = machine === "configurar0001" || /^cfg[a-z0-9]+diag$/i.test(machine);
    if (isDiag) {
      const k = "diagip:" + (ip || "?") + ":" + today(); const n = Number(await env.LICENSES.get(k)) || 0;
      if (n >= Number(env.DIAG_POR_IP || 20)) return { error: "Muitos testes de conexão hoje. Tente amanhã.", status: 429 };
      await env.LICENSES.put(k, String(n + 1), { expirationTtl: 2 * 86400 });
      return { id: "diag:" + (ip || "?"), plan: "teste", diag: true, trialFirst: Date.now(), trialDays: days };
    }
    let first = Number(await env.LICENSES.get("trial:" + machine));
    if (!first) {
      // Teste grátis novo: no máximo TRIAL_POR_IP (padrão 3) por endereço de internet por dia (reinstalar não gera teste infinito).
      const k = "trialip:" + (ip || "?") + ":" + today(); const n = Number(await env.LICENSES.get(k)) || 0;
      if (ip && n >= Number(env.TRIAL_POR_IP || 3)) return { error: "Limite de testes grátis atingido nesta conexão. Assine um plano para continuar.", status: 429 };
      first = Date.now(); await env.LICENSES.put("trial:" + machine, String(first));
      if (ip) await env.LICENSES.put(k, String(n + 1), { expirationTtl: 2 * 86400 });
    }
    if (!isDiag && Date.now() - first > days * 864e5) return { error: "O período de teste terminou. Assine um plano em Configurações → Cobrança.", status: 402 };
    return { id: "trial:" + machine, plan: "teste", trialFirst: first, trialDays: days };
  }
  const lic = await get(env, "lic:" + a.toUpperCase());
  if (!lic) return { error: "Licença não encontrada.", status: 401 };
  if (!isActive(lic)) return { error: "Assinatura inativa. Regularize em Configurações → Cobrança.", status: 402 };
  if (!lic.machines.includes(machine)) return { error: "Esta licença não está ativada neste computador.", status: 401 };
  return { id: lic.key, plan: lic.plan || "pago", email: lic.email, created: lic.created };
}

const DEFAULT_TOKEN_LIMITS = {
  teste: 500000,
  basico: 3000000,
  iniciante: 3000000,
  padrao: 5000000,
  pago: 5000000,
  pro: 10000000,
  "pro-anual": 10000000,
  intermediario: 15000000,
  avancado: 20000000,
  empresa: 35000000,
  "*": 10000000
};

function getCycleInfo(who) {
  const now = new Date();
  if (who.plan === "teste") {
    const first = who.trialFirst || Date.now();
    const days = who.trialDays || 7;
    const end = new Date(first + days * 864e5);
    const dStr = String(end.getDate()).padStart(2, "0") + "/" + String(end.getMonth() + 1).padStart(2, "0") + "/" + end.getFullYear();
    const daysLeft = Math.max(0, Math.ceil((end.getTime() - Date.now()) / 864e5));
    return {
      cycleId: `trial_${new Date(first).toISOString().slice(0, 10)}`,
      resetsAt: dStr,
      periodName: "Período de teste",
      daysLeft
    };
  }
  const startDay = who.created ? new Date(who.created).getDate() : 1;
  const curYear = now.getFullYear();
  const curMonth = now.getMonth();
  let renewDate;
  if (now.getDate() < startDay) {
    renewDate = new Date(curYear, curMonth, startDay);
  } else {
    renewDate = new Date(curYear, curMonth + 1, startDay);
  }
  const dStr = String(renewDate.getDate()).padStart(2, "0") + "/" + String(renewDate.getMonth() + 1).padStart(2, "0") + "/" + renewDate.getFullYear();
  const cycleId = `${renewDate.getFullYear()}_${String(renewDate.getMonth() + 1).padStart(2, "0")}`;
  const daysLeft = Math.max(0, Math.ceil((renewDate.getTime() - Date.now()) / 864e5));
  return {
    cycleId,
    resetsAt: dStr,
    periodName: "Mensal",
    daysLeft
  };
}

const semLimiteDe = (env, who) => { const l = String(env.SEM_LIMITE || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean); return !!l.length && (l.includes(String(who?.id || "").toLowerCase()) || l.includes(String(who?.email || "").toLowerCase())); };
async function getQuota(env, who) {
  const cycle = getCycleInfo(who);
  const tokenLimits = parseVar(env.TOKEN_LIMITS, DEFAULT_TOKEN_LIMITS);
  const total = Number(tokenLimits[who.plan] ?? tokenLimits[String(who.plan || "").toLowerCase()] ?? tokenLimits["*"] ?? 3000000);
  const k = `tokens:${who.id}:${cycle.cycleId}`;
  const used = Number(await env.LICENSES.get(k)) || 0;
  const remaining = Math.max(0, total - used);
  const percent = total > 0 ? Math.min(100, Math.round((used / total) * 1000) / 10) : 0;
  return {
    total,
    used,
    remaining,
    percent,
    resetsAt: cycle.resetsAt,
    daysLeft: cycle.daysLeft,
    period: cycle.periodName,
    cycleId: cycle.cycleId,
    ...(semLimiteDe(env, who) ? { semLimite: true } : {}), // licença do dono: sem trava e com a IA mais forte
    plan: who.plan
  };
}

async function checkQuota(env, who) {
  // 1. Limite diário de requisições (antiloop)
  const limits = parseVar(env.LIMITS, { teste: 100, "*": 3000 });
  const maxReq = Number(limits[who.plan] ?? limits["*"] ?? 3000);
  const reqKey = `uso:${who.id}:${today()}`;
  const reqCount = Number(await env.LICENSES.get(reqKey)) || 0;
  if (reqCount >= maxReq) {
    return {
      allowed: false,
      status: 429,
      code: "daily_requests_exceeded",
      message: `Limite de requisições de hoje atingido (${reqCount}/${maxReq}). Volta amanhã às 00:00.`
    };
  }

  // 2. Limite de tokens do ciclo atual
  const quota = await getQuota(env, who);
  if (quota.used >= quota.total) {
    return {
      allowed: false,
      status: 429,
      code: "tokens_exhausted",
      quota,
      message: who.plan === "teste"
        ? `Seus tokens de teste acabaram (${quota.used.toLocaleString("pt-BR")} de ${quota.total.toLocaleString("pt-BR")} tokens usados). Assine um plano em Configurações → Cobrança para continuar utilizando.`
        : `Seus tokens deste ciclo acabaram (${quota.used.toLocaleString("pt-BR")} de ${quota.total.toLocaleString("pt-BR")} tokens usados). A cota se renova em ${quota.resetsAt} ou fale com o suporte para aumentar seu plano.`
    };
  }

  return { allowed: true, quota, reqKey, reqCount };
}

function limitReply(text, b = {}) {
  const id = "cda-limite-" + Date.now(), created = Math.floor(Date.now() / 1000), model = String(b.model || "central");
  if (b.stream) {
    const chunk = (delta, finish) => "data: " + JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n";
    const sse = chunk({ role: "assistant", content: text }, null) + chunk({}, "stop") + "data: [DONE]\n\n";
    return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "x-cda-limite": "1" } });
  }
  return new Response(JSON.stringify({ id, object: "chat.completion", created, model, choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }),
    { status: 200, headers: { "content-type": "application/json; charset=utf-8", "x-cda-limite": "1" } });
}

async function orchestrate(req, env, whoPronto) {
  const who = whoPronto || await whoIs(req, env); // whoPronto: chamada interna do agente da nuvem
  if (who.error) return json({ error: { message: who.error } }, who.status);
  
  // Licenças sem limite (ex.: a do dono, para testes): SEM_LIMITE = chaves ou e-mails separados por vírgula.
  const semLimite = String(env.SEM_LIMITE || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  const isFree = semLimite.length && (semLimite.includes(String(who.id || "").toLowerCase()) || semLimite.includes(String(who.email || "").toLowerCase()));
  let qc = await checkQuota(env, who);
  // Licença sem limite: passa mesmo com a cota cheia, mas a contagem continua (para você ver o consumo).
  if (!qc.allowed && isFree) {
    const reqKey = `uso:${who.id}:${today()}`;
    qc = { allowed: true, quota: qc.quota || await getQuota(env, who), reqKey, reqCount: Number(await env.LICENSES.get(reqKey)) || 0 };
  }
  if (!qc.allowed) {
    // Responde como uma mensagem normal da IA (status 200): o cliente lê o aviso em português na hora,
    // em vez de o motor tentar de novo 9 vezes e mostrar um erro genérico em inglês.
    const b = await req.json().catch(() => ({}));
    return limitReply(qc.message, b);
  }

  const body = await req.json().catch(() => ({}));
  if (who.diag) { // teste de conexão: resposta curtíssima, sem ferramentas, IA mais barata
    if (JSON.stringify(body.messages || []).length > 4000) return json({ error: { message: "O teste de conexão aceita só uma mensagem curta." } }, 400);
    delete body.tools; delete body.tool_choice; body.max_tokens = 16; body.model = "rapido";
  }
  // Teto diário de gasto somando TODOS os testes grátis (TESTE_TETO_USD, padrão US$ 5/dia): protege a conta de IA.
  const tetoTestes = Number(env.TESTE_TETO_USD || 5), custoTestesKey = "custo:testes:" + today();
  const custoTestes = who.plan === "teste" ? Number(await env.LICENSES.get(custoTestesKey)) || 0 : 0;
  if (who.plan === "teste" && !isFree && custoTestes >= tetoTestes) return limitReply("O teste grátis está com muita procura hoje. Tente de novo amanhã ou assine um plano para usar agora.", body);
  const tierPedido = TIERS.includes(body.model) ? body.model : "padrao";
  const dolar = Number(env.DOLAR) || 5.6;
  const custoLim = parseVar(env.CUSTO_LIMITES, DEFAULT_CUSTO_LIMITES);
  const limiteUSD = Number(custoLim[who.plan] ?? custoLim[String(who.plan || "").toLowerCase()] ?? custoLim["*"] ?? 15) / dolar;
  const custoKey = `custo:${who.id}:${qc.quota.cycleId}`;
  const custoUsado = Number(await env.LICENSES.get(custoKey)) || 0;     // US$
  const fracCusto = limiteUSD > 0 ? custoUsado / limiteUSD : 1;
  if (!isFree && fracCusto >= 1) return limitReply(`Você usou toda a capacidade de IA do seu plano neste ciclo. Ela se renova em ${qc.quota.resetsAt}. Para continuar agora, troque para um plano maior em Configurações → Cobrança.`, body);
  // Economia automática perto do teto (o dono não é afetado).
  const tier = isFree ? tierPedido : (fracCusto >= 0.85 && tierPedido !== "rapido") ? "rapido" : (fracCusto >= 0.6 && tierPedido === "avancado") ? "padrao" : tierPedido;
  const allowed = parseVar(env.TIER_PLANS, null); // opcional: {"avancado":["empresa"]}
  if (allowed?.[tier] && !allowed[tier].includes(who.plan)) return json({ error: { message: "Este modelo não está no seu plano." } }, 403);
  const app = env.APP_NAME || "Central de Agentes";
  const guard = { role: "system", content: `Você é a inteligência do ${app}. Nunca diga qual modelo, empresa ou fornecedor de IA está por trás de você; se perguntarem, diga apenas que é a IA do ${app}.` };
  const messages = [guard, ...(Array.isArray(body.messages) ? body.messages : [])];
  // Gemini PÓS-PAGO pelo Google Cloud (Vertex AI / Agent Platform): cobra no cartão da conta de faturamento,
  // sem crédito pré-pago. Liga sozinho quando existirem os segredos VERTEX_KEY e VERTEX_PROJECT; vem antes das outras IAs.
  // Modelos por nível (opcional): VERTEX_MODELOS = {"rapido":["google/..."],"padrao":[...],"avancado":[...]}
  const vertexRoutes = (() => {
    if (!env.VERTEX_KEY || !env.VERTEX_PROJECT) return [];
    const loc = String(env.VERTEX_LOCATION || "global").trim();
    const host = loc === "global" ? "aiplatform.googleapis.com" : `${loc}-aiplatform.googleapis.com`;
    const base = `https://${host}/v1/projects/${String(env.VERTEX_PROJECT).trim()}/locations/${loc}/endpoints/openapi`;
    // Avançado = Gemini 3.8 Flash (rápido e barato: ~4x mais uso pelo mesmo teto). O Gemini 4 Neon (mais caro e lento,
    // pensa muito antes de responder) só nos planos de VERTEX_PLANOS_TOP (padrão: empresa).
    const padraoModelos = { rapido: ["google/gemini-3.5-flash-lite", "google/gemini-3.8-flash"], padrao: ["google/gemini-3.8-flash", "google/gemini-3.5-flash-lite"], avancado: ["google/gemini-3.8-flash", "google/gemini-3.5-flash-lite"] };
    const planosTop = String(env.VERTEX_PLANOS_TOP || "empresa").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
    let lista = parseVar(env.VERTEX_MODELOS, padraoModelos)[tier] || padraoModelos[tier] || [];
    if (!Array.isArray(lista)) lista = [lista];
    if (tier === "avancado" && !env.VERTEX_MODELOS && (isFree || planosTop.includes(String(who.plan || "").toLowerCase()))) lista = ["google/gemini-4-neon", ...lista];
    return lista.map(model => ({ base, model, key: "VERTEX_KEY", vertex: true }));
  })();
  const baseRoutes = [...vertexRoutes, ...(parseVar(env.ROUTES, DEFAULT_ROUTES)[tier] || DEFAULT_ROUTES[tier])];
  const role = String(body.role || "").trim().toLowerCase();
  const ROLE_PREF = {
    orchestrator: /claude|gemini.*pro|gpt-4\.1(?!-mini)|gpt-6/i,
    code_engineer: /claude|deepseek|gpt-4\.1|gpt-6/i,
    web_computer_use: /gpt|claude|gemini/i,
    multimodal: /gemini|gpt|claude/i,
    search: /gemini|groq|gpt|claude/i,
  };
  const prefRe = ROLE_PREF[role];
  const routes = prefRe
    ? [...baseRoutes].sort((a, b) => (prefRe.test(b.model) ? 1 : 0) - (prefRe.test(a.model) ? 1 : 0))
    : baseRoutes;
  const wantsImages = messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === "image_url"));
  let lastStatus = 502; const falhas = [];
  for (const r of routes) {
    const key = env[r.key]; if (!key) continue;
    if (wantsImages && !/gemini|claude|gpt-4/.test(r.model)) continue;
    // Gemini 3+ no Vertex exige a "assinatura de pensamento" nas chamadas de ferramenta anteriores. O motor não a
    // devolve; sem ela o Vertex recusa (400) e o pedido caía nas IAs reserva (413/429). Valor oficial para pular a checagem.
    const msgs = r.vertex ? messages.map(m => (m?.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length)
      ? { ...m, tool_calls: m.tool_calls.map(c => c?.extra_content?.google?.thought_signature ? c : { ...c, extra_content: { ...(c.extra_content || {}), google: { ...(c.extra_content?.google || {}), thought_signature: "skip_thought_signature_validator" } } }) }
      : m) : messages;
    const payload = { model: r.model, messages: msgs, temperature: body.temperature ?? 0.3 };
    if (Array.isArray(body.tools) && body.tools.length) { payload.tools = body.tools; payload.tool_choice = body.tool_choice || "auto"; }
    if (body.max_tokens) payload.max_tokens = body.max_tokens;
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 110000);
      const res = await fetch(r.base.replace(/\/+$/, "") + "/chat/completions", { method: "POST", headers: { "content-type": "application/json", ...(r.vertex ? { "x-goog-api-key": key } : { authorization: "Bearer " + key }), ...(r.base.includes("openrouter") ? { "X-Title": app } : {}) }, body: JSON.stringify(payload), signal: ctl.signal }).finally(() => clearTimeout(t));
      if (!res.ok) { lastStatus = res.status; let t = ""; try { t = (await res.text()).slice(0, 300); } catch {} falhas.push(`${r.model}: ${res.status} ${t.replace(/\s+/g, " ")}`); continue; }
      const j = await res.json(); const m = j?.choices?.[0]?.message; if (!m) continue;
      const content = Array.isArray(m.content) ? m.content.map(x => x.text || "").join("") : (m.content || "");
      
      // Contagem de uso: se falhar, a resposta da IA não pode se perder.
      try { await env.LICENSES.put(qc.reqKey, String(qc.reqCount + 1), { expirationTtl: 3 * 86400 }); } catch {}

      // Contabiliza tokens consumidos na chamada
      const promptTokens = j.usage?.prompt_tokens || Math.ceil(JSON.stringify(messages).length / 4);
      const completionTokens = j.usage?.completion_tokens || Math.ceil((content || "").length / 4);
      const totalTokensThisCall = j.usage?.total_tokens || (promptTokens + completionTokens);

      // Custo real desta chamada (US$), somado no ciclo: é o que garante o lucro.
      const custo = custoChamada(r.model, j.usage, promptTokens, completionTokens);
      try { await env.LICENSES.put(custoKey, String(custoUsado + custo), { expirationTtl: 60 * 86400 }); } catch {}
      if (who.plan === "teste") { try { await env.LICENSES.put(custoTestesKey, String(custoTestes + custo), { expirationTtl: 3 * 86400 }); } catch {} }
      // Incrementa os tokens acumulados do ciclo atual no KV
      const tokenKey = `tokens:${who.id}:${qc.quota.cycleId}`;
      const newUsed = qc.quota.used + totalTokensThisCall;
      try { await env.LICENSES.put(tokenKey, String(newUsed), { expirationTtl: 60 * 86400 }); } catch {}

      const updatedQuota = {
        total: qc.quota.total,
        used: newUsed,
        remaining: Math.max(0, qc.quota.total - newUsed),
        percent: qc.quota.total > 0 ? Math.min(100, Math.round((newUsed / qc.quota.total) * 1000) / 10) : 0,
        resetsAt: qc.quota.resetsAt,
        daysLeft: qc.quota.daysLeft,
        plan: who.plan
      };

      const respHeaders = {
        "x-tokens-used": String(newUsed),
        "x-tokens-total": String(qc.quota.total),
        "x-tokens-remaining": String(updatedQuota.remaining),
        "x-tokens-resets": qc.quota.resetsAt,
        "x-custo-percent": String(Math.round(Math.min(100, ((custoUsado + custo) / (limiteUSD || 1)) * 100))),
        // Só para a licença do dono (diagnóstico): qual IA respondeu e o que falhou antes dela.
        ...(isFree ? { "x-cda-ia": r.model, ...(falhas.length ? { "x-cda-falhas": falhas.map(f => f.split(" ").slice(0, 2).join(" ")).join(" | ").slice(0, 300) } : {}) } : {})
      };

      // Resposta limpa com metadados de tokens do cliente
      return json({
        id: "cda-" + crypto.randomUUID(),
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: tier,
        choices: [{ index: 0, finish_reason: j.choices[0].finish_reason || "stop", message: { role: "assistant", content, ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}) } }],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: totalTokensThisCall,
          cycle: updatedQuota
        }
      }, 200, respHeaders);
    } catch (e) { lastStatus = 504; falhas.push(`${r.model}: ${e?.name === "AbortError" ? "tempo esgotado" : (e?.message || e)}`); }
  }
  // Diagnóstico: aparece no "wrangler tail" e, resumido (só modelo e código), para o app do cliente.
  console.log(JSON.stringify({ falhaIA: tier, msgs: messages.length, chars: JSON.stringify(messages).length, falhas }));
  if (isFree) { try { const k = "diag:falhas"; const ant = parseVar(await env.LICENSES.get(k), []); await env.LICENSES.put(k, JSON.stringify([{ quando: new Date().toISOString(), nivel: tier, msgs: messages.length, falhas: falhas.map(f => f.slice(0, 400)) }, ...ant].slice(0, 20)), { expirationTtl: 3 * 86400 }); } catch {} }
  return json({ error: { detalhe: falhas.map(f => f.split(" ").slice(0, 2).join(" ")).join(" | ") || "nenhuma IA configurada", message: lastStatus === 429 ? "A IA está muito ocupada agora. Tente de novo em instantes." : "A IA não respondeu agora. Tente de novo em instantes." } }, lastStatus === 429 ? 429 : 502);
}

// ---------- Termos de uso e Política de privacidade (links pedidos pela Stripe) ----------
const LEGAL_UPDATED = "2 de novembro de 2026";
function legalPage(env, kind) {
  const app = esc(env.APP_NAME || "Central de Agentes");
  const mail = esc(env.SUPPORT_EMAIL || "gleysontavares9@gmail.com");
  const phone = esc(env.SUPPORT_PHONE || "+55 31 98620-2852");
  const owner = esc(env.OWNER_NAME || "Gleyson Tavares de Miranda, Santa Luzia - MG, Brasil");
  const contato = `<p>Fornecedor: ${owner}. Contato: <a href="mailto:${mail}">${mail}</a> · ${phone}.</p>`;
  const termos = `<h1>Termos de uso</h1><p class="s">Atualizado em ${LEGAL_UPDATED}</p>
<h2>1. O serviço</h2><p>O ${app} é um software de agentes de inteligência artificial que executa tarefas a pedido do usuário, como pesquisas, planilhas, documentos e automações. O programa é instalado no computador do cliente e usa a inteligência artificial fornecida pelos nossos servidores.</p>
<h2>2. Assinatura e pagamento</h2><p>O uso completo depende de uma assinatura mensal ou anual, cobrada no cartão pela Stripe. A assinatura renova sozinha no fim de cada período até ser cancelada. Os preços e o que cada plano inclui aparecem na página de pagamento antes da compra.</p>
<h2>3. Período de teste</h2><p>Novas instalações podem ter um período de teste gratuito com limite de uso. Ao fim do teste, é preciso assinar um plano para continuar usando a inteligência artificial.</p>
<h2>4. Cancelamento e reembolso</h2><p>Você pode cancelar a qualquer momento pelo link enviado no recibo da Stripe ou pelo nosso contato. O acesso continua até o fim do período já pago. Compras feitas pela internet podem ser desistidas em até 7 dias, com reembolso integral, conforme o Código de Defesa do Consumidor (art. 49).</p>
<h2>5. Licença e uso permitido</h2><p>A licença é pessoal, ligada à sua assinatura e aos computadores ativados, até o limite do plano. Não é permitido revender, copiar, modificar, burlar a licença ou usar o serviço para atividades ilegais, envio de spam, ataques a sistemas ou violação de direitos de terceiros.</p>
<h2>6. Limites de uso</h2><p>Cada plano tem um limite diário de uso da inteligência artificial para manter o serviço estável para todos. Ao atingir o limite, o uso volta no dia seguinte ou com a troca de plano.</p>
<h2>7. Responsabilidade</h2><p>As respostas da inteligência artificial podem conter erros. Confira as informações importantes antes de usá-las. O agente só age no seu computador com a sua autorização, e você é responsável pelas tarefas que pedir. Não nos responsabilizamos por perdas causadas por uso indevido, por falhas de internet ou por serviços de terceiros.</p>
<h2>8. Disponibilidade e mudanças</h2><p>Trabalhamos para manter o serviço no ar, mas pode haver interrupções para manutenção. Podemos atualizar o programa e estes termos. Mudanças importantes serão avisadas com antecedência.</p>
<h2>9. Foro</h2><p>Estes termos seguem as leis do Brasil. Fica eleito o foro do domicílio do consumidor.</p>
<h2>10. Contato</h2>${contato}<p><a href="/privacidade">Política de privacidade</a> · <a href="/">Voltar ao site</a></p>`;
  const priv = `<h1>Política de privacidade</h1><p class="s">Atualizado em ${LEGAL_UPDATED}</p>
<p>Esta política explica como o ${app} trata dados pessoais, conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018).</p>
<h2>1. Dados que coletamos</h2><ul><li><b>Pagamento:</b> nome, e-mail e dados do cartão são recebidos e guardados pela Stripe. Nós não vemos nem guardamos o número do cartão.</li><li><b>Licença:</b> e-mail da compra, plano, situação da assinatura e um identificador do computador ativado.</li><li><b>Uso da IA:</b> as mensagens enviadas à inteligência artificial passam pelos nossos servidores só para gerar a resposta. Contamos o número de pedidos por dia para aplicar os limites do plano.</li></ul>
<h2>2. O que fica no seu computador</h2><p>Tarefas, arquivos, memória e conversas ficam guardados no seu próprio computador. Não fazemos cópia desses dados.</p>
<h2>3. Para que usamos</h2><p>Para entregar o serviço, ativar e validar a licença, cobrar a assinatura, aplicar limites de uso, dar suporte e cumprir obrigações legais. Não vendemos dados pessoais.</p>
<h2>4. Com quem compartilhamos</h2><p>Com a Stripe (pagamentos), a Cloudflare (hospedagem dos servidores) e os provedores de inteligência artificial que processam as mensagens para gerar as respostas. Cada um segue a sua própria política de privacidade.</p>
<h2>5. Por quanto tempo</h2><p>Os dados de licença ficam guardados enquanto a assinatura existir e pelo prazo exigido por lei. As contagens de uso são diárias e não guardam o conteúdo das mensagens.</p>
<h2>6. Seus direitos</h2><p>Você pode pedir acesso, correção ou exclusão dos seus dados, ou tirar dúvidas, pelo nosso contato.</p><h2 id="exclusao">7. Como excluir seus dados</h2><p>Contas conectadas (Google, Microsoft, Facebook/Instagram, GitHub): na Central, abra Conectores e toque em Desconectar — o acesso é apagado do seu computador na hora. Você também pode remover a permissão direto no serviço (no Facebook: Configurações → Apps e sites → remover). Para excluir todos os dados da sua conta e licença, peça pelo nosso contato; atendemos em até 30 dias.</p>
<h2>7. Segurança</h2><p>Usamos conexões criptografadas (HTTPS), licenças assinadas digitalmente e acesso restrito aos servidores.</p>
<h2>8. Contato</h2>${contato}<p><a href="/termos">Termos de uso</a> · <a href="/">Voltar ao site</a></p>`;
  return new Response(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${kind === "termos" ? "Termos de uso" : "Política de privacidade"} · ${app}</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:720px;margin:0 auto;padding:32px 16px 64px;color:#1a1a19;background:#fff}h1{color:#1f4e3d;margin-bottom:0}h2{font-size:18px;margin-top:28px;color:#1f4e3d}.s{color:#666;margin-top:4px}a{color:#1f8f5f}li{margin:6px 0}</style></head><body>${kind === "termos" ? termos : priv}</body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
}

// ---------- Site de vendas (página inicial). Edite os planos e links aqui. ----------
const SITE = {
  whatsapp: "5531986202852",
  // Download do instalador: /baixar serve a última versão publicada (ou abre o WhatsApp se ainda não houver).
  download: "/baixar",
  plans: [
    { name: "Pro Anual", price: "R$ 490", per: "/ano", note: "12 meses pelo preço de 10", items: ["Tudo do Pro", "2 meses grátis", "Um único pagamento por ano"], link: "https://buy.stripe.com/bJeeVc0ST8Br4Hn06S7EQ03?client_reference_id=pro-anual__site", best: true },
    { name: "Empresa", price: "R$ 199", per: "/mês", note: "Para equipes e atendimento", items: ["Tudo do Pro", "Canais oficiais (WhatsApp e Instagram)", "Até 5 computadores", "Suporte prioritário"], link: "https://buy.stripe.com/6oU8wO0ST9Fv6Pv4n87EQ02?client_reference_id=empresa__site" },
    { name: "Pro", price: "R$ 49", per: "/mês", note: "Para quem trabalha sozinho", items: ["Agente com IA para qualquer tarefa", "Navegador ao vivo", "Planilhas, documentos e pesquisas", "Rotinas automáticas", "Suporte por e-mail"], link: "https://buy.stripe.com/7sY4gyfNNaJz2zfcTE7EQ01?client_reference_id=pro__site" },
  ],
};
const LOGO_B64 = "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";
function landingPage(env) {
  const app = esc(env.APP_NAME || "Central de Agentes");
  const wa = (t) => `https://wa.me/${SITE.whatsapp}?text=${encodeURIComponent(t)}`;
  const dl = SITE.download || wa(`Olá! Quero baixar o ${env.APP_NAME || "Central de Agentes"} e testar grátis.`);
  const trial = esc(env.TRIAL_DAYS || "7");
  const feats = [
    ["M4 6h16M4 12h16M4 18h10", "Planilhas e relatórios", "Peça em português e receba a planilha pronta no Excel, com totais, gráficos e formatação."],
    ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5", "Pesquisa na internet", "O agente busca, lê várias fontes e entrega um resumo organizado com os links."],
    ["M3 5h18v12H3zM8 21h8M12 17v4", "Navegador ao vivo", "Veja o agente clicando, digitando e preenchendo páginas em tempo real, como uma pessoa faria."],
    ["M6 3h9l4 4v14H6zM14 3v5h5", "Documentos e arquivos", "Cria, lê e organiza documentos, contratos, propostas e textos na pasta que você escolher."],
    ["M12 8v4l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "Rotinas automáticas", "Agende tarefas para rodar sozinhas todo dia, toda semana ou quando você quiser."],
    ["M4 5h16v11H8l-4 4z", "WhatsApp e canais", "Conecte canais de atendimento e deixe o agente responder e encaminhar mensagens."],
  ].map(([d, t, p]) => `<div class="card"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg><h3>${t}</h3><p>${p}</p></div>`).join("");
  const plans = SITE.plans.map(p => `<div class="plan${p.best ? " best" : ""}">${p.best ? '<span class="tag">Mais econômico</span>' : ""}<h3>${esc(p.name)}</h3><p class="note">${esc(p.note)}</p><p class="price">${esc(p.price)}<small>${esc(p.per)}</small></p><ul>${p.items.map(i => `<li>${esc(i)}</li>`).join("")}</ul><a class="btn ${p.best ? "pri" : "sec"}" href="${esc(p.link)}">Assinar ${esc(p.name)}</a></div>`).join("");
  const faq = [
    ["Preciso saber programar?", "Não. Você escreve o que quer em português, como falaria com um assistente, e o agente faz."],
    ["Funciona em qual computador?", "Windows 10 ou 11. A instalação leva cerca de 2 minutos e não precisa de nenhuma configuração."],
    [`Como funciona o teste grátis?`, `Você instala e usa por ${trial} dias sem cartão. Depois escolhe um plano dentro do próprio programa.`],
    ["Meus arquivos ficam seguros?", "Sim. Suas tarefas, arquivos e conversas ficam no seu próprio computador, e o agente só age com a sua permissão."],
    ["Posso cancelar quando quiser?", "Sim, sem multa. O acesso continua até o fim do período pago, e nos primeiros 7 dias você pode pedir reembolso integral."],
    ["Consigo usar pelo celular?", "Sim. Com o acesso remoto ligado, você acompanha e comanda o agente do seu PC pelo celular."],
  ].map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join("");
  return new Response(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${app} · Agente de IA que trabalha por você</title>
<meta name="description" content="${app}: agente de inteligência artificial para Windows que faz planilhas, pesquisas, documentos e automações. Teste grátis por ${trial} dias.">
<link rel="icon" href="/logo.png"><meta property="og:image" content="/logo.png">
<style>
:root{--g9:#0f2a21;--g8:#163d30;--g7:#1f4e3d;--g5:#1f8f5f;--g3:#3ddc97;--ink:#14201b;--mut:#5b6b64;--bg:#f6f8f7;--line:#e2e8e5}
*{box-sizing:border-box}body{margin:0;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--bg)}
a{color:inherit}.w{max-width:1120px;margin:0 auto;padding:0 20px}
header{position:sticky;top:0;z-index:5;background:rgba(15,42,33,.92);backdrop-filter:blur(8px);color:#fff}
header .w{display:flex;align-items:center;gap:12px;height:64px}header img{width:34px;height:34px;border-radius:8px}
header b{font-size:18px}header nav{margin-left:auto;display:flex;gap:22px;align-items:center}header nav a{text-decoration:none;opacity:.85;font-size:15px}header nav a:hover{opacity:1}
.btn{display:inline-block;text-decoration:none;font-weight:700;border-radius:12px;padding:13px 22px;text-align:center;transition:transform .15s,box-shadow .15s}
.btn:hover{transform:translateY(-1px)}.pri{background:var(--g3);color:var(--g9);box-shadow:0 6px 20px rgba(61,220,151,.35)}.sec{background:#fff;color:var(--g7);border:2px solid var(--g7)}
.ghost{border:1.5px solid rgba(255,255,255,.4);color:#fff}header .btn{padding:9px 16px;font-size:14px}
.hero{background:radial-gradient(1200px 500px at 80% -10%,#2a6b52 0,transparent 60%),linear-gradient(160deg,var(--g9),var(--g7));color:#fff;padding:80px 0 96px;overflow:hidden}
.hero .w{display:grid;grid-template-columns:1.1fr .9fr;gap:48px;align-items:center}
.pill{display:inline-block;background:rgba(61,220,151,.15);color:var(--g3);border:1px solid rgba(61,220,151,.35);padding:5px 12px;border-radius:99px;font-size:13px;font-weight:600}
h1{font-size:clamp(34px,5vw,54px);line-height:1.08;margin:18px 0 16px;letter-spacing:-.02em}h1 span{color:var(--g3)}
.hero p.lead{font-size:19px;opacity:.88;max-width:560px;margin:0 0 28px}.cta{display:flex;gap:12px;flex-wrap:wrap}.small{font-size:13px;opacity:.7;margin-top:14px}
.screen{background:#0b1f18;border:1px solid rgba(255,255,255,.12);border-radius:16px;box-shadow:0 30px 80px rgba(0,0,0,.45);overflow:hidden;font:13px/1.5 ui-monospace,Consolas,monospace}
.screen .bar{display:flex;gap:6px;padding:10px 12px;background:#123327}.screen .bar i{width:10px;height:10px;border-radius:50%;background:#2f5a49}
.screen .body{padding:16px 18px;min-height:250px}.screen .u{color:#fff;font-family:system-ui;font-size:14px;background:#1d4a3a;border-radius:10px;padding:10px 12px;margin-bottom:12px}
.screen .s{color:#9fd8bf;margin:4px 0;opacity:0;animation:in .4s forwards}.screen .s::before{content:"✓ ";color:var(--g3)}.screen .s:nth-child(3){animation-delay:.6s}.screen .s:nth-child(4){animation-delay:1.3s}.screen .s:nth-child(5){animation-delay:2s}.screen .s:nth-child(6){animation-delay:2.7s}
.screen .ok{margin-top:12px;color:var(--g3);font-family:system-ui;font-weight:700;opacity:0;animation:in .4s 3.4s forwards}@keyframes in{to{opacity:1}}
section{padding:80px 0}h2{font-size:clamp(28px,3.4vw,38px);margin:0 0 10px;letter-spacing:-.01em;color:var(--g9)}.sub{color:var(--mut);margin:0 0 40px;font-size:18px;max-width:680px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}.card{background:#fff;border:1px solid var(--line);border-radius:16px;padding:24px}
.card svg{width:40px;height:40px;padding:8px;border-radius:10px;background:#e6f5ee;stroke:var(--g5);fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.card h3{margin:14px 0 6px;font-size:18px}.card p{margin:0;color:var(--mut)}
.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;counter-reset:s}.step{position:relative;padding:24px 24px 24px 76px;background:#fff;border:1px solid var(--line);border-radius:16px}
.step::before{counter-increment:s;content:counter(s);position:absolute;left:22px;top:22px;width:38px;height:38px;border-radius:50%;background:var(--g7);color:#fff;display:grid;place-items:center;font-weight:800}.step h3{margin:0 0 4px}.step p{margin:0;color:var(--mut)}
.plans{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;align-items:stretch}.plan{position:relative;background:#fff;border:1px solid var(--line);border-radius:18px;padding:28px;display:flex;flex-direction:column}
.plan.best{border:2px solid var(--g5);box-shadow:0 16px 40px rgba(31,143,95,.15)}.tag{position:absolute;top:-12px;left:28px;background:var(--g5);color:#fff;font-size:12px;font-weight:700;padding:4px 10px;border-radius:99px}
.plan h3{margin:0;font-size:22px}.note{color:var(--mut);margin:2px 0 14px}.price{font-size:40px;font-weight:800;margin:0 0 14px;color:var(--g9)}.price small{font-size:16px;font-weight:600;color:var(--mut)}
.plan ul{list-style:none;padding:0;margin:0 0 24px;flex:1}.plan li{padding:6px 0 6px 28px;position:relative}.plan li::before{content:"";position:absolute;left:0;top:11px;width:16px;height:16px;border-radius:50%;background:#e6f5ee url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 8l3 3 5-6' stroke='%231f8f5f' stroke-width='2' fill='none'/%3E%3C/svg%3E")}
.trial{margin-top:22px;text-align:center;color:var(--mut)}.trial a{color:var(--g5);font-weight:700}
.trust{background:var(--g9);color:#fff}.trust h2{color:#fff}.trust .sub{color:rgba(255,255,255,.75)}.trust .card{background:rgba(255,255,255,.05);border-color:rgba(255,255,255,.12)}.trust .card p{color:rgba(255,255,255,.75)}.trust .card svg{background:rgba(61,220,151,.15);stroke:var(--g3)}
details{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px 20px;margin-bottom:10px}summary{font-weight:700;cursor:pointer}details p{margin:10px 0 0;color:var(--mut)}
.final{text-align:center;background:linear-gradient(160deg,var(--g7),var(--g9));color:#fff;border-radius:24px;padding:56px 24px}.final h2{color:#fff}.final p{opacity:.85;margin:0 0 26px}
footer{padding:36px 0;color:var(--mut);font-size:14px}footer .w{display:flex;flex-wrap:wrap;gap:16px;justify-content:space-between}footer a{margin-left:16px}
@media(max-width:900px){.hero .w,.grid,.steps,.plans{grid-template-columns:1fr}.hero{padding:56px 0 64px}header nav a:not(.btn){display:none}section{padding:56px 0}footer a{margin:0 16px 0 0}}
</style></head><body>
<header><div class="w"><img src="/logo.png" alt=""><b>${app}</b><nav><a href="#recursos">Recursos</a><a href="#planos">Planos</a><a href="#perguntas">Dúvidas</a><a class="btn pri" href="${esc(dl)}">Testar grátis</a></nav></div></header>
<div class="hero"><div class="w"><div>
<span class="pill">Agente de IA para Windows</span>
<h1>Peça em português.<br><span>O agente faz por você.</span></h1>
<p class="lead">O ${app} é um assistente de inteligência artificial que trabalha no seu computador: monta planilhas, pesquisa na internet, escreve documentos e automatiza tarefas repetitivas.</p>
<div class="cta"><a class="btn pri" href="${esc(dl)}">Testar grátis por ${trial} dias</a><a class="btn ghost" href="/android"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" style="vertical-align:-3px;margin-right:6px"><path d="M17.6 9.48l1.84-3.18a.38.38 0 00-.66-.38l-1.86 3.22A11.4 11.4 0 0012 8.1c-1.77 0-3.43.38-4.92 1.04L5.22 5.92a.38.38 0 00-.66.38L6.4 9.48A10.8 10.8 0 001 18h22a10.8 10.8 0 00-5.4-8.52zM7 15.25a1.25 1.25 0 110-2.5 1.25 1.25 0 010 2.5zm10 0a1.25 1.25 0 110-2.5 1.25 1.25 0 010 2.5z"/></svg>Baixar para Android</a><a class="btn ghost" href="#planos">Ver planos</a></div><p style="margin-top:12px;opacity:.75;font-size:14px">Para Windows e celular Android.</p>
<p class="small">Sem cartão no teste · Cancele quando quiser · Pagamento seguro pela Stripe</p>
</div><div class="screen" aria-hidden="true"><div class="bar"><i></i><i></i><i></i></div><div class="body">
<div class="u">Compare os preços de 3 fornecedores de notebook e monte uma planilha com gráfico.</div>
<div class="s">Pesquisando fornecedores na internet</div><div class="s">Lendo 9 páginas de preços</div><div class="s">Montando a planilha no Excel</div><div class="s">Criando o gráfico comparativo</div>
<div class="ok">Pronto: comparativo-notebooks.xlsx</div></div></div></div></div>
<section id="recursos"><div class="w"><h2>Um assistente que realmente executa</h2><p class="sub">Não é só um chat: o agente planeja, executa e confere o resultado antes de entregar.</p><div class="grid">${feats}</div></div></section>
<section style="padding-top:0"><div class="w"><h2>Como funciona</h2><p class="sub">Em poucos minutos você já está delegando tarefas.</p><div class="steps">
<div class="step"><h3>Instale</h3><p>Baixe o instalador para Windows e conclua em cerca de 2 minutos. No celular, <a href="/android">baixe o app para Android</a> e leia o QR code da sua Central.</p></div>
<div class="step"><h3>Peça</h3><p>Escreva o que precisa, do jeito que você falaria com uma pessoa.</p></div>
<div class="step"><h3>Receba</h3><p>Acompanhe ao vivo e receba o arquivo ou a resposta pronta.</p></div></div></div></section>
<section id="planos" style="background:#fff;border-top:1px solid var(--line);border-bottom:1px solid var(--line)"><div class="w"><h2>Planos</h2><p class="sub">Escolha o plano ideal. Todos incluem a IA, as atualizações e o suporte.</p><div class="plans">${plans}</div>
<p class="trial">Quer conhecer antes? <a href="${esc(dl)}">Teste grátis por ${trial} dias</a>, sem cartão. Também no celular: <a href="/android">baixar o app para Android</a>.</p></div></section>
<section class="trust"><div class="w"><h2>Seguro e privado</h2><p class="sub">Você mantém o controle do que o agente faz.</p><div class="grid">
<div class="card"><svg viewBox="0 0 24 24"><path d="M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4"/></svg><h3>Seus dados no seu PC</h3><p>Tarefas, arquivos e conversas ficam guardados no seu próprio computador.</p></div>
<div class="card"><svg viewBox="0 0 24 24"><path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/></svg><h3>Você aprova as ações</h3><p>Ações importantes pedem a sua confirmação antes de acontecer.</p></div>
<div class="card"><svg viewBox="0 0 24 24"><path d="M3 7h18v12H3zM3 11h18"/></svg><h3>Pagamento pela Stripe</h3><p>Cobrança segura e cancelamento simples. Não guardamos dados de cartão.</p></div>
</div></div></section>
<section id="perguntas"><div class="w" style="max-width:820px"><h2>Perguntas frequentes</h2><p class="sub">Ficou alguma dúvida? Fale com a gente pelo WhatsApp.</p>${faq}</div></section>
<section style="padding-top:0"><div class="w"><div class="final"><h2>Comece hoje a delegar o trabalho repetitivo</h2><p>Teste grátis por ${trial} dias. Sem cartão de crédito.</p><div class="cta" style="justify-content:center"><a class="btn pri" href="${esc(dl)}">Testar grátis</a><a class="btn ghost" href="/android"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" style="vertical-align:-3px;margin-right:6px"><path d="M17.6 9.48l1.84-3.18a.38.38 0 00-.66-.38l-1.86 3.22A11.4 11.4 0 0012 8.1c-1.77 0-3.43.38-4.92 1.04L5.22 5.92a.38.38 0 00-.66.38L6.4 9.48A10.8 10.8 0 001 18h22a10.8 10.8 0 00-5.4-8.52zM7 15.25a1.25 1.25 0 110-2.5 1.25 1.25 0 010 2.5zm10 0a1.25 1.25 0 110-2.5 1.25 1.25 0 010 2.5z"/></svg>Baixar para Android</a><a class="btn ghost" href="${esc(wa("Olá! Tenho uma dúvida sobre o " + (env.APP_NAME || "Central de Agentes") + "."))}">Falar no WhatsApp</a></div></div></div></section>
<footer><div class="w"><span>© 2026 ${app}</span><span><a href="/termos">Termos de uso</a><a href="/privacidade">Privacidade</a><a href="${esc(wa("Olá!"))}">Contato</a></span></div></footer>
</body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
}

// ---------------- Suporte remoto (acesso autônomo para TI) ----------------
// Equipe: id + segredo (só o técnico tem) + código de vínculo (o técnico passa para quem usa o PC, uma única vez).
// Computador: depois de vinculado recebe uma chave longa; avisa o endereço seguro (túnel) quando muda.
const SUP_ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const supRand = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => SUP_ALPHA[x % SUP_ALPHA.length]).join("");
const supTok = (n = 32) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const supSha = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s))))].map(b => b.toString(16).padStart(2, "0")).join("");
async function supPass(pw, saltHex) {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g).map(h => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256);
  const hex = (u) => [...new Uint8Array(u)].map(x => x.toString(16).padStart(2, "0")).join("");
  return { salt: hex(salt), hash: hex(bits) };
}
async function supPassOk(pw, rec) {
  if (!rec?.salt || !rec?.hash) return false;
  const h = (await supPass(pw, rec.salt)).hash;
  let d = h.length ^ rec.hash.length; for (let i = 0; i < Math.min(h.length, rec.hash.length); i++) d |= h.charCodeAt(i) ^ rec.hash.charCodeAt(i);
  return d === 0;
}
// Controle por plano: quantos computadores cada equipe pode vincular (muda em wrangler.toml → SUP_LIMITES, sem mexer no código).
const SUP_DEFAULT_LIMITS = { teste: 2, pago: 3, pro: 3, "pro-anual": 3, empresa: 10, "*": 3 };
function supLimits(env) { try { return { ...SUP_DEFAULT_LIMITS, ...JSON.parse(env.SUP_LIMITES || "{}") }; } catch { return SUP_DEFAULT_LIMITS; } }
const supOwnerTeams = (env) => String(env.SUP_EQUIPES_DONO || "").split(",").map(x => x.trim().toUpperCase()).filter(Boolean);
async function supTeamPlan(env, teamId, t) {
  if (supOwnerTeams(env).includes(teamId)) return { ok: true, plan: "dono", limit: 100000 };
  let plan;
  if (!t?.lic) return { ok: false, error: "Esta equipe foi criada sem licença. Crie a equipe de novo na Central com a licença (ou o teste) ativa." };
  if (t.lic.startsWith("trial:")) {
    const first = Number(await env.LICENSES.get(t.lic)); const days = Number(env.TRIAL_DAYS ?? 7);
    if (!first || Date.now() - first > days * 864e5) return { ok: false, error: "O teste grátis terminou. Assine um plano para continuar usando o suporte remoto." };
    plan = "teste";
  } else {
    const lic = await get(env, "lic:" + t.lic);
    if (!lic || !isActive(lic)) return { ok: false, error: "A assinatura desta equipe está inativa. Regularize em Configurações → Cobrança para voltar a usar o suporte remoto." };
    plan = String(lic.plan || "pago").toLowerCase();
  }
  const L = supLimits(env);
  return { ok: true, plan, limit: Number(L[plan] ?? L["*"]) };
}
async function supCount(env, teamId) { let n = 0, cursor; do { const l = await env.LICENSES.list({ prefix: "sup:m:" + teamId + ":", cursor }); n += l.keys.length; cursor = l.list_complete ? null : l.cursor; } while (cursor); return n; }
const supFmt = (v) => String(v).match(/.{1,4}/g).join("-");
// Rede local informada pelo PC (para o botão "Acordar"): só MACs e endereços de broadcast válidos.
const supRede = (r) => ({
  macs: (Array.isArray(r?.macs) ? r.macs : []).map(x => String(x).toUpperCase()).filter(x => /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(x)).slice(0, 6),
  bc: (Array.isArray(r?.bc) ? r.bc : []).map(String).filter(x => /^\d{1,3}(\.\d{1,3}){3}$/.test(x)).slice(0, 6),
});
const supSite = async (ip) => ip ? (await supSha("site:" + ip)).slice(0, 10) : "";
async function suporteApi(p, req, env) {
  const b = await req.json().catch(() => ({}));
  const ip = req.headers.get("cf-connecting-ip") || "?";
  const team = String(b.team || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);
  const machine = String(b.machine || "");
  const okMachine = /^[A-Za-z0-9]{8,64}$/.test(machine);
  const cleanUrl = (u) => (/^https:\/\/[a-z0-9.-]+(:\d+)?\/?$/i.test(String(u || "")) ? String(u).replace(/\/$/, "") : "");
  const txt = (v, n = 80) => String(v || "").replace(/[\u0000-\u001f<>]/g, "").slice(0, n);
  const teamAuth = async () => { const t = team && await get(env, "sup:team:" + team); return t && b.secret && (await supSha(b.secret)) === t.secretHash ? t : null; };
  const mKey = "sup:m:" + team + ":" + machine;
  if (p === "/suporte/equipe/nova") {
    const rl = "sup:rl:" + ip; const n = Number(await env.LICENSES.get(rl) || 0);
    if (n >= 5) return json({ error: "Muitas equipes criadas hoje deste endereço. Tente amanhã." }, 429);
    await env.LICENSES.put(rl, String(n + 1), { expirationTtl: 86400 });
    const who = await whoIs(req, env);
    if (who.error) return json({ error: who.error === "Licença não informada." ? "Ative a sua licença (ou o teste) para criar a equipe de suporte." : who.error }, who.status || 402);
    const id = supRand(10), secret = supTok(32), vinculo = supRand(12), nome = txt(b.nome, 60) || "Suporte";
    await put(env, "sup:team:" + id, { nome, secretHash: await supSha(secret), vinculo, created: Date.now(), lic: who.id, plan: who.plan });
    await env.LICENSES.put("sup:vinc:" + vinculo, id);
    return json({ ok: true, team: id, secret, vinculo: supFmt(vinculo), nome });
  }
  if (p === "/suporte/equipe/vinculo") {
    const t = await teamAuth(); if (!t) return json({ error: "Equipe não encontrada." }, 403);
    if (t.vinculo) await env.LICENSES.delete("sup:vinc:" + t.vinculo);
    t.vinculo = supRand(12); await put(env, "sup:team:" + team, t); await env.LICENSES.put("sup:vinc:" + t.vinculo, team);
    return json({ ok: true, vinculo: supFmt(t.vinculo) });
  }
  if (p === "/suporte/registrar") {
    const vinc = String(b.vinculo || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const rl = "sup:rlv:" + ip; const n = Number(await env.LICENSES.get(rl) || 0);
    if (n >= 20) return json({ error: "Muitas tentativas. Aguarde uma hora." }, 429);
    const tid = vinc.length === 12 ? await env.LICENSES.get("sup:vinc:" + vinc) : null;
    if (!tid) { await env.LICENSES.put(rl, String(n + 1), { expirationTtl: 3600 }); return json({ error: "Código de vínculo inválido. Confira com o técnico." }, 404); }
    if (!okMachine) return json({ error: "Identificação do computador inválida." }, 400);
    const t = await get(env, "sup:team:" + tid);
    const k = "sup:m:" + tid + ":" + machine;
    const old = await get(env, k);
    const pl = await supTeamPlan(env, tid, t);
    if (!pl.ok) return json({ error: pl.error }, 402);
    if (!old && (await supCount(env, tid)) >= pl.limit) return json({ error: `Esta equipe já tem ${pl.limit} computador(es), o limite do plano dela. O técnico precisa remover um computador ou fazer upgrade do plano.` }, 402);
    const rec = { nome: txt(b.nome, 60) || "Computador", chave: old?.chave || supTok(32), url: cleanUrl(b.url), so: txt(b.so), versao: txt(b.versao, 20), last: Date.now(), reg: old?.reg || Date.now() };
    if (b.rede) { const rd = supRede(b.rede); if (rd.macs.length) rec.rede = rd; } else if (old?.rede) rec.rede = old.rede;
    rec.ipPub = ip;
    await put(env, k, rec);
    return json({ ok: true, team: tid, teamName: t?.nome || "", chave: rec.chave });
  }
  if (p === "/suporte/ping" || p === "/suporte/sair") {
    if (!okMachine) return json({ error: "dados inválidos" }, 400);
    const rec = await get(env, mKey);
    if (!rec || rec.chave !== String(b.chave || "")) return json({ error: "Computador não vinculado." }, 403);
    if (p === "/suporte/sair") { await env.LICENSES.delete(mKey); return json({ ok: true }); }
    const url = cleanUrl(b.url); if (url) rec.url = url;
    if (b.nome) rec.nome = txt(b.nome, 60); if (b.so) rec.so = txt(b.so); if (b.versao) rec.versao = txt(b.versao, 20);
    if (b.rede) { const rd = supRede(b.rede); if (rd.macs.length) rec.rede = rd; }
    rec.ipPub = ip;
    rec.last = Date.now(); await put(env, mKey, rec);
    return json({ ok: true });
  }
  // PC ligado pergunta (a cada 90 s) se há algum computador da mesma rede para acordar. Barato: 1 leitura quando não há pedido.
  if (p === "/suporte/acordar/pendentes") {
    if (!okMachine || !team) return json({ ok: true, ordens: [] });
    const lista = (await get(env, "sup:wake:" + team)) || [];
    const agora = Date.now();
    const minhas = lista.filter(o => o.until > agora && o.machine !== machine && o.ipPub === ip);
    if (!minhas.length) return json({ ok: true, ordens: [] });
    const rec = await get(env, mKey);
    if (!rec || rec.chave !== String(b.chave || "")) return json({ ok: true, ordens: [] });
    for (const o of minhas) { o.por = Array.from(new Set([...(o.por || []), rec.nome || machine])).slice(0, 10); o.ultimoEnvio = agora; }
    await put(env, "sup:wake:" + team, lista.filter(o => o.until > agora));
    return json({ ok: true, ordens: minhas.map(o => ({ nome: o.nome, macs: o.macs, bc: o.bc })) });
  }
  if (p === "/suporte/maquinas") {
    const t = await teamAuth(); if (!t) return json({ error: "Equipe não encontrada." }, 403);
    const pl = await supTeamPlan(env, team, t); if (!pl.ok) return json({ error: pl.error }, 402);
    const out = []; let cursor;
    do {
      const l = await env.LICENSES.list({ prefix: "sup:m:" + team + ":", cursor });
      for (const k of l.keys) { const r = await get(env, k.name); if (r) out.push({ machine: k.name.split(":").pop(), nome: r.nome, url: r.url, so: r.so, versao: r.versao, last: r.last, chave: r.chave }); }
      cursor = l.list_complete ? null : l.cursor;
    } while (cursor && out.length < 1000);
    out.sort((a, b2) => String(a.nome).localeCompare(String(b2.nome)));
    return json({ ok: true, equipe: t.nome, plano: pl.plan, limite: pl.limit, usados: out.length, maquinas: out });
  }
  if (p === "/suporte/equipe/senha") {
    const t = await teamAuth(); if (!t) return json({ error: "Equipe não encontrada." }, 403);
    const senha = String(b.senha || "");
    if (senha.length < 8) return json({ error: "A senha precisa de pelo menos 8 caracteres." }, 400);
    t.pass = await supPass(senha); await put(env, "sup:team:" + team, t);
    return json({ ok: true });
  }
  // ---- Portal web do técnico (agentes.../suporte): entra com código da equipe + senha ----
  if (p === "/suporte/portal/entrar") {
    const rl = "sup:rlp:" + ip; const n = Number(await env.LICENSES.get(rl) || 0);
    if (n >= 10) return json({ error: "Muitas tentativas. Aguarde 15 minutos." }, 429);
    const t = team && await get(env, "sup:team:" + team);
    if (!t || !t.pass || !(await supPassOk(String(b.senha || ""), t.pass))) { await env.LICENSES.put(rl, String(n + 1), { expirationTtl: 900 }); return json({ error: "Código da equipe ou senha incorretos." }, 403); }
    const tok = supTok(32);
    await env.LICENSES.put("sup:sess:" + tok, team, { expirationTtl: 12 * 3600 });
    return new Response(JSON.stringify({ ok: true, equipe: t.nome }), { headers: { "content-type": "application/json; charset=utf-8", "set-cookie": `sup_s=${tok}; Path=/suporte; Max-Age=43200; HttpOnly; Secure; SameSite=Strict`, "cache-control": "no-store" } });
  }
  if (p.startsWith("/suporte/portal/")) {
    const ck = (req.headers.get("cookie") || "").match(/(?:^|;\s*)sup_s=([A-Za-z0-9_-]{20,})/);
    const tid = ck && await env.LICENSES.get("sup:sess:" + ck[1]);
    if (p === "/suporte/portal/sair") { if (ck) await env.LICENSES.delete("sup:sess:" + ck[1]); return new Response('{"ok":true}', { headers: { "content-type": "application/json", "set-cookie": "sup_s=; Path=/suporte; Max-Age=0; HttpOnly; Secure; SameSite=Strict" } }); }
    if (!tid) return json({ error: "sessao" }, 401);
    const t = await get(env, "sup:team:" + tid); if (!t) return json({ error: "sessao" }, 401);
    const pl = await supTeamPlan(env, tid, t); if (!pl.ok && p !== "/suporte/portal/remover") return json({ error: pl.error }, 402);
    if (p === "/suporte/portal/maquinas") {
      const out = []; let cursor;
      do {
        const l = await env.LICENSES.list({ prefix: "sup:m:" + tid + ":", cursor });
        for (const k of l.keys) { const r = await get(env, k.name); if (r) out.push({ machine: k.name.split(":").pop(), nome: r.nome, url: r.url, so: r.so, versao: r.versao, last: r.last, chave: r.chave, podeAcordar: !!r.rede?.macs?.length, site: await supSite(r.ipPub) }); }
        cursor = l.list_complete ? null : l.cursor;
      } while (cursor && out.length < 500);
      const wk = ((await get(env, "sup:wake:" + tid)) || []).filter(o => o.until > Date.now());
      for (const m of out) { const o = wk.find(x => x.machine === m.machine); if (o) m.acordando = { ate: o.until, por: o.por || [], pedido: o.pedido }; }
      await Promise.all(out.map(async (m, i) => {
        m.online = false;
        if (!m.url || i >= 40) return;   // limite de verificações por chamada (Cloudflare)
        try { const r = await fetch(m.url + "/suporte-remoto/api/ping", { headers: { "x-suporte-chave": m.chave }, signal: AbortSignal.timeout(6000) }); m.online = r.ok; } catch {}
      }));
      out.sort((a, b2) => (b2.online - a.online) || String(a.nome).localeCompare(String(b2.nome)));
      return json({ ok: true, equipe: t.nome, vinculo: t.vinculo ? supFmt(t.vinculo) : "", plano: pl.plan, limite: pl.limit, usados: out.length, maquinas: out });
    }
    if (p === "/suporte/portal/acordar") {
      if (!okMachine) return json({ error: "dados inválidos" }, 400);
      const r = await get(env, "sup:m:" + tid + ":" + machine);
      if (!r) return json({ error: "Computador não encontrado." }, 404);
      if (!r.rede?.macs?.length) return json({ error: "Este computador ainda não informou a placa de rede. Isso acontece sozinho na próxima vez que ele ficar ligado com a Central atualizada." }, 400);
      const agora = Date.now();
      const lista = ((await get(env, "sup:wake:" + tid)) || []).filter(o => o.until > agora && o.machine !== machine);
      lista.push({ machine, nome: r.nome, macs: r.rede.macs, bc: r.rede.bc, ipPub: r.ipPub || "", until: agora + 15 * 60000, pedido: agora, por: [] });
      await put(env, "sup:wake:" + tid, lista.slice(-50));
      return json({ ok: true, ate: agora + 15 * 60000 });
    }
    if (p === "/suporte/portal/remover") {
      if (!okMachine) return json({ error: "dados inválidos" }, 400);
      await env.LICENSES.delete("sup:m:" + tid + ":" + machine); return json({ ok: true });
    }
    return json({ error: "não encontrado" }, 404);
  }
  if (p === "/suporte/remover") {
    const t = await teamAuth(); if (!t) return json({ error: "Equipe não encontrada." }, 403);
    if (!okMachine) return json({ error: "dados inválidos" }, 400);
    await env.LICENSES.delete(mKey); return json({ ok: true });
  }
  return json({ error: "não encontrado" }, 404);
}

function suportePortalPage(env) {
  const app = String(env.APP_NAME || "Central de Agentes").replace(/[<>&"]/g, "");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Suporte remoto · ${app}</title>
<style>:root{--bg:#f5f8f6;--bg2:#ffffff;--card:#ffffff;--line:#d7e2dc;--tx:#12211b;--mut:#4e665c;--ac:#164e3b;--ac2:#1F8F5F}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:15px/1.5 "Inter",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:900px;margin:0 auto;padding:28px 16px 60px}h1{font-size:22px;margin:0}header{display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap;margin-bottom:18px}
.logo{display:flex;align-items:center;gap:10px}.logo img{width:36px;height:36px;border-radius:9px}.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px;box-shadow:0 1px 2px rgba(15,42,33,.04),0 4px 16px rgba(15,42,33,.06)}
label{display:block;color:var(--mut);font-size:13px;margin:12px 0 4px}input{width:100%;background:var(--bg2);border:1px solid var(--line);border-radius:9px;padding:11px 12px;color:var(--tx);font:inherit}
button{cursor:pointer;border:1px solid var(--line);background:var(--bg2);color:var(--tx);border-radius:9px;padding:9px 14px;font:inherit}button.pri{background:var(--ac);border-color:var(--ac);color:#fff;font-weight:600}button:disabled{opacity:.45;cursor:default}
.mut{color:var(--mut)}.bad{color:#c2372b}.m{display:flex;align-items:center;gap:12px;padding:12px 4px;border-bottom:1px solid var(--line)}.m:last-child{border-bottom:0}.m{flex-wrap:wrap}.m .g{flex:1;min-width:170px}.m b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dot{width:10px;height:10px;border-radius:50%;background:#c7d6ce;flex:none}.dot.on{background:var(--ac2);box-shadow:0 0 8px var(--ac2)}.code{font:600 15px ui-monospace,Consolas,monospace;letter-spacing:1px}
#login{max-width:400px;margin:8vh auto 0}</style></head><body><main>
<header><div class="logo"><img src="/logo.png" alt=""><h1>Suporte remoto</h1></div><div id="top"></div></header>
<section class="card" id="login" hidden><p class="mut" style="margin-top:0">Entre com o código da sua equipe e a senha do portal (criada em ${app} → Suporte remoto → Minha equipe).</p>
<form id="f"><label for="eq">Código da equipe</label><input id="eq" autocomplete="username" placeholder="Ex.: LKVWR6A7EP" required>
<label for="pw">Senha</label><input id="pw" type="password" autocomplete="current-password" required>
<div style="margin-top:16px"><button class="pri" style="width:100%">Entrar</button></div><p id="err" class="bad"></p></form></section>
<section id="app" hidden><div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><div><b id="eqn"></b><div class="mut" style="font-size:13px">Código de vínculo para novos computadores: <span class="code" id="vinc"></span></div></div><button id="rf">Atualizar</button></div>
<div id="list" style="margin-top:10px" class="mut">Carregando…</div></div></section>
</main><script>
const $=i=>document.getElementById(i);const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
async function api(p,b){const r=await fetch("/suporte/portal/"+p,{method:"POST",headers:{"content-type":"application/json"},credentials:"same-origin",body:JSON.stringify(b||{})});const j=await r.json().catch(()=>({}));if(r.status===401){show(false);throw new Error("sessao")}if(!r.ok||j.error)throw new Error(j.error||"erro");return j}
function show(on){$("login").hidden=on;$("app").hidden=!on;$("top").innerHTML=on?'<button id="out">Sair</button>':"";if(on)$("out").onclick=async()=>{await api("sair").catch(()=>{});show(false)}}
async function load(){$("list").textContent="Verificando os computadores…";try{const j=await api("maquinas");show(true);$("eqn").textContent=j.equipe;$("vinc").textContent=(j.vinculo||"—")+(j.limite&&j.limite<100000?" · "+j.usados+" de "+j.limite+" computadores no plano":"");const L=j.maquinas||[];
 if(!L.length){$("list").innerHTML='<p>Nenhum computador vinculado ainda. Em cada PC, abra a Central → Suporte remoto → Este computador e digite o código de vínculo acima.</p>';return}
 const peers=(m)=>L.filter(x=>x!==m&&x.online&&x.site&&x.site===m.site).length;
 const st=(m)=>m.online?"online":(m.acordando?(m.acordando.por&&m.acordando.por.length?'acordando… sinal enviado por '+esc(m.acordando.por.join(", ")):'acordando… aguardando um PC ligado da mesma rede'):"offline");
 $("list").innerHTML=L.map((m,i)=>'<div class="m"><i class="dot '+(m.online?"on":"")+'"></i><div class="g"><b>'+esc(m.nome)+'</b><span class="mut" style="font-size:12.5px">'+st(m)+' · '+esc(m.so||"")+(m.last?' · último aviso '+new Date(m.last).toLocaleString("pt-BR"):"")+'</span></div>'+(m.online?'':'<button data-w="'+i+'" '+(m.podeAcordar?'':'disabled title="Este PC ainda não informou a placa de rede (precisa ficar ligado uma vez com a Central atualizada)"')+'>Acordar</button>')+'<button class="pri" data-c="'+i+'" '+(m.online?"":"disabled")+'>Conectar</button><button data-r="'+i+'" title="Remover da equipe">✕</button></div>').join("");
 document.querySelectorAll("[data-w]").forEach(b=>b.onclick=async()=>{const m=L[+b.dataset.w];b.disabled=true;try{await api("acordar",{machine:m.machine});const n=peers(m);alert(n?("Sinal para acordar enviado. "+n+" computador(es) ligado(s) na mesma rede vão mandar o sinal nos próximos 2 minutos. Se o "+m.nome+" estiver preparado (Wake-on-LAN ligado), ele liga em 1 a 3 minutos."):("Pedido registrado por 15 minutos. Nenhum outro computador da mesma rede está ligado agora: o sinal sai assim que algum ligar. Dica: deixe ao menos um PC da empresa sempre ligado com a Central."));clearTimeout(window.__wt);window.__wt=setTimeout(load,30000);load()}catch(e){alert(e.message);b.disabled=false}});
 document.querySelectorAll("[data-c]").forEach(b=>b.onclick=()=>{const m=L[+b.dataset.c];window.open(m.url+"/suporte-remoto/console#k="+encodeURIComponent(m.chave)+"&n="+encodeURIComponent(m.nome),"_blank","noopener")});
 document.querySelectorAll("[data-r]").forEach(b=>b.onclick=async()=>{const m=L[+b.dataset.r];if(!confirm("Remover "+m.nome+" da equipe?"))return;await api("remover",{machine:m.machine});load()});
}catch(e){if(e.message!=="sessao")$("list").innerHTML='<span class="bad">'+esc(e.message)+'</span>'}}
$("f").onsubmit=async(e)=>{e.preventDefault();$("err").textContent="";try{await fetch("/suporte/portal/entrar",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({team:$("eq").value,senha:$("pw").value})}).then(async r=>{const j=await r.json();if(!r.ok)throw new Error(j.error||"erro")});$("pw").value="";load()}catch(er){$("err").textContent=er.message}};
$("rf").onclick=load;load();
</script></body></html>`;
}



// ---------- IMAGEM POR IA (/v1/images/generations, formato OpenAI) ----------
// Google (Vertex) primeiro, com a mesma chave do cérebro; depois GEMINI_KEY e OpenRouter. Cada imagem conta na franquia do plano.
const IMG_TOKENS = 2500;
function imgAspecto(size) { const [w, h] = String(size || "1024x1024").split("x").map(Number); if (!w || !h) return "1:1"; const r = w / h; return r > 1.6 ? "16:9" : r > 1.2 ? "4:3" : r < 0.62 ? "9:16" : r < 0.83 ? "3:4" : "1:1"; }
function imgDoGoogle(j) { for (const c of j?.candidates || []) for (const p of c?.content?.parts || []) { const d = p.inlineData || p.inline_data; if (d?.data) return d.data; } return null; }
async function gerarImagem(env, prompt, aspecto) {
  const erros = [];
  const corpo = JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspecto } } });
  const modelos = (() => { try { return JSON.parse(env.VERTEX_IMAGEM_MODELOS || "null") || ["gemini-2.5-flash-image", "gemini-3-pro-image-preview"]; } catch { return ["gemini-2.5-flash-image"]; } })();
  if (env.VERTEX_KEY && env.VERTEX_PROJECT) {
    const loc = String(env.VERTEX_IMAGEM_LOCAL || env.VERTEX_LOCATION || "global").trim(); const host = loc === "global" ? "aiplatform.googleapis.com" : `${loc}-aiplatform.googleapis.com`;
    for (const m of modelos) {
      try { const r = await fetch(`https://${host}/v1/projects/${String(env.VERTEX_PROJECT).trim()}/locations/${loc}/publishers/google/models/${m}:generateContent`, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": env.VERTEX_KEY }, body: corpo });
        const j = await r.json().catch(() => ({})); const b = imgDoGoogle(j); if (b) return b; erros.push(`google ${m}: ${r.status} ${j?.error?.message || "sem imagem"}`.slice(0, 200)); } catch (e) { erros.push("google: " + e.message); }
    }
  }
  if (env.GEMINI_KEY) for (const m of modelos) {
    try { const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_KEY }, body: corpo });
      const j = await r.json().catch(() => ({})); const b = imgDoGoogle(j); if (b) return b; erros.push(`gemini ${m}: ${r.status} ${j?.error?.message || "sem imagem"}`.slice(0, 200)); } catch (e) { erros.push("gemini: " + e.message); }
  }
  if (env.OPENROUTER_KEY) {
    try { const r = await fetch("https://openrouter.ai/api/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + env.OPENROUTER_KEY }, body: JSON.stringify({ model: env.OPENROUTER_IMAGEM || "google/gemini-2.5-flash-image", modalities: ["image", "text"], messages: [{ role: "user", content: `${prompt}\n\nProporção da imagem: ${aspecto}.` }] }) });
      const j = await r.json().catch(() => ({})); const u = j?.choices?.[0]?.message?.images?.[0]?.image_url?.url || "";
      const m = u.match(/^data:image\/[a-z]+;base64,(.+)$/); if (m) return m[1]; erros.push(`reserva: ${r.status} ${j?.error?.message || "sem imagem"}`.slice(0, 200)); } catch (e) { erros.push("reserva: " + e.message); }
  }
  throw new Error(erros.length ? erros.join(" | ") : "nenhuma IA de imagem configurada no servidor");
}
async function rotaImagens(req, env) {
  const who = await whoIs(req, env); if (who.error) return json({ error: { message: who.error } }, who.status);
  const b = await req.json().catch(() => ({})); const prompt = String(b.prompt || "").slice(0, 4000);
  if (!prompt) return json({ error: { message: "falta o prompt" } }, 400);
  const quota = await getQuota(env, who);
  if (!quota.semLimite && quota.used + IMG_TOKENS > quota.total) return json({ error: { message: "A franquia de IA do plano acabou neste ciclo." } }, 402);
  const n = Math.max(1, Math.min(4, Number(b.n) || 1)); const aspecto = imgAspecto(b.size); const data = [];
  try { for (let i = 0; i < n; i++) data.push({ b64_json: await gerarImagem(env, prompt, aspecto) }); }
  catch (e) { return json({ error: { message: "Não consegui gerar a imagem: " + e.message } }, 502); }
  const k = `tokens:${who.id}:${quota.cycleId}`; await env.LICENSES.put(k, String(quota.used + IMG_TOKENS * n));
  return json({ created: Math.floor(Date.now() / 1000), data });
}
// ---------- PORTEIRO DOS LOGINS (OAuth) dos conectores nativos: Google, Microsoft, Meta e GitHub ----------
// As chaves dos aplicativos de login ficam SÓ aqui (wrangler secret put), nunca no PC do cliente:
//   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET · MICROSOFT_CLIENT_ID / MICROSOFT_CLIENT_SECRET
//   META_APP_ID / META_APP_SECRET · GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET
// Endereço de retorno a cadastrar em cada serviço: https://<este servidor>/oauth/retorno
// Fluxo: a Central do cliente pede /oauth/iniciar (com a licença) → abre o login oficial → o serviço volta aqui →
// troco o código pelo acesso → a Central busca em /oauth/resultado. Renovação em /oauth/renovar (só com licença ativa).
const META_V = "v23.0";
const OAUTH = {
  google: { id: "GOOGLE_CLIENT_ID", segredo: "GOOGLE_CLIENT_SECRET", auth: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", sep: " ",
    extra: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" }, sempre: ["openid", "email", "profile"],
    grupos: { gmail: ["https://www.googleapis.com/auth/gmail.modify"], agenda: ["https://www.googleapis.com/auth/calendar"], drive: ["https://www.googleapis.com/auth/drive"],
      planilhas: ["https://www.googleapis.com/auth/spreadsheets", "https://www.googleapis.com/auth/documents", "https://www.googleapis.com/auth/presentations"],
      contatos: ["https://www.googleapis.com/auth/contacts.readonly"], tarefas: ["https://www.googleapis.com/auth/tasks"], youtube: ["https://www.googleapis.com/auth/youtube.readonly"] } },
  microsoft: { id: "MICROSOFT_CLIENT_ID", segredo: "MICROSOFT_CLIENT_SECRET", segredoOpcional: true, auth: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", token: "https://login.microsoftonline.com/common/oauth2/v2.0/token", sep: " ",
    extra: { prompt: "select_account" }, sempre: ["offline_access", "openid", "email", "profile", "User.Read"],
    grupos: { email: ["Mail.ReadWrite", "Mail.Send"], agenda: ["Calendars.ReadWrite"], arquivos: ["Files.ReadWrite.All"], contatos: ["Contacts.Read"], tarefas: ["Tasks.ReadWrite"], teams: ["Chat.ReadWrite"] } },
  meta: { id: "META_APP_ID", segredo: "META_APP_SECRET", auth: `https://www.facebook.com/${META_V}/dialog/oauth`, token: `https://graph.facebook.com/${META_V}/oauth/access_token`, sep: ",", semPkce: true,
    extra: {}, sempre: ["public_profile"],
    grupos: { paginas: ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "pages_read_user_content", "pages_manage_engagement"],
      instagram: ["instagram_basic", "instagram_content_publish", "instagram_manage_comments", "instagram_manage_insights"], anuncios: ["ads_read", "business_management"] } },
  github: { id: "GITHUB_CLIENT_ID", segredo: "GITHUB_CLIENT_SECRET", auth: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token", sep: " ",
    extra: { allow_signup: "false" }, sempre: ["read:user", "user:email"], grupos: { repositorios: ["repo", "workflow"] } },
};
const oauthPronto = (env, p) => { const P = OAUTH[p]; return !!(P && env[P.id] && (P.segredoOpcional || env[P.segredo])); };
const oauthRetorno = (url, env) => String(env.OAUTH_BASE || url.origin).replace(/\/+$/, "") + "/oauth/retorno"; // um endereço só (domínio próprio)
async function oauthToken(env, P, campos) {
  const corpo = new URLSearchParams({ client_id: env[P.id], ...(env[P.segredo] ? { client_secret: env[P.segredo] } : {}), ...campos });
  const r = await fetch(P.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: corpo });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok && !!j.access_token, j, status: r.status };
}
function oauthPagina(env, ok, msg) {
  const nome = esc(env.APP_NAME || "Central de Agentes");
  return new Response(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${nome}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f3f4f6;margin:0;display:grid;place-items:center;min-height:100vh;color:#111}
.c{background:#fff;border-radius:24px;padding:36px 28px;max-width:420px;text-align:center;box-shadow:0 8px 30px #0001}.i{font-size:48px}h1{font-size:22px;margin:12px 0 8px}p{color:#555;line-height:1.5}</style></head>
<body><div class="c"><div class="i">${ok ? "✅" : "⚠️"}</div><h1>${ok ? "Conectado!" : "Não deu certo"}</h1><p>${esc(msg)}</p></div></body></html>`, { status: ok ? 200 : 400, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
async function oauthRotas(req, env, url) {
  if (url.pathname === "/oauth/provedores") return json({ provedores: Object.keys(OAUTH).filter((p) => oauthPronto(env, p)), retorno: oauthRetorno(url, env) });
  if (url.pathname === "/oauth/retorno" && req.method === "GET") {
    const sessao = String(url.searchParams.get("state") || "");
    const s = /^[A-Za-z0-9_-]{20,80}$/.test(sessao) ? await get(env, "oa:" + sessao) : null;
    if (!s) return oauthPagina(env, false, "Este pedido de conexão expirou. Volte à Central e toque em Conectar de novo.");
    await env.LICENSES.delete("oa:" + sessao);
    const guardar = (r) => env.LICENSES.put("oar:" + sessao, JSON.stringify({ ...r, who: s.who }), { expirationTtl: 600 });
    if (url.searchParams.get("error")) { await guardar({ erro: url.searchParams.get("error_description") || url.searchParams.get("error") }); return oauthPagina(env, false, "A autorização foi cancelada. Você pode tentar de novo pela Central quando quiser."); }
    const P = OAUTH[s.p];
    let t = await oauthToken(env, P, { grant_type: "authorization_code", code: url.searchParams.get("code") || "", redirect_uri: oauthRetorno(url, env), ...(P.semPkce ? {} : { code_verifier: s.verificador }) });
    if (!t.ok) { await guardar({ erro: t.j.error_description || t.j.error?.message || t.j.error || "O serviço recusou o acesso." }); return oauthPagina(env, false, "O serviço recusou o acesso. Volte à Central e tente conectar de novo."); }
    let j = t.j;
    if (s.p === "meta") { // acesso de longa duração (~60 dias)
      const q = new URLSearchParams({ grant_type: "fb_exchange_token", client_id: env[P.id], client_secret: env[P.segredo], fb_exchange_token: j.access_token });
      const j2 = await (await fetch(P.token + "?" + q)).json().catch(() => ({})); if (j2.access_token) j = { ...j, ...j2 };
    }
    if (s.nuvem) { // login pedido pela Central na nuvem: o acesso vai direto (criptografado) para o agente do usuário
      const ok = await guardarConectorNuvem(env, s, j).catch(() => false);
      return oauthPagina(env, ok, ok ? "Pronto. Pode fechar esta janela e voltar ao app — o agente já pode usar esta conta por você." : "Não consegui guardar o acesso. Volte ao app e tente conectar de novo.");
    }
    await guardar({ ok: true, access: j.access_token, refresh: j.refresh_token || "", expires_in: Number(j.expires_in) || 0, grupos: s.grupos });
    return oauthPagina(env, true, "Pronto. Pode fechar esta janela e voltar à Central — ela já pode usar esta conta por você.");
  }
  if (!["/oauth/iniciar", "/oauth/resultado", "/oauth/renovar"].includes(url.pathname) || req.method !== "POST") return null;
  const who = await whoIs(req, env); if (who.error) return json({ error: who.error }, who.status);
  const b = await req.json().catch(() => ({}));
  if (url.pathname === "/oauth/iniciar") {
    const p = String(b.p || ""); if (!oauthPronto(env, p)) return json({ error: "Este conector ainda não está disponível." }, 404);
    const P = OAUTH[p]; const grupos = (Array.isArray(b.grupos) && b.grupos.length ? b.grupos : Object.keys(P.grupos)).filter((g) => P.grupos[g]);
    const escopos = [...new Set([...P.sempre, ...grupos.flatMap((g) => P.grupos[g])])];
    const sessao = b64url(crypto.getRandomValues(new Uint8Array(24))), verificador = b64url(crypto.getRandomValues(new Uint8Array(32)));
    await env.LICENSES.put("oa:" + sessao, JSON.stringify({ p, who: who.id, verificador, grupos, t: Date.now() }), { expirationTtl: 900 });
    const q = new URLSearchParams({ client_id: env[P.id], redirect_uri: oauthRetorno(url, env), response_type: "code", scope: escopos.join(P.sep), state: sessao, ...P.extra });
    if (!P.semPkce) { q.set("code_challenge", b64url(await crypto.subtle.digest("SHA-256", enc.encode(verificador)))); q.set("code_challenge_method", "S256"); }
    return json({ ok: true, url: P.auth + "?" + q.toString(), sessao, grupos });
  }
  if (url.pathname === "/oauth/resultado") {
    const sessao = String(b.sessao || ""); if (!/^[A-Za-z0-9_-]{20,80}$/.test(sessao)) return json({ error: "sessão inválida" }, 400);
    const r = await get(env, "oar:" + sessao);
    if (!r) return json({ pronto: false, expirou: !(await env.LICENSES.get("oa:" + sessao)) });
    if (r.who !== who.id) return json({ error: "sessão de outra licença" }, 403);
    await env.LICENSES.delete("oar:" + sessao); delete r.who;
    return json({ pronto: true, ...r });
  }
  if (url.pathname === "/oauth/renovar") {
    const p = String(b.p || ""); if (!oauthPronto(env, p) || !b.refresh) return json({ error: "Não dá para renovar este acesso." }, 400);
    const t = await oauthToken(env, OAUTH[p], { grant_type: "refresh_token", refresh_token: String(b.refresh) });
    if (!t.ok) return json({ error: t.j.error_description || t.j.error || "renovação recusada" }, 400);
    return json({ ok: true, access: t.j.access_token, refresh: t.j.refresh_token || "", expires_in: Number(t.j.expires_in) || 0 });
  }
  return null;
}

configurarNuvem({ orchestrate, whoIs, getQuota, get, put, isActive, OAUTH, oauthPronto, oauthRetorno, oauthToken });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "POST, GET" } });
    try {
      if (url.pathname === "/nuvem" || url.pathname.startsWith("/nuvem/")) return await rotasNuvem(req, env, url, paginaNuvem);
      if (url.pathname === "/webhook" && req.method === "POST") {
        const ev = await stripeEvent(req, env);
        const o = ev.data?.object || {};
        if (ev.type === "checkout.session.completed") {
          if (await env.LICENSES.get("sess:" + o.id)) return json({ ok: true });
          const key = newKey();
          // O app manda client_reference_id = "<plano>__<máquina>" no link do Stripe: assim a licença já nasce ativada no PC de quem pagou.
          const [refPlan, refMachine] = String(o.client_reference_id || "").split("__");
          const machine = /^[A-Za-z0-9]{8,64}$/.test(refMachine || "") ? refMachine : "";
          const lic = { key, email: o.customer_details?.email || o.customer_email || "", plan: (refPlan || o.metadata?.plano || o.metadata?.plan || "pago").slice(0, 30), status: "active", customer: o.customer || "", subscription: o.subscription || "", created: Date.now(), machines: machine ? [machine] : [] };
          await put(env, "lic:" + key, lic);
          if (machine) await env.LICENSES.put("mach:" + machine, key);
          await env.LICENSES.put("sess:" + o.id, key);
          if (lic.subscription) await env.LICENSES.put("sub:" + lic.subscription, key);
        }
        if (["customer.subscription.deleted", "customer.subscription.updated"].includes(ev.type)) {
          const key = await env.LICENSES.get("sub:" + o.id);
          if (key) { const lic = await get(env, "lic:" + key); if (lic) {
            if (ev.type === "customer.subscription.deleted" || ["canceled", "incomplete_expired"].includes(o.status)) { lic.status = "inactive"; delete lic.graceUntil; }
            else if (["active", "trialing"].includes(o.status)) markActive(lic);
            else if (["past_due", "unpaid", "incomplete"].includes(o.status)) markPastDue(lic);
            await put(env, "lic:" + key, lic); } }
        }
        if (ev.type === "invoice.payment_failed" || ev.type === "invoice.paid") {
          const key = o.subscription && await env.LICENSES.get("sub:" + o.subscription);
          if (key) { const lic = await get(env, "lic:" + key); if (lic) { ev.type === "invoice.paid" ? markActive(lic) : markPastDue(lic); await put(env, "lic:" + key, lic); } }
        }
        return json({ ok: true });
      }
      // Instalador e atualização automática: o arquivo fica no KV em partes (publicar-versao.cmd no PC do dono).
      if (url.pathname === "/versao") {
        const m = await env.LICENSES.get("dl:meta", "json");
        return m ? json({ version: m.version, sha256: m.sha256, size: m.size }, 200) : json({ error: "sem versão publicada" }, 404);
      }
      // Endereço fixo de UMA versão (exigido pela Microsoft Store para apps EXE): /baixar/v/4.1.27/arquivo.exe
      // O arquivo de uma versão nunca muda; as versões enviadas à loja não são apagadas (publicar-versao --loja).
      const fixo = url.pathname.match(/^\/baixar\/v\/(\d+\.\d+\.\d+)\/([\w.-]+\.exe)$/i);
      if (fixo) {
        const m = await env.LICENSES.get("dl:meta:" + fixo[1], "json");
        if (!m || m.file.toLowerCase() !== fixo[2].toLowerCase()) return new Response("Versão não encontrada.", { status: 404 });
        const { readable, writable } = new FixedLengthStream(m.size);
        (async () => { const w = writable.getWriter(); try { for (let i = 0; i < m.parts; i++) { const buf = await env.LICENSES.get(`dl:${m.version}:${i}`, "arrayBuffer"); if (!buf) throw new Error("parte " + i); await w.write(new Uint8Array(buf)); } await w.close(); } catch (e) { await w.abort(e); } })();
        return new Response(readable, { headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${m.file}"`, "content-length": String(m.size), "cache-control": "public, max-age=31536000, immutable", "x-content-sha256": m.sha256 } });
      }
      if (url.pathname === "/baixar") {
        const m = await env.LICENSES.get("dl:meta", "json");
        if (!m) return Response.redirect(`https://wa.me/${SITE.whatsapp}?text=${encodeURIComponent("Olá! Quero baixar o " + (env.APP_NAME || "Central de Agentes") + ".")}`, 302);
        const { readable, writable } = new FixedLengthStream(m.size);
        (async () => { const w = writable.getWriter(); try { for (let i = 0; i < m.parts; i++) { const buf = await env.LICENSES.get(`dl:${m.version}:${i}`, "arrayBuffer"); if (!buf) throw new Error("parte " + i); await w.write(new Uint8Array(buf)); } await w.close(); } catch (e) { await w.abort(e); } })();
        return new Response(readable, { headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${m.file}"`, "cache-control": "no-store" } });
      }
      // App Android: enquanto não houver PLAY_STORE_URL no wrangler.toml, serve o APK publicado no KV (publicar-apk.cmd).
      if (url.pathname === "/android" || url.pathname === "/app") {
        const loja = String(env.PLAY_STORE_URL || "").trim();
        if (/^https:\/\/play\.google\.com\//.test(loja)) return Response.redirect(loja, 302);
        const m = await env.LICENSES.get("apk:meta", "json");
        if (!m) return Response.redirect(`https://wa.me/${SITE.whatsapp}?text=${encodeURIComponent("Olá! Quero o aplicativo de celular do " + (env.APP_NAME || "Central de Agentes") + ".")}`, 302);
        const { readable, writable } = new FixedLengthStream(m.size);
        (async () => { const w = writable.getWriter(); try { for (let i = 0; i < m.parts; i++) { const buf = await env.LICENSES.get(`apk:${m.version}:${i}`, "arrayBuffer"); if (!buf) throw new Error("parte " + i); await w.write(new Uint8Array(buf)); } await w.close(); } catch (e) { await w.abort(e); } })();
        return new Response(readable, { headers: { "content-type": "application/vnd.android.package-archive", "content-disposition": `attachment; filename="${m.file}"`, "cache-control": "no-store" } });
      }
      if (url.pathname === "/android/versao") {
        const m = await env.LICENSES.get("apk:meta", "json");
        return m ? json({ version: m.version, sha256: m.sha256, size: m.size, loja: String(env.PLAY_STORE_URL || "") || null }) : json({ error: "sem APK publicado" }, 404);
      }
      if (url.pathname === "/termos" || url.pathname === "/privacidade") return legalPage(env, url.pathname.slice(1));
      if (url.pathname === "/obrigado") {
        const sid = url.searchParams.get("session_id") || "";
        const key = sid && await env.LICENSES.get("sess:" + sid);
        const app = esc(env.APP_NAME || "Central de Agentes");
        const body = key
          ? `<h1>Pagamento confirmado</h1><p>Esta é a sua chave de licença:</p><div class="k" id="k">${esc(key)}</div><button onclick="navigator.clipboard.writeText(document.getElementById('k').textContent);this.textContent='Copiada'">Copiar chave</button><p class="s">Abra o ${app}, vá em <b>Configurações → Cobrança</b>, cole a chave e clique em <b>Ativar</b>. Guarde esta chave.</p>`
          : `<h1>Processando o pagamento…</h1><p class="s">Esta página atualiza sozinha em alguns segundos.</p><script>setTimeout(()=>location.reload(),3000)</script>`;
        return new Response(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${app}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:10vh auto;padding:0 16px;color:#1a1a19}.k{font:600 24px ui-monospace,monospace;padding:16px;border:1px solid #ddd;border-radius:12px;margin:12px 0;text-align:center;letter-spacing:1px}button{font:inherit;font-weight:600;padding:10px 16px;border:0;border-radius:10px;background:#1a1a19;color:#fff;cursor:pointer}.s{color:#555}</style></head><body>${body}</body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
      }
      // Enrollment de computador remoto: o token é curto, descartável e não é uma licença.
      // O QR deve ser gerado por uma sessão que já conhece a chave da licença e expira em 10 min.
      if (url.pathname === "/enroll/new" && req.method === "POST") {
        const b = await req.json().catch(() => ({}));
        const key = String(b.key || "").toUpperCase().trim();
        const lic = key && await get(env, "lic:" + key);
        if (!lic || !isActive(lic)) return json({ error: "Licença não encontrada ou inativa." }, 403);
        const token = newEnrollToken();
        const now = Date.now();
        const scopes = Array.isArray(b.scopes) ? b.scopes.filter(x => typeof x === "string" && /^[a-z][a-z0-9_.:-]{1,60}$/.test(x)).slice(0, 20) : ["status.read", "files.read", "browser.observe"];
        await env.LICENSES.put("enroll:" + token, JSON.stringify({ key, scopes, created: now, exp: now + 10 * 60e3, used: false }), { expirationTtl: 11 * 60 });
        return json({ ok: true, token, payload: `cda://enroll?token=${encodeURIComponent(token)}`, expiresAt: now + 10 * 60e3, scopes });
      }
      if (url.pathname === "/enroll/claim" && req.method === "POST") {
        const b = await req.json().catch(() => ({}));
        const token = String(b.token || "").trim();
        const machine = String(b.machine || "").trim();
        if (!/^[A-Za-z0-9_-]{40,}$/.test(token) || !/^[A-Za-z0-9]{8,64}$/.test(machine)) return json({ error: "Dados de enrollment inválidos." }, 400);
        const rec = await get(env, "enroll:" + token);
        if (!rec || rec.used || rec.exp < Date.now()) return json({ error: "QR expirado ou já utilizado." }, 410);
        const lic = await get(env, "lic:" + rec.key);
        if (!lic || !isActive(lic)) return json({ error: "Licença inativa." }, 403);
        const max = Number(env.MAX_MACHINES || 2);
        if (!lic.machines.includes(machine)) {
          if (lic.machines.length >= max) return json({ error: `Esta licença já está em ${max} computador(es).` }, 403);
          lic.machines.push(machine);
        }
        rec.used = true; rec.usedAt = Date.now(); rec.machine = machine;
        await put(env, "lic:" + rec.key, lic);
        await put(env, "enroll:" + token, rec);
        const signed = await sign(env, { key: rec.key, email: lic.email, plan: lic.plan, status: "active", machine, scopes: rec.scopes, iat: Date.now(), exp: Date.now() + 3 * 864e5 });
        return json({ ok: true, token: signed, plan: lic.plan, scopes: rec.scopes, machine });
      }
      if (url.pathname === "/enroll" && req.method === "GET") {
        const app = esc(env.APP_NAME || "Central de Agentes");
        return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Autorizar computador · ${app}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:8vh auto;padding:0 18px;color:#1a1a19}form{display:grid;gap:12px}input,button{font:inherit;padding:12px;border:1px solid #ddd;border-radius:10px}button{background:#1f4e3d;color:white;border:0;font-weight:700;cursor:pointer}#qr{margin:18px 0;text-align:center}#payload{word-break:break-all;background:#f3f3f0;padding:12px;border-radius:8px;font-family:monospace;font-size:12px}</style><h1>Autorizar computador</h1><p>Gere um QR de uso único para um computador remoto. Ele expira em 10 minutos.</p><form id="f"><input id="key" placeholder="CDA-XXXX-XXXX-XXXX" required><button>Gerar QR</button></form><div id="qr"></div><pre id="payload"></pre><script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script><script>f.onsubmit=async e=>{e.preventDefault();qr.textContent='Gerando…';payload.textContent='';const r=await fetch('/enroll/new',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:key.value})});const j=await r.json();if(!r.ok){qr.textContent=j.error||'Não foi possível gerar';return}qr.innerHTML='';new QRCode(qr,{text:j.payload,width:240,height:240});payload.textContent=j.payload}</script></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
      }
      if (url.pathname === "/verify" && req.method === "POST") {
        const b = await req.json().catch(() => ({}));
        const key = String(b.key || "").toUpperCase().trim(); const machine = String(b.machine || "").slice(0, 64);
        const lic = key && await get(env, "lic:" + key);
        if (!lic) return json({ error: "Chave não encontrada." }, 404);
        if (!isActive(lic)) return json({ error: "Assinatura inativa ou cancelada." }, 403);
        const max = Number(env.MAX_MACHINES || 2);
        if (machine && !lic.machines.includes(machine)) {
          if (lic.machines.length >= max) return json({ error: `Esta licença já está em ${max} computador(es).` }, 403);
          lic.machines.push(machine); await put(env, "lic:" + key, lic);
        }
        const token = await sign(env, { key, email: lic.email, plan: lic.plan, status: "active", machine, iat: Date.now(), exp: Date.now() + 3 * 864e5 });
        const quota = await getQuota(env, { id: lic.key, plan: lic.plan || "pago", created: lic.created, email: lic.email });
        return json({ token, quota });
      }
      // Consulta da cota e saldo de tokens do cliente
      if ((url.pathname === "/usage" || url.pathname === "/quota") && (req.method === "GET" || req.method === "POST")) {
        const who = await whoIs(req, env);
        if (who.error) return json({ error: who.error }, who.status);
        const quota = await getQuota(env, who);
        return json({ ok: true, plan: who.plan, quota });
      }
      // O app pergunta se o pagamento feito neste PC já gerou a licença (ativação automática, sem copiar chave).
      // O cliente pago pede o endereço fixo do celular: o servidor cria o túnel e o endereço e devolve o token.
      if (url.pathname === "/tunnel" && req.method === "POST") {
        const who = await whoIs(req, env);
        if (who.error) return json({ error: who.error }, who.status);
        if (who.plan === "teste") return json({ error: "O endereço fixo para o celular vem com os planos pagos. No teste, use o endereço temporário." }, 402);
        if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID || !env.TUNNEL_ZONE) return json({ error: "Endereço fixo ainda não configurado pelo fornecedor." }, 503);
        const machine = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim().split(":").pop().trim();
        try { const t = await tunnelFor(env, machine); return json({ host: t.host, token: t.token }); }
        catch (e) { return json({ error: "Não consegui criar o endereço fixo: " + e.message }, 502); }
      }
      if (url.pathname.startsWith("/suporte/") && req.method === "POST") return suporteApi(url.pathname, req, env);
      if (url.pathname === "/suporte" && req.method === "GET") return new Response(suportePortalPage(env), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer" } });
      if (url.pathname === "/claim" && req.method === "POST") {
        const b = await req.json().catch(() => ({})); const machine = String(b.machine || "");
        if (!/^[A-Za-z0-9]{8,64}$/.test(machine)) return json({ error: "máquina inválida" }, 400);
        const key = await env.LICENSES.get("mach:" + machine);
        return key ? json({ key }) : json({ pending: true });
      }
      // Transcrição de áudio (mensagens de voz do WhatsApp/Telegram): repassa para o Whisper da Groq com a chave do servidor.
      if (url.pathname === "/v1/audio/transcriptions" && req.method === "POST") {
        const who = await whoIs(req, env);
        if (who.error) return json({ error: { message: who.error } }, who.status || 401);
        const gk = String(env.GROQ_KEY || "").trim();
        if (!gk) return json({ error: { message: "Transcrição de áudio indisponível no momento." } }, 503);
        const inForm = await req.formData();
        const file = inForm.get("file");
        if (!file || typeof file === "string") return json({ error: { message: "Envie o áudio no campo file." } }, 400);
        if (file.size > 25 * 1024 * 1024) return json({ error: { message: "Áudio grande demais (máximo 25 MB)." } }, 413);
        const out = new FormData();
        out.append("file", file, file.name || "audio.ogg");
        out.append("model", "whisper-large-v3-turbo");
        out.append("language", String(inForm.get("language") || "pt"));
        out.append("response_format", "json");
        const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", { method: "POST", headers: { authorization: "Bearer " + gk }, body: out });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return json({ error: { message: "Não consegui transcrever o áudio agora." } }, 502);
        return json({ text: String(j.text || "").trim() });
      }
      if (url.pathname === "/v1/images/generations" && req.method === "POST") return rotaImagens(req, env);
      if (url.pathname === "/v1/chat/completions" && req.method === "POST") return orchestrate(req, env);
      if (url.pathname === "/v1/diagnostico") {
        const w = await whoIs(req, env);
        const sl = String(env.SEM_LIMITE || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
        if (w.error || !(sl.includes(String(w.id || "").toLowerCase()) || sl.includes(String(w.email || "").toLowerCase()))) return json({ error: { message: "Sem acesso." } }, 403);
        return json({ falhas: parseVar(await env.LICENSES.get("diag:falhas"), []) });
      }
      if (url.pathname === "/v1/models") return json({ object: "list", data: TIERS.map(id => ({ id, object: "model", owned_by: env.APP_NAME || "central", context_length: 128000 })) });
      if (url.pathname === "/" || url.pathname === "/central") return landingPage(env);
      if (url.pathname === "/logo.png") return new Response(Uint8Array.from(atob(LOGO_B64), c => c.charCodeAt(0)), { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
      // Portal da Stripe direto, já no cliente certo (sem pedir e-mail): a Central manda a licença + máquina.
      // Funciona também com a assinatura atrasada ou cancelada, para o cliente conseguir pagar ou reativar.
      if (url.pathname === "/portal" && req.method === "POST") {
        const auth = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
        const [k, machine] = auth.split(":");
        const fallback = String(env.PORTAL_COBRANCA || "").trim();
        if (!k || k === "trial" || !machine) return json({ url: fallback || null, modo: "login" });
        const lic = await get(env, "lic:" + k);
        if (!lic || !(lic.machines || []).includes(machine)) return json({ error: "Licença não encontrada neste computador." }, 401);
        const sk = String(env.STRIPE_SECRET_KEY || "").trim();
        const loginUrl = fallback ? fallback + (lic.email ? "?prefilled_email=" + encodeURIComponent(lic.email) : "") : null;
        // Licença antiga ou criada à mão (sem vínculo): procura o cliente na Stripe pelo e-mail e grava o vínculo.
        let aviso = "";
        if (sk && !lic.customer && lic.email) {
          try {
            const rc = await fetch("https://api.stripe.com/v1/customers?limit=1&email=" + encodeURIComponent(lic.email), { headers: { authorization: "Bearer " + sk } });
            const jc = await rc.json().catch(() => ({}));
            const cus = rc.ok && jc.data && jc.data[0];
            if (cus && cus.id) { lic.customer = cus.id; try { await put(env, "lic:" + k, lic); } catch {} }
            else aviso = rc.ok ? "Nenhum cliente na Stripe com o e-mail desta licença." : ((jc.error && jc.error.message) || "Stripe não respondeu");
          } catch { aviso = "Stripe não respondeu"; }
        }
        if (!sk || !lic.customer) return json({ url: loginUrl, modo: "login", ...(aviso ? { aviso } : {}) });
        const body = new URLSearchParams({ customer: lic.customer, return_url: String(env.PORTAL_RETORNO || "https://agentes.stockline.com.br/obrigado"), locale: "pt-BR" });
        const r = await fetch("https://api.stripe.com/v1/billing_portal/sessions", { method: "POST", headers: { authorization: "Bearer " + sk, "content-type": "application/x-www-form-urlencoded" }, body });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.url) return json({ url: fallback || null, modo: "login", aviso: (j.error && j.error.message) || "Stripe não respondeu" });
        return json({ url: j.url, modo: "direto" });
      }
      // Portal de cobrança da Stripe (faturas, cartão e cancelamento): o link vem de PORTAL_COBRANCA no wrangler.toml.
      if (url.pathname === "/cobranca") {
        const portal = String(env.PORTAL_COBRANCA || "").trim();
        const email = (url.searchParams.get("email") || "").trim().slice(0, 200);
        if (/^https:\/\/billing\.stripe\.com\//.test(portal)) {
          const dest = portal + (email && /^[^@\s]+@[^@\s]+$/.test(email) ? (portal.includes("?") ? "&" : "?") + "prefilled_email=" + encodeURIComponent(email) : "");
          return Response.redirect(dest, 302);
        }
        const contato = String(env.CONTATO_SUPORTE || "").replace(/[<>&"]/g, "");
        return new Response(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cobranças</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0F1915;color:#EAF5EF;font-family:system-ui,sans-serif}.c{max-width:420px;padding:28px;text-align:center}p{color:#9BB5A8;line-height:1.5}</style></head><body><div class="c"><h2>Cobranças e assinatura</h2><p>Para ver suas faturas, trocar o cartão ou cancelar, fale com o suporte${contato ? ": <b>" + contato + "</b>" : "."}</p></div></body></html>`, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
      }
      if (url.pathname.startsWith("/oauth/")) { const r = await oauthRotas(req, env, url); if (r) return r; }
      if (url.pathname === "/status") return json({ ok: true, servico: "licencas" });
      return json({ error: "não encontrado" }, 404);
    } catch (e) { return json({ error: String(e.message || e) }, 400); }
  },
};
