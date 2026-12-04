// Central de Agentes — canal PRÓPRIO do WhatsApp do dono (sem depender do OpenClaw).
// Liga o número pessoal como aparelho conectado e escuta só a conversa "Mensagem para mim":
// cada mensagem (texto, áudio ou arquivo) vira um pedido para o agente; a resposta volta na mesma conversa.
// Mensagens de outras pessoas e grupos são ignoradas (para isso existe o WhatsApp da empresa).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export function criarWhatsAppDono({ DATA, MOTOR_DIR, log = () => {}, aoReceber = async () => {} }) {
  const BASE = path.join(DATA, "dados", "whatsapp-dono");
  const AUTH = path.join(BASE, "acesso");
  const RECEB = path.join(BASE, "recebidos");
  const CFG = path.join(BASE, "config.json");
  const W = { estado: "desligado", qr: "", numero: "", lid: "", erro: "", sock: null, ligando: null, tentativas: 0, parando: false, timer: null, B: null, ultimaMsg: 0, conectadoEm: 0 };
  const meus = new Set(); // ids das mensagens que a própria Central enviou (não são comandos)
  const vistos = new Set(); // ids já tratados (o WhatsApp às vezes entrega duas vezes)
  let qrcodeMod = null;

  const lerJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
  const cfg = () => lerJson(CFG, { ligado: false });
  const salvarCfg = (c) => { fs.mkdirSync(BASE, { recursive: true }); fs.writeFileSync(CFG, JSON.stringify(c, null, 2)); };
  const digitos = (s) => String(s || "").split("@")[0].split(":")[0].replace(/\D/g, "");
  const lembrar = (set, id) => { set.add(id); if (set.size > 800) { const it = set.values(); for (let i = 0; i < 200; i++) set.delete(it.next().value); } };

  function acharBaileys() {
    const raiz = path.join(MOTOR_DIR, "casa", ".central", "npm", "projects");
    const cands = [path.join(path.dirname(MOTOR_DIR), "componentes", "node_modules", "baileys")];
    try { for (const d of fs.readdirSync(raiz)) if (/whatsapp/i.test(d)) cands.push(path.join(raiz, d, "node_modules", "@openclaw", "whatsapp", "node_modules", "baileys"), path.join(raiz, d, "node_modules", "baileys")); } catch {}
    cands.push(path.join(MOTOR_DIR, "node_modules", "baileys"));
    for (const c of cands) { const f = path.join(c, "lib", "index.js"); if (fs.existsSync(f)) return f; }
    return "";
  }
  async function qrDataUrl(txt) {
    if (!qrcodeMod) { const proprio = path.join(path.dirname(MOTOR_DIR), "componentes", "node_modules", "qrcode", "lib", "index.js"); const m = await import(pathToFileURL(fs.existsSync(proprio) ? proprio : path.join(MOTOR_DIR, "node_modules", "qrcode", "lib", "index.js")).href); qrcodeMod = m.default || m; }
    return await qrcodeMod.toDataURL(txt, { margin: 2, scale: 8 });
  }
  async function versaoAtual(B) {
    try {
      const r = await fetch("https://web.whatsapp.com/sw.js", { headers: { "sec-fetch-site": "none", "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" }, signal: AbortSignal.timeout(10000) });
      const m = (await r.text()).match(/client_revision\D{1,6}(\d{6,})/); if (m) return [2, 3000, Number(m[1])];
    } catch {}
    try { return (await B.fetchLatestBaileysVersion()).version; } catch { return undefined; }
  }
  const silencioso = { level: "silent", child() { return silencioso; }, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };
  const meuJid = () => W.numero ? digitos(W.numero) + "@s.whatsapp.net" : "";
  const ehEu = (jid) => { const d = digitos(jid); return !!d && (d === digitos(W.numero) || d === digitos(W.lid)); };

  function textoDe(message) {
    if (!message) return "";
    const m = message.ephemeralMessage?.message || message.viewOnceMessage?.message || message.viewOnceMessageV2?.message || message.documentWithCaptionMessage?.message || message;
    return m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || m.documentMessage?.caption || "";
  }
  async function tratar(msg) {
    const k = msg?.key; if (!k?.id || !k.fromMe) return;
    if (meus.has(k.id) || vistos.has(k.id)) return;
    if (!ehEu(k.remoteJid) && !ehEu(k.remoteJidAlt)) return; // só a conversa "Mensagem para mim"
    const t = Number(msg.messageTimestamp?.low ?? msg.messageTimestamp ?? 0) * 1000;
    if (t && W.conectadoEm && t < W.conectadoEm - 10 * 60000) return; // mensagem velha reentregue na reconexão
    lembrar(vistos, k.id);
    const m = msg.message || {};
    const inner = m.ephemeralMessage?.message || m.documentWithCaptionMessage?.message || m;
    W.ultimaMsg = Date.now();
    try {
      if (inner.audioMessage) {
        const buf = await W.B.downloadMediaMessage(msg, "buffer", {});
        fs.mkdirSync(RECEB, { recursive: true });
        const f = path.join(RECEB, `audio-${Date.now()}.ogg`); fs.writeFileSync(f, buf);
        return await aoReceber({ tipo: "audio", arquivo: f, id: k.id });
      }
      if (inner.imageMessage || inner.documentMessage || inner.videoMessage) {
        const buf = await W.B.downloadMediaMessage(msg, "buffer", {});
        const nomeDoc = inner.documentMessage?.fileName || "";
        const ext = nomeDoc ? path.extname(nomeDoc) : inner.imageMessage ? ".jpg" : inner.videoMessage ? ".mp4" : "";
        fs.mkdirSync(RECEB, { recursive: true });
        const f = path.join(RECEB, (nomeDoc ? path.basename(nomeDoc, ext).replace(/[\\/:*?"<>|]+/g, "_").slice(0, 60) + "-" : "arquivo-") + Date.now() + ext);
        fs.writeFileSync(f, buf);
        return await aoReceber({ tipo: "arquivo", arquivo: f, texto: textoDe(m), id: k.id });
      }
      const texto = textoDe(m).trim();
      if (texto) return await aoReceber({ tipo: "texto", texto, id: k.id });
    } catch (e) { log("WhatsApp próprio: falha ao ler mensagem: " + e.message); }
  }

  async function ligar() {
    if (W.sock || W.ligando) return W.ligando;
    W.parando = false;
    W.ligando = (async () => {
      const f = acharBaileys();
      if (!f) { W.estado = "erro"; W.erro = "Componente do WhatsApp não encontrado."; return; }
      const B = W.B || (W.B = await import(pathToFileURL(f).href));
      const makeWASocket = B.default?.default || B.default || B.makeWASocket;
      fs.mkdirSync(AUTH, { recursive: true });
      const { state, saveCreds } = await B.useMultiFileAuthState(AUTH);
      const version = await versaoAtual(B);
      W.estado = state.creds?.me ? "conectando" : "aguardando_qr"; W.erro = "";
      const sock = makeWASocket({
        auth: { creds: state.creds, keys: B.makeCacheableSignalKeyStore ? B.makeCacheableSignalKeyStore(state.keys, silencioso) : state.keys },
        version, logger: silencioso, printQRInTerminal: false,
        browser: B.Browsers?.windows ? B.Browsers.windows("Central de Agentes") : ["Central de Agentes", "Chrome", "1.0"],
        markOnlineOnConnect: false, syncFullHistory: false, generateHighQualityLinkPreview: false,
        shouldSyncHistoryMessage: () => false,
        shouldIgnoreJid: (j) => /@g\.us$|@broadcast$|@newsletter$/.test(String(j || "")),
      });
      W.sock = sock;
      sock.ev.on("creds.update", saveCreds);
      sock.ev.on("connection.update", async (u) => {
        if (u.qr) { try { W.qr = await qrDataUrl(u.qr); W.estado = "aguardando_qr"; } catch (e) { W.erro = "QR: " + e.message; } }
        if (u.connection === "open") {
          W.estado = "conectado"; W.qr = ""; W.erro = ""; W.tentativas = 0; W.conectadoEm = Date.now();
          W.numero = "+" + digitos(sock.user?.id); W.lid = sock.user?.lid || "";
          const c = cfg(); c.ligado = true; c.numero = W.numero; salvarCfg(c);
          log("WhatsApp próprio conectado: " + W.numero);
        }
        if (u.connection === "close") {
          const code = u.lastDisconnect?.error?.output?.statusCode;
          W.sock = null; try { sock.ev.removeAllListeners(); } catch {}
          if (W.parando) { W.estado = "desligado"; return; }
          if (code === 401 || code === 403) {
            W.estado = "desligado"; W.erro = "O aparelho foi desconectado pelo celular. Conecte de novo pelo QR Code.";
            try { fs.rmSync(AUTH, { recursive: true, force: true }); } catch {}
            const c = cfg(); c.ligado = false; salvarCfg(c);
            return;
          }
          W.estado = "conectando";
          const espera = code === 515 ? 300 : Math.min(30000, 1500 * 2 ** Math.min(W.tentativas++, 5));
          clearTimeout(W.timer); W.timer = setTimeout(() => ligar().catch(e => { W.estado = "erro"; W.erro = e.message; }), espera);
        }
      });
      sock.ev.on("messages.upsert", ({ messages, type }) => { if (type !== "notify") return; for (const m of messages || []) tratar(m); });
    })().catch((e) => { W.estado = "erro"; W.erro = e.message; W.sock = null; log("WhatsApp próprio: " + e.message); }).finally(() => { W.ligando = null; });
    return W.ligando;
  }
  async function desconectar() {
    W.parando = true; clearTimeout(W.timer);
    const s = W.sock; W.sock = null;
    try { await s?.logout(); } catch {}
    try { s?.end?.(); } catch {}
    try { fs.rmSync(AUTH, { recursive: true, force: true }); } catch {}
    const c = cfg(); c.ligado = false; salvarCfg(c);
    W.estado = "desligado"; W.qr = ""; W.numero = "";
  }
  function iniciar() { try { if (cfg().ligado && fs.existsSync(path.join(AUTH, "creds.json"))) ligar(); } catch {} }
  const status = () => ({ estado: W.estado, numero: W.numero || cfg().numero || "", erro: W.erro, qr: W.estado === "aguardando_qr" ? W.qr : "", ligado: !!cfg().ligado, ultimaMsg: W.ultimaMsg });

  async function enviar(conteudo) {
    if (W.estado !== "conectado" || !W.sock || !meuJid()) throw new Error("WhatsApp próprio não está conectado.");
    const s = await W.sock.sendMessage(meuJid(), conteudo);
    if (s?.key?.id) lembrar(meus, s.key.id);
    return s;
  }
  const enviarTexto = (t) => enviar({ text: String(t || "").slice(0, 60000) });
  const enviarAudio = (buf) => enviar({ audio: buf, mimetype: "audio/mpeg", ptt: false });
  const enviarArquivo = (arquivo, legenda = "") => {
    const ext = path.extname(arquivo).toLowerCase(); const buf = fs.readFileSync(arquivo);
    if ([".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)) return enviar({ image: buf, caption: legenda });
    return enviar({ document: buf, fileName: path.basename(arquivo), mimetype: "application/octet-stream", caption: legenda });
  };
  const digitando = (on) => { try { if (W.sock && meuJid()) W.sock.sendPresenceUpdate(on ? "composing" : "paused", meuJid()); } catch {} };

  return { iniciar, ligar, desconectar, status, enviarTexto, enviarAudio, enviarArquivo, digitando };
}
