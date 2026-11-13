// Navegador ao vivo: liga no Chrome que o agente (OpenClaw) controla, pelo protocolo de depuração (CDP),
// transmite a tela para o painel "Computador do agente" e deixa o usuário assumir o controle (clicar, rolar, digitar).
// Aplica bordas visuais pulsantes e indicador oficial em tempo real quando o agente está em controle.
// Só fala com 127.0.0.1; nada sai do computador.

const BORDER_INJECTION_SCRIPT = `
(function() {
  if (window.__cdaBorderReady) {
    if (window.__cdaUpdateMode) window.__cdaUpdateMode(window.__cdaMode || 'agent');
    return;
  }
  window.__cdaBorderReady = true;
  window.__cdaMode = window.__cdaMode || 'agent';

  // Injeta animacoes de pulso real para indicar que a Central esta no controle da tela
  if (!document.getElementById('__cda_styles__')) {
    const st = document.createElement('style');
    st.id = '__cda_styles__';
    st.textContent = '@keyframes cdaAgentPulse{0%{box-shadow:inset 0 0 20px rgba(16,185,129,0.45),0 0 14px rgba(16,185,129,0.35);border-color:#10b981;}50%{box-shadow:inset 0 0 45px rgba(16,185,129,0.85),0 0 28px rgba(16,185,129,0.7);border-color:#34d399;}100%{box-shadow:inset 0 0 20px rgba(16,185,129,0.45),0 0 14px rgba(16,185,129,0.35);border-color:#10b981;}}@keyframes cdaUserPulse{0%,100%{box-shadow:inset 0 0 18px rgba(59,130,246,0.4),0 0 12px rgba(59,130,246,0.35);border-color:#3b82f6;}50%{box-shadow:inset 0 0 35px rgba(59,130,246,0.75),0 0 20px rgba(59,130,246,0.65);border-color:#60a5fa;}}@keyframes cdaLedBlink{0%,100%{opacity:1;transform:scale(1);filter:drop-shadow(0 0 6px currentColor);}50%{opacity:0.25;transform:scale(0.85);filter:drop-shadow(0 0 1px currentColor);}}@keyframes cdaRipple{0%{width:4px;height:4px;opacity:1;transform:translate(-50%,-50%) scale(0.2);}100%{width:50px;height:50px;opacity:0;transform:translate(-50%,-50%) scale(1.6);}}';
    (document.head || document.documentElement).appendChild(st);
  }

  function autoDismissPopups() {
    // Auto-dispensa banners de privacidade/cookies que bloqueiam a visao da pagina
    try {
      const sel = '#onetrust-accept-btn-handler, #onetrust-reject-all-handler, button[id*="accept"], button[id*="agree"], button[id*="cookie"], button[class*="cookie"], button[class*="accept"], button[aria-label*="Accept"], button[aria-label*="Aceitar"], button[aria-label*="Concordo"], button[aria-label*="Agree"], button[aria-label*="Close"], .osano-cm-accept-all, .cookie-banner button, #didomi-notice-agree-button';
      const btns = document.querySelectorAll(sel);
      for (const b of btns) {
        if (b.offsetParent !== null) {
          const txt = (b.textContent || b.innerText || '').toLowerCase().trim();
          if (txt.includes('accept all') || txt.includes('aceitar') || txt.includes('concordo') || txt.includes('i agree') || txt.includes('reject all') || txt.includes('accept')) {
            b.click();
            break;
          }
        }
      }
    } catch {}
  }

  function applyBorder() {
    let el = document.getElementById('__cda_live_border__');
    if (!el && (document.body || document.documentElement)) {
      el = document.createElement('div');
      el.id = '__cda_live_border__';
      (document.body || document.documentElement).appendChild(el);
    }
    if (!el) return;
    const isUser = window.__cdaMode === 'user';
    const borderAnim = isUser ? 'cdaUserPulse 2s infinite ease-in-out' : 'cdaAgentPulse 1.3s infinite ease-in-out';
    const dotColor = isUser ? '#3b82f6' : '#10b981';
    const label = isUser ? '👤 VOCÊ NO CONTROLE (INTERVENÇÃO MANUAL)' : '⚡ CENTRAL DE AGENTES · MODO AUTÔNOMO ATIVO';
    const sub = isUser ? 'Assumiu o mouse e teclado' : 'Executando em tempo real no seu computador';
    
    el.innerHTML = \`
      <div id="__cda_box__" style="position:fixed;inset:0;pointer-events:none;z-index:2147483646;border:4.5px solid \${dotColor};box-sizing:border-box;animation:\${borderAnim};"></div>
      <div id="__cda_pill__" style="position:fixed;top:10px;left:50%;transform:translateX(-50%);background:rgba(15,17,23,0.94);backdrop-filter:blur(8px);color:#ffffff;border:1.5px solid \${dotColor};padding:6px 18px;border-radius:24px;font-family:system-ui,-apple-system,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,0.6);display:flex;align-items:center;gap:10px;pointer-events:none;z-index:2147483647;">
        <span style="width:9px;height:9px;border-radius:50%;background:\${dotColor};color:\${dotColor};display:inline-block;animation:cdaLedBlink 1.2s infinite ease-in-out;"></span>
        <div style="display:flex;flex-direction:column;line-height:1.2;">
          <span style="font-size:11px;font-weight:700;letter-spacing:0.6px;color:#fff;">\${label}</span>
          <span style="font-size:9.5px;color:rgba(255,255,255,0.7);font-weight:400;">\${sub}</span>
        </div>
      </div>
      <div id="__cda_click_indicator__" style="position:fixed;pointer-events:none;z-index:2147483647;display:none;border-radius:50%;border:2px solid #10b981;background:rgba(16,185,129,0.3);"></div>
    \`;
    autoDismissPopups();
  }

  window.__cdaShowClick = function(x, y) {
    const c = document.getElementById('__cda_click_indicator__');
    if (!c) return;
    c.style.left = x + 'px';
    c.style.top = y + 'px';
    c.style.display = 'block';
    c.style.animation = 'none';
    void c.offsetWidth;
    c.style.animation = 'cdaRipple 0.5s ease-out forwards';
  };

  window.__cdaUpdateMode = function(m) {
    window.__cdaMode = m;
    applyBorder();
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyBorder);
  } else {
    applyBorder();
  }
  setInterval(applyBorder, 1800);
})();
`;

export function createBrowserLive({ port = 18800, onFrame, onState, log = () => {} }) {
  const B = { viewers: 0, timer: null, ws: null, target: null, id: 0, pending: new Map(), meta: null, url: "", title: "", lastSent: 0, lastFrame: null, state: "off", mode: "agent", netLog: [] };
  const FPS = 4;
  let lastClick = { x: -1, y: -1, time: 0 };
  let repeatClickCount = 0;

  const setState = (state, extra = {}) => { B.state = state; onState?.({ state, url: B.url, title: B.title, ...extra }); };

  async function listTargets() {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 1500);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: ctl.signal });
      if (!r.ok) return null;
      const list = await r.json();
      return list.filter(x => x.type === "page" && x.webSocketDebuggerUrl && !/^(devtools|chrome-extension|chrome):\/\//.test(x.url || ""));
    } catch { return null; } finally { clearTimeout(t); }
  }

  function send(method, params = {}) {
    if (!B.ws || B.ws.readyState !== 1) return Promise.reject(new Error("navegador desconectado"));
    const id = ++B.id;
    B.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => { B.pending.set(id, { res, rej }); setTimeout(() => { if (B.pending.delete(id)) rej(new Error("tempo esgotado")); }, 8000); });
  }

  function disconnect() {
    try { B.ws?.close(); } catch {}
    B.ws = null; B.target = null; B.pending.clear();
  }

  async function connect(target) {
    disconnect();
    B.target = target.id; B.url = target.url || ""; B.title = target.title || "";
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    B.ws = ws;
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (m.id && B.pending.has(m.id)) { const p = B.pending.get(m.id); B.pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); return; }
      if (m.method === "Page.screencastFrame") {
        const { data, metadata, sessionId } = m.params;
        send("Page.screencastFrameAck", { sessionId }).catch(() => {});
        B.meta = metadata;
        const now = Date.now();
        B.lastFrame = { data, w: metadata.deviceWidth, h: metadata.deviceHeight, url: B.url, title: B.title };
        // Limita a ~4 quadros/s, mas sempre entrega o último (senão uma página que parou de mudar fica com a imagem velha).
        clearTimeout(B.trail);
        if (now - B.lastSent >= 1000 / FPS) { B.lastSent = now; onFrame?.(B.lastFrame); }
        else B.trail = setTimeout(() => { B.lastSent = Date.now(); onFrame?.(B.lastFrame); }, 1000 / FPS);
        return;
      }
      if (m.method === "Network.responseReceived") {
        const resp = m.params?.response;
        if (resp && (/json|graphql|xml/i.test(resp.mimeType || "") || m.params?.type === "XHR" || m.params?.type === "Fetch")) {
          B.netLog.push({
            id: m.params.requestId,
            url: String(resp.url || "").slice(0, 500),
            status: resp.status,
            mimeType: resp.mimeType || "",
            type: m.params.type || "",
            time: Date.now()
          });
          if (B.netLog.length > 30) B.netLog.splice(0, B.netLog.length - 30);
        }
        return;
      }
      if (m.method === "Page.frameNavigated" && !m.params.frame.parentId) {
        B.url = m.params.frame.url;
        B.netLog = [];
        setState("live");
        send("Runtime.evaluate", { expression: BORDER_INJECTION_SCRIPT }).catch(() => {});
      }
      if (m.method === "Page.domContentEventFired") {
        send("Runtime.evaluate", { expression: "document.title", returnByValue: true }).then(r => { B.title = r?.result?.value || B.title; setState("live"); }).catch(() => {});
        send("Runtime.evaluate", { expression: BORDER_INJECTION_SCRIPT }).catch(() => {});
      }
    };
    ws.onclose = () => { if (B.ws === ws) { B.ws = null; B.target = null; setState("waiting"); } };
    ws.onerror = () => {};
    await new Promise((res, rej) => { ws.onopen = res; setTimeout(() => rej(new Error("não abriu")), 4000); });
    await send("Page.enable");
    await send("Network.enable").catch(() => {});
    await send("Page.addScriptToEvaluateOnNewDocument", { source: BORDER_INJECTION_SCRIPT }).catch(() => {});
    await send("Runtime.evaluate", { expression: BORDER_INJECTION_SCRIPT }).catch(() => {});
    await send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1280, maxHeight: 900, everyNthFrame: 1 });
    setState("live");
    log("Navegador ao vivo: " + B.url);
  }

  // Segue a aba mais recente do agente; reconecta quando ele troca de aba ou o navegador reinicia.
  async function tick() {
    const pages = await listTargets();
    if (!pages || !pages.length) { if (B.ws) disconnect(); if (B.state !== "waiting") setState("waiting"); return; }
    
    // Fecha abas excedentes para nao acumular guias no navegador
    if (pages.length > 2) {
      for (let i = 2; i < pages.length; i++) {
        const extra = pages[i];
        if (extra && extra.id && extra.id !== B.target) {
          fetch(`http://127.0.0.1:${port}/json/close/${extra.id}`).catch(() => {});
        }
      }
    }

    const top = pages[0];
    if (B.target !== top.id || !B.ws) { try { await connect(top); } catch (e) { disconnect(); } }
  }

  function addViewer() {
    B.viewers++;
    if (!B.timer) { tick(); B.timer = setInterval(tick, 2000); }
    if (B.lastFrame) setTimeout(() => onFrame?.(B.lastFrame), 50);
    return () => { B.viewers = Math.max(0, B.viewers - 1); if (!B.viewers) { clearInterval(B.timer); B.timer = null; disconnect(); setState("off"); } };
  }

  function setBorderMode(mode = "agent") {
    B.mode = mode;
    send("Runtime.evaluate", { expression: `(function(){ if (window.__cdaUpdateMode) window.__cdaUpdateMode(${JSON.stringify(mode)}); else window.__cdaMode = ${JSON.stringify(mode)}; })()` }).catch(() => {});
  }

  // Assumir o controle: coordenadas chegam de 0 a 1 (relativas à imagem) e viram pixels da página.
  async function input(ev) {
    if (!B.ws || !B.meta) throw new Error("O navegador do agente não está aberto agora.");
    if (ev.userControl !== undefined) {
      setBorderMode(ev.userControl ? "user" : "agent");
    }
    const W = B.meta.deviceWidth, H = B.meta.deviceHeight;
    const x = Math.max(0, Math.min(1, Number(ev.x) || 0)) * W, y = Math.max(0, Math.min(1, Number(ev.y) || 0)) * H;
    switch (ev.type) {
      case "click":
        // Proteção Anti-Loop: detecta se o agente está clicando repetidamente no mesmo ponto
        if (Math.abs(x - lastClick.x) < 4 && Math.abs(y - lastClick.y) < 4 && (Date.now() - lastClick.time) < 8000) {
          repeatClickCount++;
          if (repeatClickCount >= 3) {
            log(`⚠️ Alerta Anti-loop: Detectados 3 cliques seguidos no mesmo ponto (${Math.round(x)}, ${Math.round(y)}). Pausando para reavaliar.`);
            repeatClickCount = 0;
            await new Promise(r => setTimeout(r, 2000));
          }
        } else {
          repeatClickCount = 0;
        }
        lastClick = { x, y, time: Date.now() };

        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        send("Runtime.evaluate", { expression: `if (window.__cdaShowClick) window.__cdaShowClick(${Math.round(x)}, ${Math.round(y)});` }).catch(() => {});
        await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
        break;
      case "scroll":
        await send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: Math.max(-2000, Math.min(2000, Number(ev.dy) || 0)) });
        break;
      case "text":
        await send("Input.insertText", { text: String(ev.text || "").slice(0, 2000) });
        break;
      case "key": {
        const keys = { Enter: [13, "\r"], Backspace: [8, ""], Tab: [9, "\t"], Escape: [27, ""], ArrowDown: [40, ""], ArrowUp: [38, ""], ArrowLeft: [37, ""], ArrowRight: [39, ""], Delete: [46, ""] };
        const k = keys[ev.key]; if (!k) throw new Error("tecla não suportada");
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: ev.key, windowsVirtualKeyCode: k[0], text: k[1] || undefined });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: ev.key, windowsVirtualKeyCode: k[0] });
        break;
      }
      case "back": await send("Runtime.evaluate", { expression: "history.back()" }); break;
      case "nav": {
        let u = String(ev.url || "").trim(); if (!u) break;
        if (!/^https?:\/\//i.test(u)) u = (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(u) ? "http://" : "https://") + u;
        if (!/^https?:\/\//i.test(u)) throw new Error("endereço inválido");
        await send("Page.navigate", { url: u }); break;
      }
      default: throw new Error("ação desconhecida");
    }
    return { ok: true };
  }

  async function extractDom() {
    if (!B.ws || B.ws.readyState !== 1) {
      const pages = await listTargets();
      if (!pages || !pages.length) throw new Error("Nenhuma aba aberta no navegador do agente.");
      await connect(pages[0]);
    }
    const expr = `(function(){
      const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
      const tabelas = [];
      document.querySelectorAll('table, [role="table"], [role="grid"]').forEach((tb, idx) => {
        if (idx >= 10) return;
        const rows = [];
        const trSel = tb.tagName === 'TABLE' ? 'tr' : '[role="row"]';
        tb.querySelectorAll(trSel).forEach((tr) => {
          if (rows.length >= 200) return;
          const cells = [];
          const cellSel = tb.tagName === 'TABLE' ? 'th,td' : '[role="columnheader"],[role="gridcell"],[role="cell"]';
          tr.querySelectorAll(cellSel).forEach(c => cells.push(clean(c.innerText || c.textContent)));
          if (cells.some(Boolean)) rows.push(cells);
        });
        if (rows.length) tabelas.push({ index: idx, rows });
      });
      const interativos = [];
      const els = document.querySelectorAll('a,button,input,select,textarea,[role="button"],[role="tab"],[role="menuitem"]');
      for (const el of els) {
        if (interativos.length >= 150) break;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0 || r.bottom < 0 || r.top > window.innerHeight + 200) continue;
        const texto = clean(el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.title);
        if (!texto && !['INPUT','SELECT','TEXTAREA'].includes(el.tagName)) continue;
        interativos.push({
          id: interativos.length + 1,
          tag: el.tagName.toLowerCase(),
          tipo: el.getAttribute('type') || el.getAttribute('role') || '',
          texto: texto.slice(0, 120),
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2),
          w: Math.round(r.width),
          h: Math.round(r.height)
        });
      }
      const bodyTxt = clean(document.body ? document.body.innerText : '').slice(0, 8000);
      const desafioDetectado = !!(
        document.querySelector('iframe[src*="challenges.cloudflare.com"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], #cf-challenge-running, .g-recaptcha, .h-captcha') ||
        /verify you are human|just a moment|cloudflare/i.test(document.title || '')
      );
      return {
        titulo: document.title || '',
        url: location.href,
        tabelas,
        elementosInterativos: interativos,
        desafioDetectado,
        textoPrincipal: bodyTxt
      };
    })()`;
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
    return r?.result?.value || { titulo: B.title, url: B.url, tabelas: [], elementosInterativos: [], desafioDetectado: false, textoPrincipal: "" };
  }

  function getNetworkLog() {
    return B.netLog.slice();
  }

  return { addViewer, input, setBorderMode, extractDom, getNetworkLog, status: () => ({ state: B.state, url: B.url, title: B.title, viewers: B.viewers, mode: B.mode, netCount: B.netLog.length }), shutdown: () => { clearInterval(B.timer); disconnect(); } };
}
