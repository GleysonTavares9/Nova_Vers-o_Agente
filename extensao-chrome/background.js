// Central de Agentes — extensão do Chrome (v3).
// Deixa o agente da Central usar ESTE Chrome (com as contas do dono) só quando o dono liga a chave no ícone.
// Conversa só com a Central deste computador (127.0.0.1). Cada aba controlada fica num grupo verde "Central".
const PORTAS = [4178, 4173];
const ESPERA_MS = 25000;
let ativo = false, porta = 0, rodando = false, ultimoContato = 0;
const presas = new Set(); // abas com o depurador ligado

async function lerConfig() { const c = await chrome.storage.local.get({ ligado: false, porta: 0 }); ativo = !!c.ligado; return c; }
function selo(estado) {
  const m = { on: ["ON", "#1F8F5F"], espera: ["…", "#F59E0B"], off: ["", "#000000"], erro: ["!", "#B91C1C"] }[estado] || ["", "#000"];
  chrome.action.setBadgeText({ text: m[0] }); chrome.action.setBadgeBackgroundColor({ color: m[1] });
}
async function acharCentral() {
  const c = await lerConfig();
  for (const p of c.porta ? [c.porta, ...PORTAS] : PORTAS) {
    try { const r = await fetch(`http://127.0.0.1:${p}/api/extensao/status`, { headers: { "x-central": "1" }, signal: AbortSignal.timeout(3000) }); if (r.ok) return p; } catch {}
  }
  return 0;
}
async function pedir(caminho, opcoes = {}) {
  return fetch(`http://127.0.0.1:${porta}${caminho}`, { ...opcoes, headers: { "x-central": "1", "content-type": "application/json", ...(opcoes.headers || {}) } });
}

// ---------- comandos que a Central manda ----------
async function marcarAba(tabId) {
  try { const t = await chrome.tabs.get(tabId); if (t.groupId === -1) { const g = await chrome.tabs.group({ tabIds: [tabId] }); await chrome.tabGroups.update(g, { title: "Central", color: "green" }); } } catch {}
}
async function prender(tabId) {
  if (presas.has(tabId)) return;
  try { await chrome.debugger.attach({ tabId }, "1.3"); } catch (e) { if (!/already attached/i.test(String(e?.message))) throw e; }
  presas.add(tabId); marcarAba(tabId);
}
async function executar(cmd) {
  switch (cmd.tipo) {
    case "abas": return (await chrome.tabs.query({})).filter((t) => /^https?:|^file:/.test(t.url || "")).map((t) => ({ id: t.id, titulo: t.title, url: t.url, ativa: t.active, janela: t.windowId }));
    case "nova_aba": { const t = await chrome.tabs.create({ url: cmd.url || "about:blank", active: true }); await prender(t.id); return { id: t.id }; }
    case "ativar": { const t = await chrome.tabs.update(cmd.tabId, { active: true }); await chrome.windows.update(t.windowId, { focused: true }).catch(() => {}); return { id: t.id }; }
    case "fechar": { presas.delete(cmd.tabId); await chrome.tabs.remove(cmd.tabId); return { ok: true }; }
    case "soltar": { if (presas.delete(cmd.tabId)) await chrome.debugger.detach({ tabId: cmd.tabId }).catch(() => {}); return { ok: true }; }
    case "cdp": { await prender(cmd.tabId); return await chrome.debugger.sendCommand({ tabId: cmd.tabId }, cmd.method, cmd.params || {}); }
  }
  throw new Error("comando desconhecido: " + cmd.tipo);
}

// ---------- laço: espera pedidos da Central (só com a chave ligada) ----------
async function laco() {
  if (rodando) return; rodando = true;
  try {
    while ((await lerConfig()).ligado) {
      if (!porta) { selo("espera"); porta = await acharCentral(); if (!porta) { selo("erro"); await new Promise((r) => setTimeout(r, 5000)); continue; } }
      let r;
      try { r = await pedir("/api/extensao/esperar", { signal: AbortSignal.timeout(ESPERA_MS + 5000) }); }
      catch { porta = 0; selo("erro"); await new Promise((r) => setTimeout(r, 3000)); continue; }
      ultimoContato = Date.now(); selo("on");
      chrome.runtime.getPlatformInfo(() => {}); // mantém a extensão acordada enquanto ligada
      if (r.status !== 200) continue;
      const cmd = await r.json().catch(() => null); if (!cmd?.id) continue;
      let resposta;
      try { resposta = { id: cmd.id, ok: true, resultado: await executar(cmd) }; }
      catch (e) { resposta = { id: cmd.id, ok: false, erro: String(e?.message || e) }; }
      await pedir("/api/extensao/resposta", { method: "POST", body: JSON.stringify(resposta) }).catch(() => {});
    }
  } finally { rodando = false; }
  selo("off");
  for (const tabId of presas) chrome.debugger.detach({ tabId }).catch(() => {});
  presas.clear();
}

chrome.debugger.onDetach.addListener(({ tabId }) => presas.delete(tabId));
chrome.tabs.onRemoved.addListener((tabId) => presas.delete(tabId));
chrome.alarms.create("central-acordar", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => { laco(); });
chrome.runtime.onStartup.addListener(() => { laco(); });
chrome.runtime.onInstalled.addListener(() => { laco(); });
chrome.storage.onChanged.addListener((m) => { if (m.ligado) { porta = 0; laco(); } });
chrome.runtime.onMessage.addListener((msg, _s, responder) => {
  if (msg?.tipo === "estado") { lerConfig().then(() => responder({ ativo, porta, conectado: !!porta && Date.now() - ultimoContato < ESPERA_MS + 10000 })); return true; }
});
laco();
