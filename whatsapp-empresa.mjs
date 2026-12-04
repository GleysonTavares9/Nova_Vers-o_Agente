// Central de Agentes — WhatsApp da EMPRESA como conector (igual ao e-mail).
// Liga um SEGUNDO número (ex.: o WhatsApp Business da empresa) como aparelho conectado, só para o agente
// LER as conversas e ENVIAR respostas que o dono confirmou. Ele nunca responde ninguém sozinho:
// os comandos continuam chegando pelo WhatsApp pessoal do dono (canal do agente).
// As mensagens ficam guardadas só neste computador (pasta dados/whatsapp-empresa).
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export function criarWhatsAppEmpresa({ DATA, MOTOR_DIR, aoNovo = () => {}, log = () => {} }) {
  const BASE = path.join(DATA, "dados", "whatsapp-empresa");
  const AUTH = path.join(BASE, "acesso");
  const MSGS = path.join(BASE, "mensagens.jsonl");
  const NOMES = path.join(BASE, "nomes.json");
  const CFG = path.join(BASE, "config.json");
  const MAX_MSGS = 60000;
  const W = { estado: "desligado", qr: "", qrEm: 0, numero: "", nome: "", erro: "", sock: null, ligando: null, tentativas: 0, parando: false, timer: null };
  const msgs = new Map(); // id -> registro
  let nomes = {}; // jid -> nome
  let carregado = false;
  let qrcodeMod = null;

  const lerJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
  const cfg = () => lerJson(CFG, { ligado: false });
  const salvarCfg = (c) => { fs.mkdirSync(BASE, { recursive: true }); fs.writeFileSync(CFG, JSON.stringify(c, null, 2)); };
  const digitos = (s) => String(s || "").split("@")[0].split(":")[0].replace(/\D/g, "");
  const ehGrupo = (j) => /@g\.us$/.test(String(j || ""));
  // O WhatsApp novo identifica muita gente por um código interno (LID). O próprio WhatsApp manda o mapa
  // LID → número; ele fica nos arquivos lid-mapping-<lid>_reverse.json. Com isso a mesma pessoa não vira
  // duas conversas e o nome do contato aparece certo.
  const lidCache = new Map();
  function pnDeLid(jid) {
    jid = String(jid || ""); if (!/@lid$/.test(jid)) return "";
    const lid = digitos(jid);
    if (lidCache.has(lid)) return lidCache.get(lid);
    let pn = "";
    try { pn = String(JSON.parse(fs.readFileSync(path.join(AUTH, `lid-mapping-${lid}_reverse.json`), "utf8")) || "").replace(/\D/g, ""); } catch {}
    if (pn) lidCache.set(lid, pn);
    return pn;
  }
  const normJid = (jid, alt) => {
    jid = String(jid || "");
    if (!/@lid$/.test(jid)) return jid;
    const a = String(alt || ""); if (/@s\.whatsapp\.net$/.test(a)) return digitos(a) + "@s.whatsapp.net";
    const pn = pnDeLid(jid); return pn ? pn + "@s.whatsapp.net" : jid;
  };
  const semAcento = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  function carregar() {
    if (carregado) return; carregado = true;
    nomes = lerJson(NOMES, {});
    try {
      const linhas = fs.readFileSync(MSGS, "utf8").split("\n");
      for (const l of linhas.slice(-MAX_MSGS)) { if (!l) continue; try { const m = JSON.parse(l); if (!ehGrupo(m.chat)) { const c = normJid(m.chat, m.alt); if (c !== m.chat) { m.id = c + m.id.slice(m.chat.length); m.chat = c; } } else if (m.de && m.de !== "eu") m.de = normJid(m.de, m.deAlt); msgs.set(m.id, m); } catch {} }
    } catch {}
  }
  let nomesSujo = false, nomesTimer = null;
  function guardarNome(jid, nome) {
    if (!jid || !nome || typeof nome !== "string") return;
    if (/@lid$/.test(jid)) { const n = normJid(jid); if (n !== jid) jid = n; }
    nome = nome.trim(); if (!nome || nomes[jid] === nome) return;
    nomes[jid] = nome; nomesSujo = true;
    if (!nomesTimer) nomesTimer = setTimeout(() => { nomesTimer = null; if (!nomesSujo) return; nomesSujo = false; try { fs.mkdirSync(BASE, { recursive: true }); fs.writeFileSync(NOMES, JSON.stringify(nomes)); } catch {} }, 3000);
  }
  // Compacta o arquivo de vez em quando para não crescer sem fim.
  let gravadas = 0;
  function gravar(m) {
    try { fs.mkdirSync(BASE, { recursive: true }); fs.appendFileSync(MSGS, JSON.stringify(m) + "\n"); } catch {}
    if (++gravadas % 5000 === 0 && msgs.size > MAX_MSGS) {
      const fica = [...msgs.values()].sort((a, b) => a.t - b.t).slice(-MAX_MSGS);
      msgs.clear(); for (const x of fica) msgs.set(x.id, x);
      try { fs.writeFileSync(MSGS + ".tmp", fica.map(x => JSON.stringify(x)).join("\n") + "\n"); fs.renameSync(MSGS + ".tmp", MSGS); } catch {}
    }
  }

  function textoDe(message) {
    if (!message) return null;
    const m = message.ephemeralMessage?.message || message.viewOnceMessage?.message || message.viewOnceMessageV2?.message || message.documentWithCaptionMessage?.message || message.editedMessage?.message?.protocolMessage?.editedMessage || message;
    if (m.conversation) return { tipo: "texto", texto: m.conversation };
    if (m.extendedTextMessage?.text) return { tipo: "texto", texto: m.extendedTextMessage.text };
    if (m.imageMessage) return { tipo: "imagem", texto: m.imageMessage.caption || "" };
    if (m.videoMessage) return { tipo: "vídeo", texto: m.videoMessage.caption || "" };
    if (m.audioMessage) return { tipo: m.audioMessage.ptt ? "áudio de voz" : "áudio", texto: "" };
    if (m.documentMessage) return { tipo: "documento", texto: (m.documentMessage.fileName || "") + (m.documentMessage.caption ? " — " + m.documentMessage.caption : "") };
    if (m.stickerMessage) return { tipo: "figurinha", texto: "" };
    if (m.locationMessage || m.liveLocationMessage) { const l = m.locationMessage || m.liveLocationMessage; return { tipo: "localização", texto: [l.name, l.address, l.degreesLatitude && `${l.degreesLatitude},${l.degreesLongitude}`].filter(Boolean).join(" ") }; }
    if (m.contactMessage) return { tipo: "contato", texto: m.contactMessage.displayName || "" };
    if (m.contactsArrayMessage) return { tipo: "contatos", texto: (m.contactsArrayMessage.contacts || []).map(c => c.displayName).join(", ") };
    if (m.pollCreationMessage || m.pollCreationMessageV3) { const p = m.pollCreationMessage || m.pollCreationMessageV3; return { tipo: "enquete", texto: p.name || "" }; }
    if (m.buttonsResponseMessage) return { tipo: "texto", texto: m.buttonsResponseMessage.selectedDisplayText || "" };
    if (m.listResponseMessage) return { tipo: "texto", texto: m.listResponseMessage.title || "" };
    if (m.templateButtonReplyMessage) return { tipo: "texto", texto: m.templateButtonReplyMessage.selectedDisplayText || "" };
    return null; // reações, avisos internos, chaves etc.
  }
  function registrar(msg, origem) {
    const k = msg?.key; if (!k?.id || !k.remoteJid) return;
    const chat = k.remoteJid;
    if (chat === "status@broadcast" || /@broadcast$|@newsletter$/.test(chat)) return;
    const c = textoDe(msg.message); if (!c) return;
    const chatN = ehGrupo(chat) ? chat : normJid(chat, k.remoteJidAlt);
    const id = chatN + "|" + k.id;
    const t = Number(msg.messageTimestamp?.low ?? msg.messageTimestamp ?? 0) || Math.floor(Date.now() / 1000);
    const de = k.fromMe ? "eu" : (k.participant || k.participantAlt || chat);
    const deN = k.fromMe ? "eu" : normJid(de, k.participantAlt || (ehGrupo(chat) ? "" : k.remoteJidAlt));
    const r = { id, chat: chatN, orig: chat, alt: k.remoteJidAlt || "", de: deN, deAlt: k.participantAlt || "", eu: !!k.fromMe, nome: k.fromMe ? "" : (msg.pushName || ""), t, tipo: c.tipo, texto: String(c.texto || "").slice(0, 4000) };
    if (!k.fromMe && msg.pushName && !nomes[ehGrupo(chat) ? deN : chatN]) guardarNome(ehGrupo(chat) ? deN : chatN, msg.pushName);
    if (msgs.has(id)) return;
    msgs.set(id, r); gravar(r);
    if (origem !== "historico") { try { aoNovo(chatN); } catch {} }
  }

  function nomeDe(jid) {
    if (!jid) return "";
    if (nomes[jid]) return nomes[jid];
    const d = digitos(jid);
    return ehGrupo(jid) ? "(grupo)" : (/@lid$/.test(jid) ? "Contato " + d.slice(-4) : "+" + d);
  }
  function telefoneDe(chat) {
    if (/@s\.whatsapp\.net$/.test(chat)) return "+" + digitos(chat);
    for (const m of msgs.values()) if (m.chat === chat && m.alt) return "+" + digitos(m.alt);
    return "";
  }
  function resumoChats() {
    const porChat = new Map();
    for (const m of msgs.values()) {
      let c = porChat.get(m.chat); if (!c) { c = { chat: m.chat, ultima: null, n: 0, semResposta: 0, l: [] }; porChat.set(m.chat, c); }
      c.n++; c.l.push(m);
      if (!c.ultima || m.t >= c.ultima.t) c.ultima = m;
    }
    for (const c of porChat.values()) {
      c.l.sort((a, b) => a.t - b.t);
      let s = 0; for (let i = c.l.length - 1; i >= 0 && !c.l[i].eu; i--) s++;
      c.semResposta = s; delete c.l;
    }
    return [...porChat.values()].sort((a, b) => b.ultima.t - a.ultima.t);
  }
  const hora = (t) => new Date(t * 1000).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const linhaMsg = (m) => `[${hora(m.t)}] ${m.eu ? "Você (empresa)" : (ehGrupo(m.chat) ? (nomes[m.de] || m.nome || nomeDe(m.de)) : (m.nome || nomeDe(m.chat)))}: ${m.tipo !== "texto" ? "[" + m.tipo + "] " : ""}${m.texto}`;

  // Acha a conversa pelo nome, pelo número ou pelo identificador.
  function acharChat(q) {
    q = String(q || "").trim(); if (!q) throw new Error("Diga de quem é a conversa (nome, número ou grupo).");
    const chats = resumoChats();
    if (/@/.test(q)) { const c = chats.find(c => c.chat === q); if (c) return [c]; }
    const d = q.replace(/\D/g, "");
    if (d.length >= 8) {
      const fim = d.slice(-8);
      const l = chats.filter(c => digitos(c.chat).endsWith(fim) || digitos(telefoneDe(c.chat)).endsWith(fim));
      if (l.length) return l;
      return [{ chat: (d.length <= 11 ? "55" + d : d) + "@s.whatsapp.net", novo: true, n: 0 }];
    }
    const alvo = semAcento(q);
    const nomeChat = (c) => semAcento(nomes[c.chat] || (c.ultima && !c.ultima.eu ? c.ultima.nome : "") || "");
    let l = chats.filter(c => nomeChat(c) === alvo);
    if (!l.length) l = chats.filter(c => nomeChat(c).split(/\s+/).some(p => p === alvo) || nomeChat(c).startsWith(alvo));
    if (!l.length) l = chats.filter(c => nomeChat(c).includes(alvo));
    if (!l.length) {
      // procura pelo nome de quem falou (pushName) em qualquer mensagem
      const set = new Set(); for (const m of msgs.values()) if (!m.eu && semAcento(m.nome).includes(alvo) && !ehGrupo(m.chat)) set.add(m.chat);
      l = chats.filter(c => set.has(c.chat));
    }
    return l;
  }

  // ---------------- conexão ----------------
  function acharBaileys() {
    const raiz = path.join(MOTOR_DIR, "casa", ".central", "npm", "projects");
    const cands = [path.join(path.dirname(MOTOR_DIR), "componentes", "node_modules", "baileys")];
    try { for (const d of fs.readdirSync(raiz)) if (/whatsapp/i.test(d)) cands.push(path.join(raiz, d, "node_modules", "@openclaw", "whatsapp", "node_modules", "baileys"), path.join(raiz, d, "node_modules", "baileys")); } catch {}
    cands.push(path.join(MOTOR_DIR, "node_modules", "baileys"));
    for (const c of cands) { const f = path.join(c, "lib", "index.js"); if (fs.existsSync(f)) return f; }
    return "";
  }
  async function qrDataUrl(txt) {
    if (!qrcodeMod) { const proprio = path.join(path.dirname(MOTOR_DIR), "componentes", "node_modules", "qrcode", "lib", "index.js"); const f = fs.existsSync(proprio) ? proprio : path.join(MOTOR_DIR, "node_modules", "qrcode", "lib", "index.js"); qrcodeMod = (await import(pathToFileURL(f).href)); qrcodeMod = qrcodeMod.default || qrcodeMod; }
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

  async function ligar() {
    if (W.sock || W.ligando) return W.ligando;
    carregar();
    W.parando = false;
    W.ligando = (async () => {
      const f = acharBaileys();
      if (!f) { W.estado = "erro"; W.erro = "O componente do WhatsApp ainda não foi instalado. Conecte primeiro o seu WhatsApp pessoal em Canais."; return; }
      const B = await import(pathToFileURL(f).href);
      const makeWASocket = B.default?.default || B.default || B.makeWASocket;
      fs.mkdirSync(AUTH, { recursive: true });
      const { state, saveCreds } = await B.useMultiFileAuthState(AUTH);
      const version = await versaoAtual(B);
      W.estado = state.creds?.registered || state.creds?.me ? "conectando" : "aguardando_qr"; W.erro = "";
      const sock = makeWASocket({
        auth: { creds: state.creds, keys: B.makeCacheableSignalKeyStore ? B.makeCacheableSignalKeyStore(state.keys, silencioso) : state.keys },
        version, logger: silencioso, printQRInTerminal: false,
        browser: B.Browsers?.windows ? B.Browsers.windows("Central de Agentes") : ["Central de Agentes", "Chrome", "1.0"],
        markOnlineOnConnect: false, syncFullHistory: false, generateHighQualityLinkPreview: false,
        shouldIgnoreJid: (j) => /@broadcast$|@newsletter$/.test(String(j || "")),
      });
      W.sock = sock;
      sock.ev.on("creds.update", saveCreds);
      sock.ev.on("connection.update", async (u) => {
        if (u.qr) { try { W.qr = await qrDataUrl(u.qr); W.qrEm = Date.now(); W.estado = "aguardando_qr"; } catch (e) { W.erro = "QR: " + e.message; } }
        if (u.connection === "open") {
          W.estado = "conectado"; W.qr = ""; W.erro = ""; W.tentativas = 0;
          W.numero = "+" + digitos(sock.user?.id); W.nome = sock.user?.name || sock.user?.verifiedName || "";
          const c = cfg(); c.ligado = true; c.numero = W.numero; c.desde ||= Date.now(); salvarCfg(c);
          log("WhatsApp da empresa conectado: " + W.numero);
          try { const gs = await sock.groupFetchAllParticipating(); for (const g of Object.values(gs || {})) guardarNome(g.id, g.subject); } catch {}
        }
        if (u.connection === "close") {
          const code = u.lastDisconnect?.error?.output?.statusCode;
          W.sock = null;
          try { sock.ev.removeAllListeners(); } catch {}
          if (W.parando) { W.estado = "desligado"; return; }
          if (code === 401 || code === 403) { // desconectado pelo celular
            W.estado = "desligado"; W.erro = "O aparelho foi desconectado pelo celular. Conecte de novo pelo QR Code.";
            try { fs.rmSync(AUTH, { recursive: true, force: true }); } catch {}
            const c = cfg(); c.ligado = false; salvarCfg(c);
            return;
          }
          W.estado = "conectando";
          const espera = code === 515 ? 500 : Math.min(60000, 2000 * 2 ** Math.min(W.tentativas++, 5));
          clearTimeout(W.timer); W.timer = setTimeout(() => ligar().catch(e => { W.estado = "erro"; W.erro = e.message; }), espera);
        }
      });
      sock.ev.on("messages.upsert", ({ messages }) => { for (const m of messages || []) registrar(m, "upsert"); });
      sock.ev.on("messaging-history.set", ({ messages, contacts, chats }) => {
        for (const c of contacts || []) guardarNome(c.id, c.name || c.notify || c.verifiedName);
        for (const c of chats || []) if (c.name) guardarNome(c.id, c.name);
        for (const m of messages || []) registrar(m, "historico");
      });
      sock.ev.on("contacts.upsert", (l) => { for (const c of l || []) guardarNome(c.id, c.name || c.notify || c.verifiedName); });
      sock.ev.on("contacts.update", (l) => { for (const c of l || []) guardarNome(c.id, c.name || c.notify || c.verifiedName); });
      sock.ev.on("chats.upsert", (l) => { for (const c of l || []) if (c.name) guardarNome(c.id, c.name); });
      sock.ev.on("groups.update", (l) => { for (const g of l || []) if (g.subject) guardarNome(g.id, g.subject); });
    })().catch((e) => { W.estado = "erro"; W.erro = e.message; W.sock = null; log("WhatsApp da empresa: " + e.message); }).finally(() => { W.ligando = null; });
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
  function iniciar() { // na abertura da Central: religa se já estava conectado
    try { if (cfg().ligado && fs.existsSync(path.join(AUTH, "creds.json"))) ligar(); } catch {}
  }
  const status = () => ({ estado: W.estado, numero: W.numero || cfg().numero || "", nome: W.nome, erro: W.erro, qr: W.estado === "aguardando_qr" ? W.qr : "", mensagens: (carregar(), msgs.size), ligado: !!cfg().ligado });

  // ---------------- ferramentas do agente ----------------
  function conversas({ quantidade = 20, so_sem_resposta = false, texto = "" } = {}) {
    carregar();
    let l = resumoChats();
    if (so_sem_resposta) l = l.filter(c => c.semResposta > 0);
    if (texto) { const a = semAcento(texto); l = l.filter(c => semAcento(nomeDe(c.chat)).includes(a) || semAcento(c.ultima?.nome).includes(a)); }
    l = l.slice(0, Math.max(1, Math.min(60, Number(quantidade) || 20)));
    if (!l.length) return msgs.size ? "Nenhuma conversa encontrada com esse filtro." : "Ainda não chegou nenhuma mensagem no WhatsApp da empresa desde que ele foi conectado.";
    return l.map(c => {
      const nome = nomes[c.chat] || (c.ultima && !c.ultima.eu && !ehGrupo(c.chat) ? c.ultima.nome : "") || nomeDe(c.chat);
      const tel = ehGrupo(c.chat) ? "grupo" : telefoneDe(c.chat);
      return `• ${nome}${tel ? " (" + tel + ")" : ""} — ${c.semResposta ? c.semResposta + " sem resposta" : "respondida"} — última ${hora(c.ultima.t)}: ${c.ultima.eu ? "Você: " : ""}${c.ultima.tipo !== "texto" ? "[" + c.ultima.tipo + "] " : ""}${c.ultima.texto.slice(0, 120)}\n  id: ${c.chat}`;
    }).join("\n");
  }
  function ler({ conversa, quantidade = 30, desde = "" } = {}) {
    carregar();
    const l = acharChat(conversa);
    if (!l.length) return `Não achei conversa com "${conversa}". Use whatsapp_empresa_conversas para ver os nomes.`;
    if (l.length > 1 && !l.every(c => c.chat === l[0].chat)) return "Achei mais de uma conversa, diga qual (use o id):\n" + l.slice(0, 8).map(c => `• ${nomes[c.chat] || c.ultima?.nome || nomeDe(c.chat)} ${telefoneDe(c.chat)} — id: ${c.chat}`).join("\n");
    const chat = l[0].chat;
    let ms = [...msgs.values()].filter(m => m.chat === chat).sort((a, b) => a.t - b.t);
    if (desde) { const d = Date.parse(desde.length <= 10 ? desde + "T00:00:00-03:00" : desde); if (!isNaN(d)) ms = ms.filter(m => m.t * 1000 >= d); }
    ms = ms.slice(-Math.max(1, Math.min(200, Number(quantidade) || 30)));
    const cab = `Conversa com ${nomes[chat] || l[0].ultima?.nome || nomeDe(chat)}${telefoneDe(chat) ? " (" + telefoneDe(chat) + ")" : ""} — id: ${chat}`;
    return ms.length ? cab + "\n" + ms.map(linhaMsg).join("\n") : cab + "\nSem mensagens guardadas.";
  }
  function buscar({ texto, dias = 30 } = {}) {
    carregar();
    const a = semAcento(texto); if (!a) throw new Error("Diga o que procurar.");
    const lim = Date.now() / 1000 - (Number(dias) || 30) * 86400;
    const l = [...msgs.values()].filter(m => m.t >= lim && (semAcento(m.texto).includes(a) || semAcento(m.nome).includes(a))).sort((x, y) => y.t - x.t).slice(0, 40);
    if (!l.length) return `Nada encontrado com "${texto}" nos últimos ${dias} dias.`;
    return l.map(m => `• ${nomes[m.chat] || nomeDe(m.chat)} — ${linhaMsg(m)}\n  id: ${m.chat}`).join("\n");
  }
  async function enviar({ conversa, texto, confirmado } = {}) {
    if (confirmado !== true) throw new Error("Envio bloqueado: primeiro mostre ao dono o contato e o texto exatos e só envie depois que ele confirmar (confirmado=true).");
    texto = String(texto || "").trim(); if (!texto) throw new Error("Texto vazio.");
    if (W.estado !== "conectado" || !W.sock) throw new Error("O WhatsApp da empresa não está conectado agora. Peça ao dono para conferir em Conectores.");
    carregar();
    const l = acharChat(conversa);
    if (!l.length) throw new Error(`Não achei a conversa "${conversa}". Use o número com DDD ou o id de whatsapp_empresa_conversas.`);
    if (l.length > 1 && !l.every(c => c.chat === l[0].chat)) throw new Error("Mais de uma conversa com esse nome. Use o id exato:\n" + l.slice(0, 8).map(c => `• ${nomes[c.chat] || c.ultima?.nome || nomeDe(c.chat)} ${telefoneDe(c.chat)} — id: ${c.chat}`).join("\n"));
    let jid = l[0].chat;
    if (l[0].novo) {
      const [r] = await W.sock.onWhatsApp(digitos(jid)).catch(() => []);
      if (!r?.exists) throw new Error("Esse número não tem WhatsApp.");
      jid = r.jid;
    }
    const s = await W.sock.sendMessage(jid, { text: texto });
    if (s) registrar(s, "envio");
    return `Enviado pelo WhatsApp da empresa para ${nomes[jid] || l[0].ultima?.nome || nomeDe(jid)}${telefoneDe(jid) ? " (" + telefoneDe(jid) + ")" : ""}: "${texto.slice(0, 200)}"`;
  }

  // ---------------- Caixa de entrada da Central (só leitura + resposta digitada pelo dono) ----------------
  const ID = (chat) => "wae:" + chat;
  function resumoCaixa(c) {
    const u = c.ultima;
    const nome = nomes[c.chat] || (u && !u.eu && !ehGrupo(c.chat) ? u.nome : "") || nomeDe(c.chat);
    return { id: ID(c.chat), channel: "wa-empresa", contact: ehGrupo(c.chat) ? "grupo" : telefoneDe(c.chat), name: (ehGrupo(c.chat) ? "👥 " : "") + nome, human: false,
      // só conta como "não lida" conversa de cliente (não grupo) com mensagem dele nas últimas 24 h
      unread: u && !u.eu && !ehGrupo(c.chat) && Date.now() - u.t * 1000 < 86400000 ? (c.semResposta || 0) : 0,
      last: u ? { from: u.eu ? "humano" : "cliente", text: (u.tipo !== "texto" ? "[" + u.tipo + "] " : "") + (u.texto || ""), at: u.t * 1000 } : null };
  }
  function caixa(quantidade = 80) { carregar(); return resumoChats().slice(0, quantidade).map(resumoCaixa); }
  function resumoDe(chat) { carregar(); const c = resumoChats().find((x) => x.chat === chat); return c ? resumoCaixa(c) : null; }
  function conversaCaixa(id) {
    carregar();
    const chat = String(id || "").replace(/^wae:/, "");
    const c = resumoChats().find((x) => x.chat === chat); if (!c) throw new Error("conversa não encontrada");
    const grupo = ehGrupo(chat);
    const lista = [...msgs.values()].filter((m) => m.chat === chat).sort((a, b) => a.t - b.t);
    const messages = lista.slice(-200).map((m) => ({ from: m.eu ? "humano" : "cliente", at: m.t * 1000,
      text: (grupo && !m.eu ? (nomes[m.de] || m.nome || nomeDe(m.de)) + ": " : "") + (m.tipo !== "texto" ? "[" + m.tipo + "] " : "") + (m.texto || "") }));
    return { ...resumoCaixa(c), unread: 0, messages };
  }
  // O dono digitou a resposta na Caixa de entrada: é a confirmação dele.
  async function responderCaixa(id, texto) {
    const chat = String(id || "").replace(/^wae:/, "");
    await enviar({ conversa: chat, texto, confirmado: true });
    return resumoDe(chat);
  }

  async function rota(p, metodo, b) {
    if (p === "/api/whatsapp-empresa" && metodo === "GET") return status();
    if (p === "/api/whatsapp-empresa/conectar") { if (W.estado === "erro") W.estado = "desligado"; ligar(); for (let i = 0; i < 40 && !W.qr && W.estado !== "conectado" && W.estado !== "erro"; i++) await new Promise(r => setTimeout(r, 500)); return status(); }
    if (p === "/api/whatsapp-empresa/desconectar") { await desconectar(); return status(); }
    // Apagar PARA TODOS uma mensagem que a empresa enviou (só pelo dono, na Central).
    if (p === "/api/whatsapp-empresa/apagar") {
      if (W.estado !== "conectado" || !W.sock) throw new Error("WhatsApp da empresa não está conectado.");
      const remoteJid = String(b?.remoteJid || ""), id = String(b?.id || "");
      if (!remoteJid || !id) throw new Error("Faltou remoteJid e id.");
      await W.sock.sendMessage(remoteJid, { delete: { remoteJid, fromMe: true, id } });
      return { ok: true };
    }
    if (p === "/api/whatsapp-empresa/ferramenta") {
      const a = b?.argumentos || {};
      switch (b?.nome) {
        case "conversas": return { texto: conversas(a) };
        case "ler": return { texto: ler(a) };
        case "buscar": return { texto: buscar(a) };
        case "enviar": return { texto: await enviar(a) };
      }
      throw new Error("ferramenta desconhecida");
    }
    return null;
  }
  return { iniciar, ligar, desconectar, status, rota, conversas, ler, buscar, enviar, caixa, conversaCaixa, responderCaixa, resumoDe };
}
