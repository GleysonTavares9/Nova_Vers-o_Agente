// Mascote da Central na área de trabalho do Windows.
// - Gera os quadros (PNG) dos mascotes em <dados>/mascote/ a partir de mascote-sprites.mjs.
// - Abre a janela flutuante (mascote.ps1) e diz a ela o que o agente está fazendo.
// - Recebe do mascote: tarefa rápida, voz, abrir a Central, pausar o agente, configurações.
import fs from "node:fs";
import path from "node:path";
import { exec } from "node:child_process";
import { gerarPngs, MASCOTES, ANIM } from "./mascote-sprites.mjs";

const VERSAO_QUADROS = "4"; // 4: passeio (andando, olhaCima, olhaLado, acenando)
const ESCALA = 3;
const TAMANHOS = { P: 110, M: 150, G: 190 };

export function criarMascote({ DIR, DATA, porta, nomeApp, ocReq, temJanela, avisarApp, abrirApp, textoMsg }) {
  const PASTA = path.join(DATA, "mascote");
  const CFG_F = path.join(DATA, "dados", "mascote.json");
  const LOG_F = path.join(PASTA, "mascote.log");
  const log = (m) => { try { fs.mkdirSync(PASTA, { recursive: true }); fs.appendFileSync(LOG_F, new Date().toISOString() + " [central] " + m + "\n"); } catch {} };
  const ler = () => { try { return JSON.parse(fs.readFileSync(CFG_F, "utf8")); } catch { return {}; } };
  const cfg = { on: true, id: "verdinho", tamanho: "M", fala: false, passear: true, ...ler() };
  if (!MASCOTES.some((m) => m.id === cfg.id)) cfg.id = "verdinho";
  if (!TAMANHOS[cfg.tamanho]) cfg.tamanho = "M";
  const salvar = () => { try { fs.mkdirSync(path.dirname(CFG_F), { recursive: true }); fs.writeFileSync(CFG_F, JSON.stringify(cfg, null, 1)); } catch (e) { log("não salvei a configuração: " + e.message); } };

  // ---------- mascote falante ----------
  // Lê em voz alta a resposta do balão, com uma voz que combina com cada mascote (voz neural da Microsoft, a mesma das
  // respostas em áudio). Não usa IA nem tokens: é só transformar o texto do balão em som, aqui no computador.
  const VOZ_MASC = {
    verdinho: { voz: "pt-BR-AntonioNeural", pitch: "+18Hz", rate: "+8%" },        // robozinho: agudo e animado
    coruja: { voz: "pt-BR-ThalitaMultilingualNeural", pitch: "+0Hz", rate: "-4%" }, // analista: calma
    planilhinha: { voz: "pt-BR-FranciscaNeural", pitch: "+22Hz", rate: "+10%" },  // alegre
    engrenagem: { voz: "pt-BR-AntonioNeural", pitch: "-4Hz", rate: "+6%" },        // prático
    caminhao: { voz: "pt-BR-AntonioNeural", pitch: "-14Hz", rate: "-2%" },         // grave, tranquilo
    raposa: { voz: "pt-BR-FranciscaNeural", pitch: "+10Hz", rate: "+14%" }         // esperta e rápida
  };
  const FALA = { seq: -1, f: "", p: null, pronto: false };
  const textoFala = (t) => String(t || "").replace(/https?:\/\/\S+/g, "o link").replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}•▲▼✓✔…]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 2500);
  function falar(texto) {
    const t = textoFala(texto); if (!cfg.fala || !t || process.platform !== "win32") return;
    const seq = M.seq, dirF = path.join(PASTA, "fala"), f = path.join(dirF, seq + ".mp3"), v = VOZ_MASC[cfg.id] || VOZ_MASC.verdinho;
    FALA.seq = seq; FALA.f = f; FALA.pronto = false;
    FALA.p = (async () => {
      fs.mkdirSync(dirF, { recursive: true });
      for (const x of fs.readdirSync(dirF)) if (x !== seq + ".mp3") { try { fs.rmSync(path.join(dirF, x), { force: true }); } catch {} }
      const { carregarComponente } = await import("./componentes.mjs");
      const { EdgeTTS } = await carregarComponente(DATA, "node-edge-tts");
      await new EdgeTTS({ voice: v.voz, lang: "pt-BR", outputFormat: "audio-24khz-48kbitrate-mono-mp3", pitch: v.pitch, rate: v.rate, timeout: 90000 }).ttsPromise(t, f);
      if (FALA.seq === seq) FALA.pronto = true;
    })().catch((e) => { log("fala: " + (e?.message || e)); try { fs.rmSync(f, { force: true }); } catch {} });
  }

  // ---------- o que o agente está fazendo ----------
  const M = { estado: "parado", ate: 0, balao: "", seq: 0, uso: Date.now(), sinal: 0, evt: 0, seg: 0, fila: [], hb: new Set() };
  function por(estado, balao = "", ms = 0) {
    if (M.estado !== estado || M.balao !== balao) M.seq++;
    M.estado = estado; M.balao = balao; M.ate = ms ? Date.now() + ms : 0; M.seg = ms ? Math.round(ms / 1000) : 0; M.uso = Date.now(); M.sinal = Date.now();
  }
  function atual() {
    const agora = Date.now();
    if (M.ate && agora > M.ate) { M.estado = "parado"; M.balao = ""; M.ate = 0; M.seq++; }
    // Ocupado sem nenhum sinal do motor há 3 min: considera que acabou.
    if (["pensando", "trabalhando"].includes(M.estado) && agora - M.sinal > 180000) { M.estado = "parado"; M.balao = ""; M.seq++; }
    return M;
  }
  const FERRAMENTA = [
    [/computer|screen|mouse|click|desktop/i, "Usando o computador…"],
    [/browser|navegador|web_fetch|web_search|fetch/i, "Navegando na internet…"],
    [/powerbi|pbit|pbix/i, "Montando o Power BI…"],
    [/exec|process|shell|bash|powershell/i, "Rodando um comando…"],
    [/write|edit|apply_patch|save/i, "Criando um arquivo…"],
    [/read|list|glob|grep/i, "Lendo os arquivos…"],
    [/whatsapp|telegram|message|send/i, "Mandando mensagem…"],
  ];
  // Resposta no balão: o texto sem a formatação do chat. O balão rola quando é longo e o mascote lê a resposta inteira.
  const limpo = (t) => String(t || "").replace(/```[\s\S]*?```/g, " ").replace(/^#{1,6}\s+/gm, "").replace(/[*_#`>|]/g, "").replace(/^\s*[-•]\s+/gm, "• ").replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim();
  const resumo = (t) => { t = limpo(t); return t.length <= 1500 ? t : t.slice(0, 1497) + "…"; };
  const tempoBalao = (t) => Math.min(180000, Math.max(30000, String(t || "").length * 75));
  const ERRO_RE = /^\s*(⚠️|❌)|n[ãa]o consegui terminar|tive um problema para responder|tente de novo em (instantes|alguns minutos)|muitos pedidos agora/i;

  // Chamado para cada evento do motor (já sem as checagens automáticas do motor).
  function evento(ev, p) {
    if (!p) return;
    // Pedido de autorização aberto: o agente está parado esperando o dono, não "trabalhando".
    if (/^(plugin|exec)\.approval\.requested$/.test(ev)) { M.evt = Date.now(); por("pensando", "Esperando sua autorização 👍 (no WhatsApp ou na Central)"); return; }
    if (/^(plugin|exec)\.approval\.resolved$/.test(ev)) { M.evt = Date.now(); const d = String(p.decision || ""); por("trabalhando", /deny/.test(d) ? "Cancelado." : "Autorizado. Continuando…"); return; }
    if (p.isHeartbeat === true) { if (p.runId) M.hb.add(p.runId); return; }
    if (p.runId && M.hb.has(p.runId)) { if (ev === "chat" && ["final", "aborted", "error"].includes(p.state)) M.hb.delete(p.runId); return; }
    M.evt = Date.now();
    if (ev === "chat") {
      // A resposta do agente fica 30 s no balão (clicar nele abre a Central com a resposta inteira).
      if (p.state === "final") { let t = ""; try { t = textoMsg ? textoMsg(p.message) : ""; } catch {}
        if (t && ERRO_RE.test(t)) { por("erro", resumo(t.replace(/^\s*(⚠️|❌)\s*/, "")), 15000); falar(M.balao); }
        else { por("feito", t ? resumo(t) : "Pronto!", t ? tempoBalao(t) : 7000); falar(t ? limpo(t) : M.balao); } }
      else if (p.state === "error") por("erro", "Algo deu errado. Veja na Central.", 8000);
      else if (p.state === "aborted") por("parado", "Parei.", 3000);
      else if (M.estado !== "trabalhando") por("pensando", "Pensando…");
      else M.sinal = Date.now();
      return;
    }
    let s = ""; try { s = JSON.stringify(p).slice(0, 4000); } catch {}
    if (/tool/i.test(ev) || /"(stream|kind|type)":"tool|"toolCall|"tool_call/i.test(s)) {
      const nome = (s.match(/"(?:name|tool|toolName)":"([^"]{1,60})"/) || [])[1] || "";
      const fr = (FERRAMENTA.find(([re]) => re.test(nome)) || [null, "Trabalhando…"])[1];
      if (M.estado !== "trabalhando" || M.balao !== fr) por("trabalhando", fr); else M.sinal = Date.now();
    } else if (p.runId && ["parado", "feito"].includes(atual().estado) && !M.ate) por("pensando", "Pensando…");
  }
  // O aviso verde de "usando o computador" ligou ou desligou (confirmação pelo motor).
  // Não apaga a resposta que está no balão, e não acende por uma tarefa "presa" no motor (sem nenhum evento há 3 min).
  function ocupado(sim) {
    if (!sim) return;
    const s = atual(), agora = Date.now();
    if (s.estado === "trabalhando" || (s.ate && agora < s.ate) || agora - M.evt > 180000) return;
    por("trabalhando", "Trabalhando…");
  }

  // ---------- quadros e janela ----------
  let gerando = null;
  function quadros() {
    if (gerando) return gerando;
    const info = path.join(PASTA, "mascotes.json"), marca = path.join(PASTA, "versao.txt");
    let ok = false; try { ok = fs.readFileSync(marca, "utf8").trim() === VERSAO_QUADROS && fs.existsSync(info); } catch {}
    if (ok) return (gerando = Promise.resolve(true));
    gerando = gerarPngs(PASTA, ESCALA).then(() => { fs.writeFileSync(marca, VERSAO_QUADROS); log("quadros gerados"); return true; })
      .catch((e) => { log("falha ao gerar quadros: " + e.message); gerando = null; return false; });
    return gerando;
  }
  let filho = null;
  async function iniciar() {
    if (process.platform !== "win32" || !cfg.on || filho) return;
    if (!(await quadros())) return;
    const ps = path.join(DIR, "mascote.ps1");
    if (!fs.existsSync(ps)) { log("mascote.ps1 não encontrado"); return; }
    try {
      // Igual ao aviso verde da tela: via exec (cmd), que o Windows deixa abrir janelas; a saída vai para o log.
      const nome = String(nomeApp() || "Central de Agentes").replace(/["`$%^&|<>]/g, "");
      const cmd = `powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -File "${ps}" -Porta ${Number(porta)} -Pasta "${PASTA}" -Pai ${process.pid} -Nome "${nome}"`;
      const t0 = Date.now();
      filho = exec(cmd, { windowsHide: true, timeout: 0, maxBuffer: 4 * 1048576 }, (err, out, er) => {
        const txt = (String(out || "") + String(er || "")).trim();
        log(`janela do mascote fechou depois de ${Math.round((Date.now() - t0) / 1000)}s` + (err && err.code ? ` (código ${err.code})` : "") + (txt ? "\n" + txt.slice(-3000) : ""));
        filho = null;
      });
      log("janela do mascote aberta");
      // Saudação com voz quando o mascote aparece (a janela mostra o mesmo texto; aqui ela também fala).
      if (cfg.fala) setTimeout(() => { if (!filho || !["parado", "feito"].includes(M.estado)) return; const mm = MASCOTES.find((x) => x.id === cfg.id) || MASCOTES[0]; por("feito", `Oi, eu sou ${mm.nome}! Passe o mouse em mim para mandar uma tarefa.`, 8000); falar(M.balao); }, 6000);
    } catch (e) { log("não abri a janela: " + e.message); }
  }
  function parar() { try { if (filho) filho.kill(); } catch {} filho = null; }

  function pedirApp(item) {
    M.fila.push({ ...item, em: Date.now() });
    M.fila = M.fila.filter((x) => Date.now() - x.em < 10 * 60000).slice(-10);
    if (temJanela()) avisarApp({ type: "mascote", acao: "fila" });
    else abrirApp();
  }

  // ---------- rotas ----------
  const PNG_RE = /^\/mascote\/([a-z]+)\/([a-z]+)_(\d{1,2})\.png$/;
  const PNG_HD_RE = /^\/mascote\/hd\/([a-z0-9-]{2,30})\/([A-Za-z]{2,20})_(\d{1,2})\.png$/;
  const ESCALA_HD = 12; // quadros grandes e nítidos (desenho ponto a ponto ampliado sem borrar) para o app do celular
  // Quadros em alta resolução (app do celular): gerados uma vez em <dados>/mascote/hd.
  let gerandoHd = null;
  function quadrosHd() {
    if (gerandoHd) return gerandoHd;
    const dir = path.join(PASTA, "hd"), marca = path.join(dir, "versao.txt");
    let ok = false; try { ok = fs.readFileSync(marca, "utf8").trim() === VERSAO_QUADROS + "-" + ESCALA_HD; } catch {}
    if (ok) return (gerandoHd = Promise.resolve(true));
    fs.mkdirSync(dir, { recursive: true });
    gerandoHd = gerarPngs(dir, ESCALA_HD).then(() => { fs.writeFileSync(marca, VERSAO_QUADROS + "-" + ESCALA_HD); log("quadros HD gerados"); return true; })
      .catch((e) => { log("falha ao gerar quadros HD: " + e.message); gerandoHd = null; return false; });
    return gerandoHd;
  }
  // O que o app do celular precisa para desenhar o mascote animado.
  function estadoPublico() {
    const s = atual(); const mm = MASCOTES.find((x) => x.id === cfg.id) || MASCOTES[0];
    return { id: mm.id, nome: mm.nome, frase: mm.frase || "", estado: s.estado, balao: s.balao, anim: ANIM, quadros: "/mascote/hd/" + mm.id + "/" };
  }
  function arquivo(u, res, req) {
    const mf = u.pathname.match(/^\/mascote\/fala\/(\d{1,9})\.mp3$/);
    if (mf) { // a fala só sai para a janela do mascote, neste computador
      const local = req && /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(req.socket?.remoteAddress || "") && !req.headers["x-forwarded-for"] && !req.headers["cf-connecting-ip"];
      const nao = () => { res.writeHead(404, { "content-type": "text/plain" }); res.end("não encontrado"); };
      if (!local || Number(mf[1]) !== FALA.seq) { nao(); return true; }
      if (!FALA.pronto) { res.writeHead(202, { "content-type": "text/plain" }); res.end("gerando"); return true; } // a janela tenta de novo
      try { const b = fs.readFileSync(FALA.f); res.writeHead(200, { "content-type": "audio/mpeg", "cache-control": "no-store", "content-length": b.length }); res.end(b); } catch { nao(); }
      return true;
    }
    const hd = u.pathname.match(PNG_HD_RE);
    if (hd) {
      if (!MASCOTES.some((x) => x.id === hd[1]) || !ANIM[hd[2]]) return false;
      const fh = path.join(PASTA, "hd", hd[1], `${hd[2]}_${hd[3]}.png`);
      quadrosHd().then(() => {
        try { const b = fs.readFileSync(fh); res.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=86400" }); res.end(b); }
        catch { res.writeHead(404, { "content-type": "text/plain" }); res.end("não encontrado"); }
      });
      return true;
    }
    const m = u.pathname.match(PNG_RE);
    if (!m || !MASCOTES.some((x) => x.id === m[1]) || !ANIM[m[2]]) return false;
    const f = path.join(PASTA, m[1], `${m[2]}_${m[3]}.png`);
    quadros().then(() => {
      try { const b = fs.readFileSync(f); res.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=3600" }); res.end(b); }
      catch { res.writeHead(404, { "content-type": "text/plain" }); res.end("não encontrado"); }
    });
    return true;
  }
  const publico = () => ({ ...cfg, px: TAMANHOS[cfg.tamanho] });
  async function rota(p, metodo, b, remoto) {
    if (p === "/api/mascote/estado" && metodo === "GET") { const s = atual(); return { estado: s.estado, balao: s.balao, seq: s.seq, seg: s.ate ? Math.max(1, Math.round((s.ate - Date.now()) / 1000)) : 0, ocioso: Math.round((Date.now() - s.uso) / 1000), cfg: publico() }; }
    if (p === "/api/mascote/config" && metodo === "GET") return { cfg: publico(), mascotes: MASCOTES.map(({ id, nome, frase }) => ({ id, nome, frase })), anim: ANIM, suportado: process.platform === "win32" };
    if (metodo !== "POST") return null;
    if (remoto) throw new Error("Faça isso no próprio computador.");
    if (p === "/api/mascote/config") {
      if (typeof b.on === "boolean") cfg.on = b.on;
      if (MASCOTES.some((m) => m.id === b.id)) cfg.id = b.id;
      if (TAMANHOS[b.tamanho]) cfg.tamanho = b.tamanho;
      if (typeof b.fala === "boolean") cfg.fala = b.fala;
      if (typeof b.passear === "boolean") cfg.passear = b.passear;
      salvar(); M.seq++;
      if (cfg.on) iniciar(); else setTimeout(parar, 2500); // a janela lê "on: false" e fecha sozinha; garante depois
      return { ok: true, cfg: publico() };
    }
    if (p === "/api/mascote/tarefa") {
      const texto = String(b.texto || "").trim().slice(0, 4000);
      if (!texto) throw new Error("Escreva a tarefa.");
      pedirApp({ tipo: "tarefa", texto }); por("pensando", "Deixa comigo!");
      return { ok: true };
    }
    if (p === "/api/mascote/testar-fala") {
      const mm = MASCOTES.find((x) => x.id === cfg.id) || MASCOTES[0];
      if (!cfg.on) throw new Error("Ligue o mascote primeiro.");
      if (!cfg.fala) throw new Error("Ligue a opção \"Mascote fala as respostas\".");
      por("feito", `Oi! Eu sou ${mm.nome}. ${mm.frase}`, 10000); falar(M.balao);
      return { ok: true };
    }
    if (p === "/api/mascote/voz") { pedirApp({ tipo: "voz" }); M.uso = Date.now(); return { ok: true }; }
    if (p === "/api/mascote/abrir") { const tela = /^[a-z]{2,20}$/.test(String(b.tela || "")) ? b.tela : ""; if (tela) pedirApp({ tipo: "tela", tela }); else if (!temJanela()) abrirApp(); M.uso = Date.now(); return { ok: true }; }
    if (p === "/api/mascote/fila") { const itens = M.fila; M.fila = []; return { itens }; }
    if (p === "/api/mascote/pausar") {
      let n = 0;
      try {
        const r = await ocReq("sessions.list", { limit: 50 }, 8000);
        const lista = Array.isArray(r) ? r : (r?.sessions || []);
        for (const s of lista) if (s && (s.hasActiveRun === true || s.status === "running") && s.key) { await ocReq("chat.abort", { sessionKey: s.key }, 15000).catch(() => {}); n++; }
      } catch (e) { throw new Error("Não consegui falar com o agente: " + e.message); }
      por("parado", n ? "Parei a tarefa." : "Não tinha nenhuma tarefa rodando.", 4000);
      return { ok: true, parados: n };
    }
    return null;
  }

  const vozAtual = () => ({ ...(VOZ_MASC[cfg.id] || VOZ_MASC.verdinho), mascote: (MASCOTES.find((x) => x.id === cfg.id) || MASCOTES[0]).nome });
  return { iniciar, parar, evento, ocupado, rota, arquivo, quadros, vozAtual, estadoPublico };
}
