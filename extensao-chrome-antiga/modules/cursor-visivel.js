// Central de Agentes — cursor visível: quando o agente clica ou digita numa aba, desenha uma setinha
// que desliza até o ponto, faz uma "onda" no clique e mostra "digitando…". É só desenho (não bloqueia
// cliques, não lê nada da página) e some sozinho depois de alguns segundos parado.
const DESENHO = (x, y, tipo) => `(() => { try {
  const d = document, id = "__cda_cursor";
  let c = d.getElementById(id);
  if (!c) {
    c = d.createElement("div"); c.id = id; c.setAttribute("aria-hidden", "true");
    c.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transition:transform .42s cubic-bezier(.2,.8,.2,1),opacity .35s;opacity:0;will-change:transform";
    c.innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30" style="filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))"><path d="M3 2 L3 24 L9 18.5 L13.2 28 L17 26.3 L12.9 17 L21 17 Z" fill="#1F8F5F" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>' +
      '<span style="position:absolute;left:22px;top:22px;white-space:nowrap;font:600 11px/1 system-ui,Segoe UI,sans-serif;color:#fff;background:#1F8F5F;border-radius:9px;padding:4px 8px;box-shadow:0 2px 6px rgba(0,0,0,.25)">Agente</span>';
    (d.body || d.documentElement).appendChild(c);
    c.style.transform = "translate(" + (innerWidth / 2) + "px," + (innerHeight / 2) + "px)";
  }
  const tag = c.querySelector("span");
  c.style.opacity = "1";
  if (${JSON.stringify(tipo)} !== "digitar") c.style.transform = "translate(" + (${x} - 3) + "px," + (${y} - 2) + "px)";
  tag.textContent = ${JSON.stringify(tipo)} === "digitar" ? "Agente · digitando…" : "Agente";
  if (${JSON.stringify(tipo)} === "clique") {
    const o = d.createElement("div");
    o.style.cssText = "position:fixed;left:${x}px;top:${y}px;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;border:3px solid #3DDC97;z-index:2147483646;pointer-events:none;opacity:.95;transition:transform .55s ease-out,opacity .55s ease-out";
    (d.body || d.documentElement).appendChild(o);
    setTimeout(() => { o.style.transform = "scale(4.2)"; o.style.opacity = "0"; }, 430);
    setTimeout(() => o.remove(), 1100);
  }
  clearTimeout(window.__cdaCursorT);
  window.__cdaCursorT = setTimeout(() => { c.style.opacity = "0"; }, 6000);
} catch {} })()`;

const ESPERA_CLIQUE = 450; // tempo da setinha chegar antes do clique de verdade

// Chamado antes de cada comando do agente. Nunca impede o comando: qualquer falha aqui é ignorada.
export async function mostrarAcao(sendCommand, method, params, temSessao) {
  if (temSessao) return; // iframes de outro site: o desenho fica só na página principal
  try {
    if (method === "Input.dispatchMouseEvent" && params && typeof params.x === "number" && typeof params.y === "number") {
      if (params.type === "mousePressed") {
        await sendCommand("Runtime.evaluate", { expression: DESENHO(Math.round(params.x), Math.round(params.y), "clique"), returnByValue: true }).catch(() => {});
        await new Promise((r) => setTimeout(r, ESPERA_CLIQUE));
      } else if (params.type === "mouseMoved") {
        await sendCommand("Runtime.evaluate", { expression: DESENHO(Math.round(params.x), Math.round(params.y), "mover"), returnByValue: true }).catch(() => {});
      }
    } else if (method === "Input.insertText" || (method === "Input.dispatchKeyEvent" && params?.type === "keyDown")) {
      await sendCommand("Runtime.evaluate", { expression: DESENHO(0, 0, "digitar"), returnByValue: true }).catch(() => {});
    }
  } catch {}
}

// Traz para a frente (dentro da própria janela do Chrome) a aba onde o agente está clicando, digitando
// ou navegando — assim a tela "ao vivo" da Central e a setinha mostram exatamente onde ele trabalha.
// Não rouba o foco de outros programas (não mexe na janela), só troca a aba ativa. Falhas são ignoradas.
let ultimaFrente = { tabId: 0, t: 0 };
export async function trazerParaFrente(tabId, method) {
  try {
    if (typeof tabId !== "number") return;
    const relevante = typeof method === "string" &&
      (method.startsWith("Input.") || method === "Page.navigate" || method === "Page.reload");
    if (!relevante) return;
    const agora = Date.now();
    if (ultimaFrente.tabId === tabId && agora - ultimaFrente.t < 1500) return;
    ultimaFrente = { tabId, t: agora };
    const tab = await chrome.tabs.get(tabId);
    if (tab && !tab.active) await chrome.tabs.update(tabId, { active: true });
  } catch {}
}
