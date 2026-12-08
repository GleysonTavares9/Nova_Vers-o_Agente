// Central de Agentes — NAVEGADOR PRÓPRIO do agente.
// Controla um Chrome (ou Edge) com perfil próprio da Central pelo protocolo de depuração do navegador.
// Sem dependências: usa o WebSocket nativo do Node.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const PORTA = Number(process.env.CDA_CDP_PORT || 18800); // mesma porta que o painel "ao vivo" da Central assiste
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

function acharNavegador() {
  if (process.env.CDA_CHROME && fs.existsSync(process.env.CDA_CHROME)) return process.env.CDA_CHROME;
  if (process.platform !== "win32") return ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((f) => fs.existsSync(f));
  const L = process.env.LOCALAPPDATA || "", P = process.env.ProgramFiles || "C:\\Program Files", P86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const lista = [
    path.join(P, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(P86, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(L, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(P86, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(P, "Microsoft", "Edge", "Application", "msedge.exe"),
  ];
  return lista.find((f) => { try { return fs.existsSync(f); } catch { return false; } });
}

class Pagina {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.seq = 0; this.pend = new Map(); this.ouvintes = new Set(); }
  abrir() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl); this.ws = ws;
      const t = setTimeout(() => reject(new Error("o navegador não respondeu")), 10000);
      ws.onopen = () => { clearTimeout(t); resolve(this); };
      ws.onerror = () => { clearTimeout(t); reject(new Error("não consegui falar com o navegador")); };
      ws.onclose = () => { this.fechada = true; for (const p of this.pend.values()) p.reject(new Error("a aba foi fechada")); this.pend.clear(); };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString()); } catch { return; }
        if (m.id && this.pend.has(m.id)) { const p = this.pend.get(m.id); this.pend.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
        else if (m.method) for (const f of this.ouvintes) { try { f(m); } catch {} }
      };
    });
  }
  enviar(method, params = {}, ms = 30000) {
    if (this.fechada) return Promise.reject(new Error("a aba foi fechada"));
    return new Promise((resolve, reject) => {
      const id = ++this.seq; const t = setTimeout(() => { this.pend.delete(id); reject(new Error("o navegador demorou demais")); }, ms);
      this.pend.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async avaliar(expr, ms = 30000) {
    const r = await this.enviar("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, ms);
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] || r.exceptionDetails.text || "erro na página");
    return r?.result?.value;
  }
  fechar() { try { this.ws?.close(); } catch {} }
}

// Aba do Chrome do DONO, controlada pela extensão da Central (mesmos comandos do navegador, por outro caminho).
class PaginaDono {
  constructor(pedir, tabId) { this.pedir = pedir; this.tabId = tabId; this.ouvintes = new Set(); }
  enviar(method, params = {}, ms = 30000) { return this.pedir({ tipo: "cdp", tabId: this.tabId, method, params }, ms); }
  async avaliar(expr, ms = 30000) {
    const r = await this.enviar("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, ms);
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split("\n")[0] || r.exceptionDetails.text || "erro na página");
    return r?.result?.value;
  }
  fechar() { this.pedir({ tipo: "soltar", tabId: this.tabId }, 10000).catch(() => {}); }
}

// Script que roda dentro da página: numera os elementos clicáveis/editáveis e devolve o texto visível.
const FOTO = `(() => {
  document.querySelectorAll('[data-cda-ref]').forEach(e => e.removeAttribute('data-cda-ref'));
  const vis = e => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false; const s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=textbox],[contenteditable=""],[contenteditable=true],[onclick]';
  const out = []; let n = 0;
  for (const e of document.querySelectorAll(sel)) {
    if (n >= 180) break; if (!vis(e)) continue; n++; e.setAttribute('data-cda-ref', n);
    const tag = e.tagName.toLowerCase(); const tipo = tag === 'input' ? (e.type || 'text') : (e.getAttribute('role') || tag);
    const senha = tag === 'input' && e.type === 'password';
    let rot = (e.getAttribute('aria-label') || e.innerText || (senha ? '' : e.value) || e.placeholder || e.title || e.name || e.alt || '').trim().replace(/\\s+/g, ' ').slice(0, 90);
    if (tag === 'input' && !senha && e.value && rot !== e.value) rot += ' (valor: ' + String(e.value).slice(0, 40) + ')';
    if (tag === 'select') rot += ' (escolhido: ' + (e.options[e.selectedIndex]?.text || '') + ')';
    if (e.type === 'checkbox' || e.type === 'radio') rot += e.checked ? ' [marcado]' : ' [desmarcado]';
    const href = tag === 'a' ? (e.getAttribute('href') || '') : '';
    out.push('[' + n + '] ' + tipo + (rot ? ': ' + rot : '') + (href && !href.startsWith('javascript') ? ' → ' + href.slice(0, 100) : ''));
  }
  const texto = (document.body ? document.body.innerText : '').replace(/[ \\t]+/g, ' ').replace(/\\n\\s*\\n+/g, '\\n').trim();
  return JSON.stringify({ titulo: document.title, url: location.href, elementos: out.join('\\n'), texto, rolagem: Math.round(scrollY) + '/' + Math.max(0, document.documentElement.scrollHeight - innerHeight) });
})()`;

const TECLAS = {
  enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" }, tab: { key: "Tab", code: "Tab", keyCode: 9 }, esc: { key: "Escape", code: "Escape", keyCode: 27 }, escape: { key: "Escape", code: "Escape", keyCode: 27 },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8 }, delete: { key: "Delete", code: "Delete", keyCode: 46 },
  "seta-baixo": { key: "ArrowDown", code: "ArrowDown", keyCode: 40 }, "seta-cima": { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  "seta-esquerda": { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 }, "seta-direita": { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  pagedown: { key: "PageDown", code: "PageDown", keyCode: 34 }, pageup: { key: "PageUp", code: "PageUp", keyCode: 33 },
};

export function criarNavegador({ DATA, MOTOR_DIR, PASTA_TEMP, visivel = () => true, extensao = null, log = () => {} }) {
  // Perfil: reaproveita o perfil que o agente já usava (mantém os logins); senão, um perfil próprio da Central.
  const perfilAntigo = path.join(MOTOR_DIR, "casa", ".central", "navegador"); // perfil com os logins que o agente já usava
  const perfilProprio = path.join(DATA, "dados", "motor-central", "navegador");
  const perfil = fs.existsSync(perfilAntigo) ? perfilAntigo : perfilProprio;
  let pag = null, alvoId = null, abrindo = null;

  async function json(caminho, metodo = "GET") {
    const r = await fetch(`http://127.0.0.1:${PORTA}${caminho}`, { method: metodo, signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error("navegador respondeu " + r.status);
    return r.json();
  }
  async function pedir(caminho) { try { await fetch(`http://127.0.0.1:${PORTA}${caminho}`, { signal: AbortSignal.timeout(4000) }); } catch {} }
  async function ligado() { try { await json("/json/version"); return true; } catch { return false; } }

  async function garantirNavegador() {
    if (await ligado()) return;
    if (abrindo) return abrindo;
    abrindo = (async () => {
      const exe = acharNavegador(); if (!exe) throw new Error("Não achei o Google Chrome nem o Microsoft Edge neste computador.");
      fs.mkdirSync(perfil, { recursive: true });
      const p = spawn(exe, [`--remote-debugging-port=${PORTA}`, "--remote-allow-origins=*", `--user-data-dir=${perfil}`, "--no-first-run", "--no-default-browser-check", "--disable-features=Translate", ...(process.platform === "win32" ? [] : ["--no-sandbox", "--disable-dev-shm-usage"]), "--start-maximized", ...(visivel() ? [] : ["--headless=new", "--window-size=1366,900"]), "about:blank"], { detached: true, stdio: "ignore", windowsHide: false });
      p.unref(); abriuEscondido = !visivel(); abriuEle = true;
      for (let i = 0; i < 40; i++) { await espera(300); if (await ligado()) { log("navegador próprio ligado (" + path.basename(exe) + ")"); return; } }
      throw new Error("O navegador não abriu a tempo.");
    })().finally(() => { abrindo = null; });
    return abrindo;
  }

  async function paginaAtual() {
    await garantirNavegador();
    if (pag && !pag.fechada) return pag;
    const lista = (await json("/json/list")).filter((t) => t.type === "page" && !String(t.url).startsWith("devtools://"));
    let alvo = lista.find((t) => t.id === alvoId) || lista[0];
    if (!alvo) alvo = await json("/json/new?about:blank", "PUT");
    alvoId = alvo.id;
    pag = await new Pagina(alvo.webSocketDebuggerUrl).abrir();
    await pag.enviar("Page.enable").catch(() => {});
    await pag.enviar("Runtime.enable").catch(() => {});
    // navegador escondido se apresenta como um Chrome normal (sites como o Google bloqueiam "robôs")
    try {
      const v = await json("/json/version"); const ua = String(v["User-Agent"] || "");
      if (/Headless/i.test(ua)) await pag.enviar("Emulation.setUserAgentOverride", { userAgent: ua.replace(/HeadlessChrome/g, "Chrome"), acceptLanguage: "pt-BR,pt;q=0.9" });
      await pag.enviar("Page.addScriptToEvaluateOnNewDocument", { source: "Object.defineProperty(navigator,'webdriver',{get:()=>undefined});" });
    } catch {}
    // caixas de "tem certeza?" do site: aceita alertas simples, recusa as que pedem texto
    pag.ouvintes.add((m) => { if (m.method === "Page.javascriptDialogOpening") pag.enviar("Page.handleJavaScriptDialog", { accept: m.params.type !== "prompt" }).catch(() => {}); });
    return pag;
  }

  // Espera o necessário para LER a página: completa, ou já montada há 2,5 s (sites pesados com anúncios nunca "terminam").
  async function esperarCarregar(p, ms = 12000) {
    const t0 = Date.now(), ate = t0 + ms; let montadaEm = 0; await espera(250);
    while (Date.now() < ate) {
      try { const st = await p.avaliar("document.readyState", 4000); if (st === "complete") break; if (st === "interactive") { montadaEm ||= Date.now(); if (Date.now() - montadaEm > 2500) break; } } catch {}
      await espera(300);
    }
    await espera(400);
  }

  async function foto(p, { inicio = 0 } = {}) {
    const j = JSON.parse(await p.avaliar(FOTO));
    const TXT = 7000; const texto = j.texto.slice(inicio, inicio + TXT);
    const resto = j.texto.length - (inicio + TXT);
    return `Página: ${j.titulo}\nEndereço: ${j.url}\nRolagem: ${j.rolagem}\n\n# Elementos (use o número em clicar/digitar)\n${j.elementos || "(nenhum)"}\n\n# Texto da página${inicio ? ` (a partir do caractere ${inicio})` : ""}\n${texto}${resto > 0 ? `\n…(mais ${resto} caracteres; use ler com inicio=${inicio + TXT})` : ""}`;
  }

  async function centroDe(p, ref) {
    const r = await p.avaliar(`(() => { const e = document.querySelector('[data-cda-ref="${Number(ref)}"]'); if (!e) return null; e.scrollIntoView({block:'center', inline:'center'}); const b = e.getBoundingClientRect(); return { x: b.left + b.width/2, y: b.top + b.height/2, senha: e.tagName==='INPUT' && e.type==='password', tag: e.tagName.toLowerCase() }; })()`);
    if (!r) throw new Error(`Não achei o elemento [${ref}]. Leia a página de novo (os números mudam quando a página muda).`);
    return r;
  }
  async function clicarEm(p, x, y) {
    await p.enviar("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await p.enviar("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await p.enviar("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  }
  async function tecla(p, nome) {
    const k = TECLAS[String(nome).toLowerCase()]; if (!k) throw new Error("Tecla desconhecida: " + nome + ". Use: " + Object.keys(TECLAS).join(", "));
    await p.enviar("Input.dispatchKeyEvent", { type: "keyDown", key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode, ...(k.text ? { text: k.text } : {}) });
    await p.enviar("Input.dispatchKeyEvent", { type: "keyUp", key: k.key, code: k.code, windowsVirtualKeyCode: k.keyCode });
  }

  // Uma única ferramenta com várias ações (mais simples para o cérebro escolher).
  let ocioso = null, abriuEscondido = false, abriuEle = false; // abriuEle: a Central abriu esta janela (então pode fechar)
  function marcarUso() {
    clearTimeout(ocioso);
    ocioso = setTimeout(async () => {
      if (!abriuEle) return; // janela que já estava aberta antes: não mexo
      try { const v = await json("/json/version"); const pb = await new Pagina(v.webSocketDebuggerUrl).abrir(); await pb.enviar("Browser.close").catch(() => {}); pb.fechar(); } catch {}
      pag?.fechar(); pag = null; alvoId = null; abriuEscondido = false; abriuEle = false; log("navegador do agente fechado por falta de uso");
    }, (abriuEscondido ? 20 : 10) * 60000); // janela visível parada some em 10 min (os logins ficam guardados no perfil)
    ocioso.unref?.();
  }
  // ---------- o Chrome do dono (pela extensão) ----------
  let donoTab = null;
  async function usarDono(a) {
    if (!extensao?.conectada()) return "O seu Chrome não está ligado à Central: no Chrome, clique no ícone da extensão Central de Agentes e ligue \"Deixar o agente usar este Chrome\". Enquanto isso posso usar o navegador da Central.";
    const pedir = extensao.pedir;
    const acao = String(a.acao || "ler").toLowerCase();
    if (acao === "abas") { const l = await pedir({ tipo: "abas" }); return l.map((t, i) => `${i + 1}. ${t.id === donoTab ? "(em uso) " : ""}${t.titulo || "(sem título)"} — ${t.url}`).join("\n") || "Nenhuma aba."; }
    if (acao === "trocar_aba") { const l = await pedir({ tipo: "abas" }); const t = l[Number(a.aba) - 1]; if (!t) return "Aba não encontrada. Use acao=abas."; donoTab = t.id; await pedir({ tipo: "ativar", tabId: t.id }); const p = new PaginaDono(pedir, donoTab); await esperarCarregar(p, 6000); return foto(p); }
    if (acao === "fechar_aba") { if (!donoTab) return "Nenhuma aba do agente aberta."; await pedir({ tipo: "fechar", tabId: donoTab }); donoTab = null; return "Aba fechada."; }
    if (acao === "abrir" || acao === "nova_aba") {
      let url = String(a.url || "").trim(); if (!url) return "Diga o endereço (url).";
      if (!/^[a-z]+:/i.test(url)) url = /\s/.test(url) || !/\./.test(url) ? "https://www.google.com/search?q=" + encodeURIComponent(url) : "https://" + url;
      if (!donoTab || acao === "nova_aba") donoTab = (await pedir({ tipo: "nova_aba", url })).id;
      else await pedir({ tipo: "cdp", tabId: donoTab, method: "Page.navigate", params: { url } });
      const p = new PaginaDono(pedir, donoTab); await esperarCarregar(p); return foto(p);
    }
    if (!donoTab) return "Ainda não há aba do agente no seu Chrome: use acao=abrir (abre uma aba nova) ou acao=abas e trocar_aba (para usar uma aba que você já tem aberta).";
    const p = new PaginaDono(pedir, donoTab);
    return acoesPagina(p, acao, a);
  }

  async function usar(a = {}) {
    if (String(a.onde || "") === "meu_chrome") return usarDono(a);
    marcarUso();
    const acao = String(a.acao || "ler").toLowerCase();
    if (acao === "abas") {
      await garantirNavegador();
      const lista = (await json("/json/list")).filter((t) => t.type === "page");
      return lista.map((t, i) => `${i + 1}. ${t.id === alvoId ? "(atual) " : ""}${t.title || "(sem título)"} — ${t.url}`).join("\n") || "Nenhuma aba.";
    }
    if (acao === "trocar_aba" || acao === "fechar_aba") {
      await garantirNavegador();
      const lista = (await json("/json/list")).filter((t) => t.type === "page");
      const alvo = a.aba ? lista[Number(a.aba) - 1] : lista.find((t) => t.id === alvoId);
      if (!alvo) return "Aba não encontrada. Use acao=abas para ver a lista.";
      if (acao === "fechar_aba" && lista.length <= 1) return "Essa é a única aba; não precisa fechar.";
      if (acao === "fechar_aba") { await pedir("/json/close/" + alvo.id); if (alvo.id === alvoId) { pag?.fechar(); pag = null; alvoId = null; } return "Aba fechada."; }
      pag?.fechar(); pag = null; alvoId = alvo.id; await pedir("/json/activate/" + alvo.id);
      return foto(await paginaAtual());
    }
    if (acao === "nova_aba") {
      await garantirNavegador();
      const alvo = await json("/json/new?" + encodeURI(String(a.url || "about:blank")), "PUT");
      pag?.fechar(); pag = null; alvoId = alvo.id;
      const p = await paginaAtual(); await esperarCarregar(p); return foto(p);
    }
    const p = await paginaAtual();
    if (acao === "abrir") {
      let url = String(a.url || "").trim(); if (!url) return "Diga o endereço (url).";
      if (!/^[a-z]+:/i.test(url)) url = /\s/.test(url) || !/\./.test(url) ? "https://www.google.com/search?q=" + encodeURIComponent(url) : "https://" + url;
      await p.enviar("Page.navigate", { url }); await esperarCarregar(p);
      // se o Google pedir "não sou robô", pesquisa pelo Bing
      const onde = String(await p.avaliar("location.href").catch(() => ""));
      if (/google\.[^/]+\/sorry\//.test(onde)) { const q = new URL(url).searchParams.get("q"); if (q) { await p.enviar("Page.navigate", { url: "https://www.bing.com/search?setlang=pt-br&q=" + encodeURIComponent(q) }); await esperarCarregar(p); } }
      await pedir("/json/activate/" + alvoId);
      return foto(p);
    }
    return acoesPagina(p, acao, a);
  }

  // Ações sobre uma página (servem para o navegador da Central e para o Chrome do dono).
  async function acoesPagina(p, acao, a) {
    switch (acao) {
      case "abrir": {
        let url = String(a.url || "").trim(); if (!url) return "Diga o endereço (url).";
        if (!/^[a-z]+:/i.test(url)) url = /\s/.test(url) || !/\./.test(url) ? "https://www.google.com/search?q=" + encodeURIComponent(url) : "https://" + url;
        await p.enviar("Page.navigate", { url }); await esperarCarregar(p);
        // se o Google pedir "não sou robô", pesquisa pelo Bing
        const onde = String(await p.avaliar("location.href").catch(() => ""));
        if (/google\.[^/]+\/sorry\//.test(onde)) { const q = new URL(url).searchParams.get("q"); if (q) { await p.enviar("Page.navigate", { url: "https://www.bing.com/search?setlang=pt-br&q=" + encodeURIComponent(q) }); await esperarCarregar(p); } }
        await pedir("/json/activate/" + alvoId);
        return foto(p);
      }
      case "ler": return foto(p, { inicio: Math.max(0, Number(a.inicio) || 0) });
      case "clicar": {
        const c = await centroDe(p, a.ref); await espera(150); await clicarEm(p, c.x, c.y); await esperarCarregar(p, 8000);
        return "Cliquei em [" + a.ref + "].\n\n" + await foto(p);
      }
      case "digitar": {
        const c = await centroDe(p, a.ref);
        if (c.senha) return "Esse campo é de SENHA. Eu não digito senhas: peça para o dono digitar ele mesmo e avise quando terminar.";
        await clicarEm(p, c.x, c.y);
        await p.avaliar(`(() => { const e = document.querySelector('[data-cda-ref="${Number(a.ref)}"]'); if (!e) return; e.focus(); if ('value' in e && ${a.limpar === false ? "false" : "true"}) { e.select?.(); } else if (e.isContentEditable && ${a.limpar === false ? "false" : "true"}) { document.execCommand('selectAll'); } })()`);
        await p.enviar("Input.insertText", { text: String(a.texto ?? "") });
        if (a.enter) { await tecla(p, "enter"); await esperarCarregar(p, 8000); }
        return "Digitei em [" + a.ref + "]" + (a.enter ? " e apertei Enter" : "") + ".\n\n" + await foto(p);
      }
      case "escolher": {
        const ok = await p.avaliar(`(() => { const e = document.querySelector('[data-cda-ref="${Number(a.ref)}"]'); if (!e || e.tagName !== 'SELECT') return 'não é uma lista de escolha'; const t = ${JSON.stringify(String(a.texto || "").toLowerCase())}; const o = [...e.options].find(o => o.text.toLowerCase().includes(t) || o.value.toLowerCase() === t); if (!o) return 'opção não encontrada; opções: ' + [...e.options].map(o => o.text).join(' | '); e.value = o.value; e.dispatchEvent(new Event('input', {bubbles:true})); e.dispatchEvent(new Event('change', {bubbles:true})); return 'ok: ' + o.text; })()`);
        return "Escolha: " + ok + "\n\n" + await foto(p);
      }
      case "tecla": { await tecla(p, a.tecla || "enter"); await esperarCarregar(p, 6000); return "Tecla enviada.\n\n" + await foto(p); }
      case "rolar": {
        const d = String(a.direcao || "baixo").toLowerCase();
        await p.avaliar(d === "topo" ? "scrollTo(0,0)" : d === "fim" ? "scrollTo(0, document.documentElement.scrollHeight)" : `scrollBy(0, ${d === "cima" ? -1 : 1} * innerHeight * 0.85)`);
        await espera(400); return foto(p);
      }
      case "voltar": { await p.avaliar("history.back()"); await esperarCarregar(p); return foto(p); }
      case "esperar": { await espera(Math.min(30, Math.max(1, Number(a.segundos) || 3)) * 1000); return foto(p); }
      case "executar_js": {
        const v = await p.avaliar(String(a.codigo || "undefined"), 60000);
        return typeof v === "string" ? v.slice(0, 12000) : JSON.stringify(v ?? null, null, 1).slice(0, 12000);
      }
      case "print": {
        const r = await p.enviar("Page.captureScreenshot", { format: "png" }, 30000);
        const dir = PASTA_TEMP; fs.mkdirSync(dir, { recursive: true });
        const f = path.join(dir, `navegador-${Date.now()}.png`); fs.writeFileSync(f, Buffer.from(r.data, "base64"));
        return "Imagem da tela salva em: " + f;
      }
      case "pdf": {
        const r = await p.enviar("Page.printToPDF", { printBackground: true }, 60000);
        const dir = PASTA_TEMP; fs.mkdirSync(dir, { recursive: true });
        const f = path.join(dir, `pagina-${Date.now()}.pdf`); fs.writeFileSync(f, Buffer.from(r.data, "base64"));
        return "PDF da página salvo em: " + f;
      }
    }
    return "Ação desconhecida. Use: abrir, ler, clicar, digitar, escolher, tecla, rolar, voltar, esperar, abas, nova_aba, trocar_aba, fechar_aba, executar_js, print, pdf.";
  }

  const ferramenta = {
    nome: "navegador",
    descricao: "Controla o navegador da Central (Chrome com os logins do dono) de verdade: abrir sites, ler a página, clicar, digitar, preencher formulários, baixar, tirar print ou PDF. Depois de 'abrir' ou 'ler' você recebe os elementos numerados [n]; use o número em 'clicar', 'digitar' e 'escolher'. Os números mudam quando a página muda: leia de novo se der erro. Com onde=meu_chrome você usa o Chrome pessoal do dono (as contas dele), pela extensão da Central; o dono autoriza antes. Não precisa fechar abas ao terminar. Nunca digite senhas, números de cartão ou códigos de verificação: peça para o dono. Antes de enviar formulários, comprar, pagar ou publicar algo, peça a confirmação do dono.",
    esquema: {
      type: "object",
      properties: {
        onde: { type: "string", enum: ["central", "meu_chrome"], description: "central (padrão) = navegador próprio da Central; meu_chrome = o Chrome pessoal do dono, com as contas dele (use só quando o pedido precisar disso, ex.: 'no meu Chrome', 'na minha conta', sistemas em que ele já está logado)" },
        acao: { type: "string", enum: ["abrir", "ler", "clicar", "digitar", "escolher", "tecla", "rolar", "voltar", "esperar", "abas", "nova_aba", "trocar_aba", "fechar_aba", "executar_js", "print", "pdf"] },
        url: { type: "string", description: "endereço ou termo de busca (abrir/nova_aba)" },
        ref: { type: "number", description: "número do elemento [n]" },
        texto: { type: "string", description: "o que digitar, ou a opção a escolher" },
        enter: { type: "boolean", description: "apertar Enter depois de digitar" },
        limpar: { type: "boolean", description: "apagar o que já tinha no campo (padrão: sim)" },
        tecla: { type: "string", description: "enter, tab, esc, backspace, delete, seta-baixo, seta-cima, seta-esquerda, seta-direita, pagedown, pageup" },
        direcao: { type: "string", enum: ["baixo", "cima", "topo", "fim"] },
        aba: { type: "number", description: "número da aba (da lista de abas)" },
        inicio: { type: "number", description: "ler o texto a partir deste caractere (páginas longas)" },
        segundos: { type: "number" },
        codigo: { type: "string", description: "JavaScript para rodar na página (executar_js); o valor da última expressão volta" },
      },
      required: ["acao"],
    },
  };

  return { ferramenta, usar, fechar: () => { pag?.fechar(); pag = null; } };
}
