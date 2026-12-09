// Teste de ponta a ponta da Central na nuvem com Cloudflare (KV, Durable Object, alarmes) e IAs simulados.
import assert from "node:assert/strict";
const PASTA = process.argv[2] || "."; // rodar: node servidor-de-licencas/teste-nuvem.mjs
const worker = (await import(PASTA + "/worker.js")).default;
const { AgenteNuvem } = await import(PASTA + "/worker.js");

// ---------- KV
const kv = new Map();
const LICENSES = { async get(k) { return kv.has(k) ? kv.get(k) : null; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); }, async list({ prefix }) { return { keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; } };
// ---------- Durable Objects
const objetos = new Map();
const hex = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
function armazenamento() {
  const m = new Map(); let alarme = null;
  return { m, get alarme() { return alarme; }, async get(k) { return m.has(k) ? structuredClone(m.get(k)) : undefined; }, async put(k, v) { m.set(k, structuredClone(v)); }, async delete(k) { return m.delete(k); }, async setAlarm(t) { alarme = t; }, async deleteAlarm() { alarme = null; }, async getAlarm() { return alarme; } };
}
import { createHash } from "node:crypto";
const AGENTE = {
  idFromName(n) { return { _h: createHash("sha256").update(n).digest("hex") }; },
  idFromString(s) { if (!/^[0-9a-f]{64}$/.test(s)) throw new Error("id inválido"); return { _h: s }; },
  get(id) {
    const h = id._h;
    if (!objetos.has(h)) objetos.set(h, new AgenteNuvem({ storage: armazenamento(), id: { toString: () => h } }, env));
    const o = objetos.get(h);
    return { id: { toString: () => h }, async fetch(u, init) { return o.fetch(new Request(u, init)); } };
  },
};
const env = {
  LICENSES, AGENTE, APP_NAME: "Central de Agentes", OAUTH_BASE: "https://agentes.stockline.com.br", PRIVATE_KEY: "chave-privada-de-teste",
  ROUTES: JSON.stringify({ rapido: [{ base: "https://ia.teste/v1", model: "ia-teste", key: "IA_KEY" }], padrao: [{ base: "https://ia.teste/v1", model: "ia-teste", key: "IA_KEY" }], avancado: [{ base: "https://ia.teste/v1", model: "ia-teste", key: "IA_KEY" }] }),
  IA_KEY: "x", TRIAL_DAYS: "7", GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsec", MAX_CELULARES: "2",
};

// ---------- internet simulada
const log = { ia: 0, gmailEnviado: null, pedidosIA: [] };
let roteiro = []; // respostas do executor, em ordem
const resp = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { "content-type": "application/json" } });
globalThis.fetch = async (u, init = {}) => {
  const url = String(u instanceof Request ? u.url : u);
  if (url.startsWith("https://ia.teste/v1/chat/completions")) {
    log.ia++; const b = JSON.parse(init.body); log.pedidosIA.push(b);
    const sys = b.messages.find((m) => m.role === "system" && !m.content.startsWith("Você é a inteligência"))?.content || "";
    if (sys.startsWith("Você planeja")) return resp({ choices: [{ message: { role: "assistant", content: '```json\n{"tipo":"tarefa","plano":["Pesquisar","Montar tabela","Entregar"]}\n```' } }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } });
    if (sys.startsWith("Você é o revisor")) { const r = roteiro.revisor?.shift() ?? '{"ok":true}'; return resp({ choices: [{ message: { role: "assistant", content: r } }] }); }
    // executor: confere que toda tool_call tem resposta
    const ids = new Set(); for (const m of b.messages) { if (m.tool_calls) m.tool_calls.forEach((c) => ids.add(c.id)); if (m.role === "tool") ids.delete(m.tool_call_id); }
    assert.equal(ids.size, 0, "tool_call sem resposta enviada à IA");
    const prox = roteiro.shift(); assert.ok(prox, "roteiro acabou"); return resp({ choices: [{ message: prox, finish_reason: "stop" }], usage: { prompt_tokens: 500, completion_tokens: 50, total_tokens: 550 } });
  }
  if (url.startsWith("https://html.duckduckgo.com/")) return new Response(`<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fanp.gov.br%2Fprecos">Preços ANP</a><a class="result__snippet" href="x">Diesel S10 em BH: R$ 6,19</a>`);
  if (url === "https://oauth2.googleapis.com/token") { const p = new URLSearchParams(init.body); if (p.get("grant_type") === "refresh_token") return resp({ access_token: "acesso-novo", expires_in: 3600 }); return resp({ access_token: "acesso-1", refresh_token: "refresh-1", expires_in: 3600 }); }
  if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/send")) { assert.equal(init.headers.authorization, "Bearer acesso-novo"); log.gmailEnviado = JSON.parse(init.body); return resp({ id: "enviado1" }); }
  if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages?")) return resp({ messages: [{ id: "m1" }] });
  if (url.startsWith("https://gmail.googleapis.com/gmail/v1/users/me/messages/m1")) return resp({ id: "m1", labelIds: ["UNREAD"], snippet: "Reunião amanhã", payload: { headers: [{ name: "From", value: "Ana <ana@x.com>" }, { name: "Subject", value: "Reunião" }, { name: "Date", value: "Tue, 8 Dec 2026" }] } });
  throw new Error("fetch inesperado: " + url);
};

// ---------- ajudantes
const BASE = "https://agentes.stockline.com.br";
const chamar = async (cred, acao, corpo) => { const r = await worker.fetch(new Request(BASE + "/nuvem/api/" + acao, { method: "POST", headers: { authorization: "Bearer " + cred, "content-type": "application/json", "x-tz": "America/Sao_Paulo" }, body: JSON.stringify(corpo || {}) }), env); return { st: r.status, j: await r.json() }; };
async function rodarAlarmes(max = 50) { for (let i = 0; i < max; i++) { let algum = false; for (const o of objetos.values()) { const a = o.st.alarme; const fila = (await o.st.get("fila")) || []; if (a && (a <= Date.now() + 100 || fila.length)) { await o.st.deleteAlarm(); await o.alarm(); algum = true; } } if (!algum) return i; } throw new Error("alarmes não pararam"); }
const call = (name, args, id) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

// 1) página
{ const r = await worker.fetch(new Request(BASE + "/nuvem"), env); assert.equal(r.status, 200); const h = await r.text(); const js = h.slice(h.indexOf("<script>") + 8, h.lastIndexOf("</script>")); (await import("node:fs")).writeFileSync("/tmp/nuvem-app-script.js", js); assert.ok(h.includes("Começar teste grátis")); console.log("✓ página /nuvem"); }

// 2) teste grátis + conversa com plano → ferramentas → verificação (com correção) → resposta + arquivo
const T = "trial:cel0123456789abcdef0123456789abcdef";
{ const { st, j } = await chamar(T, "entrar"); assert.equal(st, 200); assert.equal(j.plano, "teste"); console.log("✓ entrar no teste grátis"); }
roteiro = [
  { role: "assistant", content: "Vou pesquisar.", tool_calls: [call("pesquisar_web", { consulta: "preço diesel BH" }, "a1")] },
  { role: "assistant", content: "", tool_calls: [call("criar_arquivo", { nome: "diesel.csv", conteudo: "posto;preço\nANP;6,19" }, "a2"), call("memoria_salvar", { titulo: "Combustível preferido", conteudo: "Diesel S10" }, "a3")] },
  { role: "assistant", content: "Diesel S10 em BH: R$ 6,19 (ANP)." },
  { role: "assistant", content: "Diesel S10 em BH: **R$ 6,19** (fonte: ANP). Tabela no arquivo diesel.csv." },
];
roteiro.revisor = ['{"ok":false,"problema":"faltou citar o arquivo"}', '{"ok":true}'];
let conv;
{ const { j } = await chamar(T, "enviar", { texto: "Pesquise o preço do diesel em BH e faça uma tabela", nivel: "padrao" }); conv = j.conversa; assert.ok(conv);
  await rodarAlarmes();
  const { j: c } = await chamar(T, "conversa", { id: conv });
  const tipos = c.eventos.map((e) => e.tipo); console.log("   eventos:", tipos.join(" → "));
  assert.equal(c.estado, "concluido"); assert.ok(tipos.includes("plano")); assert.ok(tipos.includes("verificacao")); assert.equal(tipos.at(-1), "resposta");
  assert.ok(c.eventos.at(-1).texto.includes("diesel.csv"));
  const arq = c.eventos.find((e) => e.tipo === "arquivo"); assert.ok(arq?.link);
  const d = await worker.fetch(new Request(arq.link), env); assert.equal(d.status, 200); const corpo = await d.text(); assert.ok(corpo.includes("ANP;6,19")); assert.match(d.headers.get("content-disposition"), /diesel\.csv/);
  const bad = await worker.fetch(new Request(arq.link.replace(/\/[0-9a-f]{32}\//, "/" + "0".repeat(32) + "/")), env); assert.equal(bad.status, 404);
  const { j: m } = await chamar(T, "memorias"); assert.equal(m.memorias[0].titulo, "Combustível preferido");
  console.log("✓ planejar → executar → verificar (corrigiu 1 vez) → arquivo para baixar → memória");
  const usado = Number(kv.get([...kv.keys()].find((k) => k.startsWith("tokens:trial:"))) || 0); assert.ok(usado > 0); console.log("✓ cota de tokens contada no servidor:", usado);
}
// memória entra nas instruções do próximo pedido
roteiro = [{ role: "assistant", content: "Seu combustível é diesel S10." }];
{ log.pedidosIA = []; await chamar(T, "enviar", { texto: "qual meu combustível preferido?", conversa: conv }); await rodarAlarmes();
  const exec = log.pedidosIA.find((b) => b.tools); assert.ok(exec.messages[1].content.includes("Diesel S10")); console.log("✓ memória relevante entra no contexto"); }

// 3) conector Google pela nuvem + e-mail com aprovação + renovação automática do acesso
{ const { j } = await chamar(T, "conectar", { p: "google" }); const u = new URL(j.url); const state = u.searchParams.get("state"); assert.ok(u.searchParams.get("code_challenge"));
  const r = await worker.fetch(new Request(BASE + "/oauth/retorno?state=" + state + "&code=abc"), env); assert.equal(r.status, 200); assert.ok((await r.text()).includes("Conectado"));
  const { j: cs } = await chamar(T, "conectores"); assert.ok(cs.conectores.find((c) => c.p === "google").ligado);
  const o = [...objetos.values()][0]; const salvo = await o.st.get("con:google"); assert.ok(!salvo.includes("acesso-1"), "token não pode ficar em texto puro");
  // força o acesso a vencer para testar a renovação
  const { _teste } = await import(PASTA + "/nuvem.js");
  console.log("✓ conector Google ligado pela nuvem (acesso criptografado)");
  const dados = JSON.parse(JSON.stringify(await o.st.get("con:google")));
  // vence o acesso: grava de novo com exp no passado
  const t = await (async () => { const orig = o.acesso.bind(o); return orig; })();
  o.st.m.set("con:google", dados);
  const venc = async () => { const nuv = await import(PASTA + "/nuvem.js"); };
  await venc();
}
{ // e-mail: busca + envio que pede aprovação
  const o = [...objetos.values()][0];
  // expira o acesso salvo
  const s = await o.st.get("con:google"); const plain = await (async () => { const [iv, c] = s.split("."); return { iv, c }; })(); assert.ok(plain.iv && plain.c);
  const origAcesso = o.acesso; let renovou = false;
  o.acesso = async function (prov) { const r = await origAcesso.call(this, prov); return r; };
  // troca o exp para o passado decifrando/cifrando via o próprio fluxo: grava um token vencido pelo endpoint interno
  await AGENTE.get(AGENTE.idFromString(o.ctx.id.toString())).fetch("https://agente/conector", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ p: "google", grupos: [], access: "acesso-velho", refresh: "refresh-1", expires_in: 1 }) });
  roteiro = [
    { role: "assistant", content: "", tool_calls: [call("gmail_buscar", { consulta: "is:unread" }, "g1")] },
    { role: "assistant", content: "Vou responder a Ana.", tool_calls: [call("gmail_enviar", { para: "ana@x.com", assunto: "Re: Reunião", corpo: "Confirmado, até amanhã!" }, "g2"), call("memoria_buscar", { consulta: "ana" }, "g3")] },
    { role: "assistant", content: "Respondi a Ana confirmando a reunião." },
  ];
  roteiro.revisor = ['{"ok":true}'];
  const { j } = await chamar(T, "enviar", { texto: "veja meus e-mails não lidos e responda a Ana confirmando" }); const id = j.conversa;
  await rodarAlarmes();
  let { j: c } = await chamar(T, "conversa", { id }); assert.equal(c.estado, "aguardando"); assert.ok(c.pendente.texto.includes("ana@x.com")); assert.equal(log.gmailEnviado, null);
  console.log("✓ envio de e-mail parou pedindo SIM:", c.pendente.titulo);
  await chamar(T, "aprovar", { conversa: id, sim: true }); await rodarAlarmes();
  ({ j: c } = await chamar(T, "conversa", { id })); assert.equal(c.estado, "concluido"); assert.ok(log.gmailEnviado?.raw);
  const raw = Buffer.from(log.gmailEnviado.raw, "base64url").toString(); assert.ok(raw.includes("To: ana@x.com")); assert.ok(raw.includes("=?UTF-8?B?"));
  console.log("✓ aprovado → e-mail enviado (acesso vencido foi renovado sozinho) → tarefa concluída");
}
// recusa
{ roteiro = [{ role: "assistant", content: "", tool_calls: [call("gmail_enviar", { para: "b@x.com", assunto: "Oi", corpo: "Oi" }, "r1")] }, { role: "assistant", content: "Tudo bem, não enviei." }];
  const { j } = await chamar(T, "enviar", { texto: "mande oi para b@x.com" }); log.gmailEnviado = null; await rodarAlarmes();
  await chamar(T, "aprovar", { conversa: j.conversa, sim: false }); await rodarAlarmes();
  const { j: c } = await chamar(T, "conversa", { id: j.conversa }); assert.equal(c.estado, "concluido"); assert.equal(log.gmailEnviado, null); console.log("✓ recusa: nada enviado"); }

// 4) tarefa agendada (heartbeat)
{ roteiro = [{ role: "assistant", content: "", tool_calls: [call("agendar_tarefa", { pedido: "Resumir e-mails não lidos", quando: "2026-12-10T08:00", repetir: "diario" }, "s1")] }, { role: "assistant", content: "Agendei todo dia às 8h." }];
  const { j } = await chamar(T, "enviar", { texto: "todo dia às 8h resuma meus e-mails" }); await rodarAlarmes();
  const { j: ag } = await chamar(T, "agendadas"); assert.equal(ag.tarefas.length, 1); console.log("✓ agendada:", ag.tarefas[0].quandoTexto);
  const o = [...objetos.values()][0]; const l = await o.st.get("agenda"); const antes = l[0].quando; l[0].quando = Date.now() - 1000; await o.st.put("agenda", l); await o.st.setAlarm(Date.now());
  roteiro = [{ role: "assistant", content: "", tool_calls: [call("gmail_buscar", {}, "h1")] }, { role: "assistant", content: "Resumo: 1 e-mail da Ana sobre reunião." }];
  await rodarAlarmes();
  const { j: cs } = await chamar(T, "conversas"); assert.ok(cs.conversas[0].titulo.startsWith("[Tarefa agendada]")); assert.equal(cs.conversas[0].estado, "concluido");
  assert.ok(cs.novidades.some((n) => n.texto.startsWith("Tarefa agendada concluída")));
  const l2 = await o.st.get("agenda"); assert.ok(l2[0].quando > Date.now()); assert.ok(o.st.alarme && o.st.alarme <= l2[0].quando);
  console.log("✓ heartbeat rodou a tarefa sozinho, avisou no app e reagendou para", new Date(l2[0].quando).toISOString());
}

// 5) parar no meio
{ roteiro = [{ role: "assistant", content: "", tool_calls: [call("pesquisar_web", { consulta: "x" }, "p1")] }];
  const { j } = await chamar(T, "enviar", { texto: "pesquise algo longo" });
  const o = [...objetos.values()][0]; await o.st.deleteAlarm(); await o.alarm(); // planejou
  await chamar(T, "parar", { conversa: j.conversa }); await rodarAlarmes();
  const { j: c } = await chamar(T, "conversa", { id: j.conversa }); assert.equal(c.estado, "parado"); roteiro = []; console.log("✓ parar interrompe a tarefa"); }

// 6) IA fora do ar → 3 tentativas e erro claro
{ const f = globalThis.fetch; globalThis.fetch = async (u, i) => String(u).startsWith("https://ia.teste") ? new Response("{}", { status: 503 }) : f(u, i);
  const { j } = await chamar(T, "enviar", { texto: "oi" }); await rodarAlarmes();
  const { j: c } = await chamar(T, "conversa", { id: j.conversa }); assert.equal(c.estado, "erro"); globalThis.fetch = f; console.log("✓ IA fora do ar → erro claro depois de 3 tentativas:", c.eventos.at(-1).texto.slice(0, 70)); }

// 7) licença paga: celulares contam à parte dos computadores, com limite
{ kv.set("lic:ABCD1234", JSON.stringify({ key: "ABCD1234", status: "active", plan: "pro", email: "c@x.com", machines: ["pc1aaaaaaa", "pc2aaaaaaa"], created: Date.now() }));
  assert.equal((await chamar("ABCD1234:cel1111111111", "entrar")).st, 200);
  assert.equal((await chamar("ABCD1234:cel2222222222", "entrar")).st, 200);
  const r = await chamar("ABCD1234:cel3333333333", "entrar"); assert.equal(r.st, 403); console.log("✓ licença paga: 2 computadores + 2 celulares; 3º celular recusado:", r.j.error);
  assert.equal((await chamar("ERRADA99:cel1111111111", "entrar")).st, 401);
  assert.equal((await chamar("semaparelho", "entrar")).st, 401); assert.equal((await chamar("trial:cfgabcdiag", "entrar")).st, 401); console.log("✓ chave errada e pedido sem aparelho recusados"); }
// 8) isolamento: outro usuário não vê as conversas
{ const { j } = await chamar("trial:celabcdef00000000000000000000000000", "conversas"); assert.equal(j.conversas.length, 0); console.log("✓ cada usuário só vê as próprias conversas"); }
console.log("\nTODOS OS TESTES PASSARAM · chamadas à IA:", log.ia);
