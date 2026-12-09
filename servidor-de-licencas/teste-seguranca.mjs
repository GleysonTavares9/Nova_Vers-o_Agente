// Teste das travas do teste grátis: diagnóstico, testes por endereço e teto diário.
import assert from "node:assert/strict";
const PASTA = process.argv[2] || "."; // rodar: cd servidor-de-licencas && node teste-seguranca.mjs
const worker = (await import(PASTA + "/worker.js")).default;
const kv = new Map();
const LICENSES = { async get(k) { return kv.get(k) ?? null; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); }, async list() { return { keys: [], list_complete: true }; } };
const env = { LICENSES, IA_KEY: "x", TRIAL_DAYS: "7", ROUTES: JSON.stringify(Object.fromEntries(["rapido", "padrao", "avancado"].map((t) => [t, [{ base: "https://ia.teste/v1", model: "gemini-flash-lite-latest", key: "IA_KEY" }]]))) };
let ultimo = null; let caro = false;
globalThis.fetch = async (u, i) => { ultimo = JSON.parse(i.body); return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: caro ? { prompt_tokens: 1000000, completion_tokens: 1000000, total_tokens: 2000000 } : { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }), { headers: { "content-type": "application/json" } }); };
const pedir = (cred, ip, extra = {}) => worker.fetch(new Request("https://x/v1/chat/completions", { method: "POST", headers: { authorization: "Bearer " + cred, "content-type": "application/json", ...(ip ? { "cf-connecting-ip": ip } : {}) }, body: JSON.stringify({ model: "avancado", messages: [{ role: "user", content: "oi" }], tools: [{ type: "function", function: { name: "x", parameters: {} } }], ...extra }) }), env);
// 1) diagnóstico: só ping curto, sem ferramentas, IA rápida; não cria teste
let r = await pedir("trial:cfgabc123diag", "1.1.1.1"); assert.equal(r.status, 200);
assert.equal(ultimo.max_tokens, 16); assert.equal(ultimo.tools, undefined);
assert.ok(![...kv.keys()].some((k) => k === "trial:cfgabc123diag")); console.log("✓ diagnóstico vira só um ping curto (16 tokens, sem ferramentas) e não gera teste grátis");
r = await pedir("trial:cfgabc123diag", "1.1.1.1", { messages: [{ role: "user", content: "x".repeat(5000) }] }); assert.equal(r.status, 400); console.log("✓ diagnóstico com texto grande é recusado");
for (let i = 0; i < 19; i++) await pedir("trial:cfg" + i + "diag", "1.1.1.1");
r = await pedir("trial:cfgzzdiag", "1.1.1.1"); assert.equal(r.status, 429); console.log("✓ 21º diagnóstico do mesmo endereço no dia é recusado");
// 2) testes grátis por endereço de internet
for (const m of ["aaaaaaaa1", "aaaaaaaa2", "aaaaaaaa3"]) assert.equal((await pedir("trial:" + m, "2.2.2.2")).status, 200);
r = await pedir("trial:aaaaaaaa4", "2.2.2.2"); assert.equal(r.status, 429); console.log("✓ 4º teste grátis novo na mesma conexão no dia é recusado:", (await r.json()).error.message);
assert.equal((await pedir("trial:aaaaaaaa1", "2.2.2.2")).status, 200); console.log("✓ quem já tem teste continua usando normalmente");
assert.equal((await pedir("trial:aaaaaaaa5", "3.3.3.3")).status, 200); console.log("✓ outra conexão consegue começar o teste");
caro = true;
// 3) teto diário de gasto dos testes (cada resposta simulada custa caro)
let bloqueado = false; for (let i = 0; i < 300 && !bloqueado; i++) { const j = await (await pedir("trial:bbbbbbbb" + i, "9.9." + Math.floor(i / 3) + ".1")).json(); bloqueado = /muita procura/.test(j.choices?.[0]?.message?.content || ""); }
assert.ok(bloqueado); console.log("✓ teto diário de gasto dos testes grátis segura o custo (gasto do dia: US$", Number(kv.get([...kv.keys()].find((k) => k.startsWith("custo:testes:")))).toFixed(2) + ")");
kv.set("lic:PAGO1234", JSON.stringify({ key: "PAGO1234", status: "active", plan: "pro", machines: ["pcpcpcpc1"], created: Date.now() }));
assert.equal((await pedir("PAGO1234:pcpcpcpc1", "3.3.3.3")).status, 200); const j = await (await pedir("PAGO1234:pcpcpcpc1", "3.3.3.3")).json(); assert.ok(!/muita procura/.test(j.choices[0].message.content)); console.log("✓ licença paga não é afetada pelo teto dos testes");
console.log("\nTRAVAS OK");
