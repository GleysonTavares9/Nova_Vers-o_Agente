// Ferramenta de teste: conversa com o navegador interno do app (WebView) pelo modo de depuração.
// Uso: node cdp-teste.mjs <porta> "<expressão JS>" [esperaMs]
// Mostra o resultado da expressão e os erros de console/JS que aconteceram durante a espera.
const [port = "9229", expr = "location.href", waitMs = "1500"] = process.argv.slice(2);
const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = list.find(p => p.type === "page" && !/^about:blank/.test(p.url)) || list[0];
if (!page) { console.log(JSON.stringify({ error: "nenhuma página" })); process.exit(0); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map(); const logs = [];
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(m.params.type))
    logs.push(m.params.type + ": " + m.params.args.map(a => a.value ?? a.description ?? "").join(" ").slice(0, 300));
  if (m.method === "Runtime.exceptionThrown") logs.push("exceção: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 400));
  if (m.method === "Log.entryAdded" && m.params.entry.level === "error") logs.push("log: " + m.params.entry.text.slice(0, 300) + " " + (m.params.entry.url || ""));
};
await new Promise(r => ws.onopen = r);
await send("Runtime.enable"); await send("Log.enable");
const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
await new Promise(r => setTimeout(r, Number(waitMs)));
console.log(JSON.stringify({ url: page.url, result: r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description ?? r.result, logs }, null, 1).slice(0, 6000));
ws.close(); process.exit(0);
