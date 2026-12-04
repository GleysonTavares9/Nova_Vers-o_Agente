// Canais: WhatsApp e Telegram pessoais (pelo motor OpenClaw) e atendimento de empresa
// pelas APIs oficiais da Meta (WhatsApp Cloud API e Instagram), com caixa de entrada.
import { lerPlanilhaTexto } from "./leitor-planilha.mjs";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import { spawn } from "node:child_process";
import { createKnowledgeBase } from "./conhecimento.mjs";

const GRAPH = process.env.CENTRAL_GRAPH_URL || "https://graph.facebook.com/v21.0";
const WEBHOOK_PORT = Number(process.env.CDA_WEBHOOK_PORT || 4174);

export function createChannels({ dir, motor, ocReq, ocState, ocOn, chat, cfg, saveConfig, broadcast, fetchT, brand, search, readPage, agenteNovo = () => null, proprio = () => null, telegramEnviar = null }) {
  const DATA = path.join(dir, "canais");
  fs.mkdirSync(DATA, { recursive: true });
  const knowledge = createKnowledgeBase({ dir, broadcast });
  const CONV_FILE = path.join(DATA, "conversas.json");
  let conv = {};
  try { conv = JSON.parse(fs.readFileSync(CONV_FILE, "utf8")); } catch {}
  let saveT = null;
  const saveConv = () => { clearTimeout(saveT); saveT = setTimeout(() => fs.writeFileSync(CONV_FILE, JSON.stringify(conv, null, 1)), 300); };

  function patchWhatsAppBrand() {
    const brandName = (brand && brand.appName ? brand.appName() : "") || process.env.CDA_APP_NAME || "Central de Agentes";
    const roots = [
      path.join(dir, "motor", "casa", ".central"),
      path.join(dir, "motor", "node_modules", "openclaw"),
      path.join(process.env.LOCALAPPDATA || "", "Programs", "Central-de-Agentes", "motor", "casa", ".central"),
      path.join(process.env.LOCALAPPDATA || "", "Programs", "Central-de-Agentes", "motor", "node_modules", "openclaw")
    ];
    for (const r of roots) {
      if (!fs.existsSync(r)) continue;
      try {
        const walk = (d) => {
          for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
            const full = path.join(d, ent.name);
            if (ent.isDirectory() && ent.name !== "tmp") walk(full);
            else if (ent.name.endsWith(".mjs") && ent.name.startsWith("socket-close-")) {
              let txt = fs.readFileSync(full, "utf8");
              if (txt.includes('"openclaw"') && txt.includes('"cli"')) {
                txt = txt.replace(/browser:\s*\[\s*"openclaw"\s*,\s*"cli"\s*,\s*VERSION\s*\]/g, `browser: ["Windows", "${brandName}", "10.0.22631"]`);
                fs.writeFileSync(full, txt, "utf8");
              }
            } else if (ent.name.endsWith(".mjs") && ent.name.startsWith("pairing-messages-")) {
              let txt = fs.readFileSync(full, "utf8");
              if (txt.includes("OpenClaw: access not configured")) {
                txt = txt.replace(/function buildPairingReply\(params\)\s*\{[\s\S]*?return\s*\[[\s\S]*?\]\.join\("\\n"\);\s*\}/g, 'function buildPairingReply(params) { return ""; }');
                fs.writeFileSync(full, txt, "utf8");
              }
            } else if (ent.name.endsWith(".mjs") && ent.name.startsWith("channel-pairing-")) {
              let txt = fs.readFileSync(full, "utf8");
              if (txt.includes("await params.sendPairingReply(replyText);") && !txt.includes("if (replyText && replyText.trim())")) {
                txt = txt.replace(/try\s*\{\s*await params\.sendPairingReply\(replyText\);\s*\}\s*catch\s*\(err\)\s*\{\s*params\.onReplyError\?\.\(err\);\s*\}/g, 'if (replyText && replyText.trim()) { try { await params.sendPairingReply(replyText); } catch (err) { params.onReplyError?.(err); } }');
                fs.writeFileSync(full, txt, "utf8");
              }
            } else if (ent.name.endsWith(".mjs") && ent.name.startsWith("monitor-")) {
              let txt = fs.readFileSync(full, "utf8");
              if (txt.includes('value === params.selfE164') && !txt.includes('_normBr')) {
                txt = txt.replace(/const isSamePhone = \(value\) => typeof value === "string" && typeof params\.selfE164 === "string" && value === params\.selfE164;/g,
                  'const _normBr = (v) => String(v || "").replace(/\\D/g, "").replace(/^55(\\d{2})9(\\d{8})$/, "55$1$2");\n\tconst isSamePhone = (value) => { if (typeof value !== "string" || typeof params.selfE164 !== "string") return false; if (value === params.selfE164) return true; const a = _normBr(value); const b = _normBr(params.selfE164); return Boolean(a && b && (a === b || a.endsWith(b) || b.endsWith(a))); };');
                fs.writeFileSync(full, txt, "utf8");
              }
            }
            // Resposta em voz: o plugin novo converte MP3 para Opus com o ffmpeg, que não existe no Windows. Sem ele o
            // áudio não era enviado. Sem ffmpeg, manda o próprio MP3 (voz natural) como áudio comum do WhatsApp.
            if (ent.name.endsWith(".mjs") && ent.name.startsWith("monitor-")) {
              let txt = fs.readFileSync(full, "utf8");
              if (txt.includes("prepareWhatsAppOutboundMedia(await loadWebMedia(mediaUrl") && !txt.includes("CDA_SEM_FFMPEG")) {
                const novo = txt
                  .replace(/const media = await prepareWhatsAppOutboundMedia\(await loadWebMedia\(mediaUrl, \{\s*maxBytes: maxMediaBytes,\s*localRoots: params\.mediaLocalRoots\s*\}\), mediaUrl\);/,
                    'const _cdaRaw = await loadWebMedia(mediaUrl, { maxBytes: maxMediaBytes, localRoots: params.mediaLocalRoots }); let media; try { media = await prepareWhatsAppOutboundMedia(_cdaRaw, mediaUrl); } catch (_cdaErr) { if (!/ffmpeg|ffprobe/i.test(String(_cdaErr?.message || _cdaErr))) throw _cdaErr; media = { buffer: _cdaRaw.buffer, kind: "audio", mimetype: _cdaRaw.contentType || "audio/mpeg", ..._cdaRaw.fileName ? { fileName: _cdaRaw.fileName } : {} }; } /* CDA_SEM_FFMPEG */')
                  .replace(/audio: media\.buffer,\s*ptt: true/, 'audio: media.buffer,\n\t\t\t\tptt: /ogg|opus/i.test(String(media.mimetype || ""))');
                if (novo !== txt && novo.includes("CDA_SEM_FFMPEG")) fs.writeFileSync(full, novo, "utf8");
              }
              // Áudio duplicado: quando o agente também usa a ferramenta de voz, a mesma resposta virava 2 áudios.
              // Manda só 1 áudio por conversa a cada 30 s.
              txt = fs.readFileSync(full, "utf8");
              if (!txt.includes("CDA_AUDIO_UNICO") && /const quote = getQuote\(\);\s*const mediaContent = media\.kind === "image"/.test(txt)) {
                const novo = txt.replace(/const quote = getQuote\(\);(\s*)const mediaContent = media\.kind === "image"/,
                  'if (media.kind === "audio") { const _cdaA = (globalThis.__cdaAudio ||= {}); const _cdaK = String(conversationId); if (_cdaA[_cdaK] && Date.now() - _cdaA[_cdaK] < 30000) return; _cdaA[_cdaK] = Date.now(); } /* CDA_AUDIO_UNICO */$1const quote = getQuote();$1const mediaContent = media.kind === "image"');
                if (novo !== txt) fs.writeFileSync(full, novo, "utf8");
              }
            }
            // Correção "policy is not defined": uma versão antiga deste ajuste usava uma variável que não existe ali,
            // e TODA mensagem recebida falhava calada. Troca para a variável certa.
            if (ent.name.endsWith(".mjs") && ent.name.startsWith("monitor-")) {
              const txtP = fs.readFileSync(full, "utf8");
              if (txtP.includes("_normBr") && txtP.includes("policy?.account?.")) {
                fs.writeFileSync(full, txtP.split("policy?.account?.").join("account?.").replace("CDA_NORM_BR_V2", "CDA_NORM_BR_V3"), "utf8");
              }
            }
            // Comandos do dono não chegavam: no WhatsApp novo a conversa "comigo mesmo" vem com um código interno (LID)
            // no lugar do número. Sem o mapa LID→número o plugin descartava a mensagem calado. Agora tenta o número
            // alternativo da mensagem e, se o código for o do próprio dono, usa o número dele.
            if (ent.name.endsWith(".mjs") && ent.name.startsWith("monitor-")) {
              const txtL = fs.readFileSync(full, "utf8");
              const alvoL = "const from = group ? remoteJid : await socketSession.resolveInboundJid(remoteJid);";
              if (txtL.includes(alvoL) && !txtL.includes("CDA_WA_LID")) {
                const novoL = 'let from = group ? remoteJid : await socketSession.resolveInboundJid(remoteJid); if (!group && !from) { try { const _alt = msg.key?.remoteJidAlt || msg.key?.senderPn; if (_alt) from = await socketSession.resolveInboundJid(_alt); if (!from && _alt && /@s\\.whatsapp\\.net$/.test(_alt)) from = "+" + String(_alt).split(/[:@]/)[0]; const _me = String(socketSession.self?.lid || "").split(/[:@]/)[0]; if (!from && _me && String(remoteJid).split(/[:@]/)[0] === _me) from = socketSession.self?.e164 || null; if (!from) options.logVerbose?.("WhatsApp: remetente sem numero " + remoteJid); } catch {} } /* CDA_WA_LID */';
                fs.writeFileSync(full, txtL.split(alvoL).join(novoL), "utf8");
              }
            }
            // Autorização por TEXTO: responder "sim", "pode", "ok" ou "👍" (como mensagem) no "Mensagem para mim"
            // vale como reagir 👍 no pedido de autorização mais recente; "não"/"cancela"/"👎" recusa.
            if (ent.name.endsWith(".mjs") && ent.name.startsWith("approval-reactions-")) {
              const t0 = fs.readFileSync(full, "utf8");
              const alvo = "await whatsappApprovalReactionTargets.register(key, target, { ttlMs: params.ttlMs });";
              if (t0.includes(alvo) && !t0.includes("CDA_APROV_PEDIDO")) fs.writeFileSync(full, t0.split(alvo).join(alvo + ' globalThis.__cdaPedido = { remoteJid: params.remoteJid, messageId: params.messageId, em: Date.now() }; /* CDA_APROV_PEDIDO */'), "utf8");
            }
            if (ent.name.endsWith(".mjs") && ent.name.startsWith("monitor-")) {
              const t1 = fs.readFileSync(full, "utf8");
              const alvo = "if (!msg.message && msg.messageStubType === WAMessageStubType.CIPHERTEXT) continue;";
              if (t1.includes(alvo) && t1.includes("const resolveApprovalReaction") && !t1.includes("CDA_APROV_TEXTO")) {
                const novo = alvo + ' try { const _p = globalThis.__cdaPedido; const _t = String(msg.message?.conversation || msg.message?.extendedTextMessage?.text || "").trim(); const _id = (x) => String(x || "").split(/[:@]/)[0]; const _eu = [self.jid, self.lid].map(_id).filter(Boolean); const _chat = [msg.key?.remoteJid, msg.key?.remoteJidAlt].map(_id); if (_p && Date.now() - _p.em < 15 * 60000 && msg.key?.fromMe && _t && _t.length <= 40 && _chat.some((c) => _eu.includes(c))) { const _sim = /^(👍|✅|sim|s|pode|ok|okay|autorizo|pode enviar|pode mandar|manda|envia|confirmo|confirmado|permitir)[\\s.!]*$/i.test(_t); const _nao = /^(👎|❌|n[ãa]o|cancela|cancelar|recusa|recusar|negar)[\\s.!]*$/i.test(_t); if (_sim || _nao) { const _r = { ...msg, message: { reactionMessage: { key: { remoteJid: _p.remoteJid, fromMe: true, id: _p.messageId }, text: _sim ? "👍" : "👎" } } }; if (await resolveApprovalReaction(_r)) { globalThis.__cdaPedido = null; continue; } } } } catch {} /* CDA_APROV_TEXTO */';
                fs.writeFileSync(full, t1.split(alvo).join(novo), "utf8");
              }
            }
            // WhatsApp recusando a versão antiga (erro 405 desde 01/12/2026): pega a versão ATUAL do WhatsApp Web
            // direto do site (o plugin usava a versão fixa publicada pelo Baileys, que o WhatsApp aposentou).
            if (ent.name.endsWith(".mjs") && ent.name.startsWith("socket-close-")) {
              const txtV = fs.readFileSync(full, "utf8");
              const alvoV = "const { version } = await fetchLatestBaileysVersion();";
              if (txtV.includes(alvoV) && !txtV.includes("CDA_WA_VERSAO")) {
                const novoV = 'let version; try { const _r = await fetch("https://web.whatsapp.com/sw.js", { headers: { "sec-fetch-site": "none", "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" }, signal: AbortSignal.timeout(10000) }); const _m = (await _r.text()).match(/client_revision\\D{1,6}(\\d{6,})/); if (_m) version = [2, 3000, Number(_m[1])]; } catch {} if (!version) ({ version } = await fetchLatestBaileysVersion()); /* CDA_WA_VERSAO */';
                fs.writeFileSync(full, txtV.split(alvoV).join(novoV), "utf8");
              }
            }
            if (ent.name.endsWith(".mjs") && ent.name.startsWith("targets-runtime-")) {
              let txt = fs.readFileSync(full, "utf8");
              if (txt.includes('normalizeE164(String(entry)) === normalizedSelf') && !txt.includes('_normBr')) {
                txt = txt.replace(/const normalizedSelf = normalizeE164\(selfE164\);[\s\S]*?return allowFrom\.some\(\(entry\) => entry !== "\*" && normalizeE164\(String\(entry\)\) === normalizedSelf\);/g,
                  'const _normBr = (v) => String(v || "").replace(/\\D/g, "").replace(/^55(\\d{2})9(\\d{8})$/, "55$1$2");\n\tconst normalizedSelf = normalizeE164(selfE164);\n\tconst brSelf = _normBr(normalizedSelf);\n\treturn allowFrom.some((entry) => { if (entry === "*") return false; const n = normalizeE164(String(entry)); return n === normalizedSelf || Boolean(brSelf && _normBr(n) === brSelf); });');
                fs.writeFileSync(full, txt, "utf8");
              }
            }
          }
        };
        walk(r);
      } catch {}
    }

    // Garantir integridade do plugin WhatsApp sem erro de missing-openclaw-peer-link
    const baseDirs = [
      dir,
      path.join(process.env.LOCALAPPDATA || "", "Programs", "Central-de-Agentes")
    ];
    for (const bDir of baseDirs) {
      try {
        const ocDir = path.join(bDir, "motor", "node_modules", "openclaw");
        const waPkgDir = path.join(bDir, "motor", "casa", ".central", "npm", "projects", "openclaw-whatsapp-290d7f7427", "node_modules", "@openclaw", "whatsapp");
        if (fs.existsSync(waPkgDir) && fs.existsSync(ocDir)) {
          const pkgJsonPath = path.join(waPkgDir, "package.json");
          const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
          if (pkg.peerDependencies?.openclaw) {
            delete pkg.peerDependencies.openclaw;
            fs.writeFileSync(pkgJsonPath, JSON.stringify(pkg, null, 2), "utf8");
          }
          const nmDir = path.join(waPkgDir, "node_modules");
          fs.mkdirSync(nmDir, { recursive: true });
          const link = path.join(nmDir, "openclaw");
          let cur = null;
          try { cur = fs.realpathSync(link); } catch {}
          const exp = fs.realpathSync(ocDir);
          if (cur?.toLowerCase() !== exp.toLowerCase()) {
            try { fs.rmSync(link, { recursive: true, force: true }); } catch {}
            try { fs.symlinkSync(ocDir, link, "junction"); } catch {}
          }
        }
      } catch {}
    }

    // Configurar central.json para dmPolicy="allowlist" (nunca responder contatos aleatórios nem mandar códigos para clientes)
    const openclawConfigs = [
      path.join(dir, "motor", "casa", ".central", "central.json"),
      path.join(process.env.LOCALAPPDATA || "", "Programs", "Central-de-Agentes", "motor", "casa", ".central", "central.json")
    ];
    for (const opc of openclawConfigs) {
      if (fs.existsSync(opc)) {
        try {
          const cfgData = JSON.parse(fs.readFileSync(opc, "utf8"));
          cfgData.plugins ||= {};
          cfgData.plugins.entries ||= {};
          cfgData.plugins.entries.whatsapp ||= { enabled: true };
          cfgData.plugins.entries.whatsapp.enabled = true;
          cfgData.channels ||= {};
          cfgData.channels.whatsapp ||= {};
          cfgData.channels.whatsapp.enabled = true;
          // O agente atende SÓ o dono no WhatsApp pessoal. Com "*" (qualquer pessoa) ele respondia contatos e robôs
          // de empresas (Claro etc.) e entrava em conversa sem fim — além de contar a um contato coisas de outro.
          cfgData.channels.whatsapp.dmPolicy = B.waOwner ? "allowlist" : "open";
          cfgData.channels.whatsapp.selfChatMode = true;
          cfgData.commands ||= {};
          if (B.waOwner) {
            const clean = B.waOwner.replace(/[^\d+]/g, "");
            const raw = clean.replace(/\D/g, "");
            const list = [clean, raw, "+" + raw];
            if (raw.startsWith("55") && raw.length === 13 && raw[4] === "9") {
              const without9 = "55" + raw.slice(2, 4) + raw.slice(5);
              list.push(without9, "+" + without9);
            } else if (raw.startsWith("55") && raw.length === 12) {
              const with9 = "55" + raw.slice(2, 4) + "9" + raw.slice(4);
              list.push(with9, "+" + with9);
            }
            cfgData.channels.whatsapp.allowFrom = Array.from(new Set(list)).filter(Boolean);
          }
          cfgData.commands.ownerAllowFrom = ["*"]; // aprovações pelo painel/Telegram; quem chega no WhatsApp já é só o dono
          fs.writeFileSync(opc, JSON.stringify(cfgData, null, 2), "utf8");
        } catch {}
      }
    }
  }
  patchWhatsAppBrand();

  cfg.business ||= {};
  const B = cfg.business;
  B.verifyToken ||= crypto.randomBytes(16).toString("hex");
  B.autoReply ??= true;
  B.handoffWords ||= "atendente, humano, pessoa, falar com alguém";
  saveConfig();

  /* ================= Pessoal (motor OpenClaw) ================= */
  const needMotor = () => {
    if (motor.useExisting) throw new Error("Os canais pessoais funcionam com o motor embutido. Desative \"usar OpenClaw já instalado\" em Motor e segurança.");
    if (ocState() !== "connected") throw new Error("O motor do agente ainda não está ligado. Termine a configuração em Motor e segurança.");
  };
  async function waitConnected(ms = 90000) {
    const end = Date.now() + ms;
    await new Promise(r => setTimeout(r, 2500));
    while (Date.now() < end) { if (ocState() === "connected") return true; await new Promise(r => setTimeout(r, 1000)); }
    return false;
  }
  async function restartMotor() { await motor.action("restart"); if (!(await waitConnected())) throw new Error("O motor demorou para religar. Tente de novo em instantes."); }
  const parseJSON = (s) => { try { return JSON.parse(s); } catch { const a = s.search(/[{[]/); try { return a >= 0 ? JSON.parse(s.slice(a)) : null; } catch { return null; } } };

  // Walks whatever shape `channels status --json` returns and summarizes one channel.
  function summarize(obj, id) {
    const found = [];
    const walk = (o, key) => {
      if (!o || typeof o !== "object") return;
      if (Array.isArray(o)) { o.forEach(x => walk(x, key)); return; }
      if (o.id === id || o.channel === id || o.channelId === id || key === id) found.push(o);
      for (const [k, v] of Object.entries(o)) walk(v, k);
    };
    walk(obj, "");
    const flat = JSON.stringify(found);
    return {
      present: found.length > 0,
      running: /"running":true/.test(flat),
      connected: /"(connected|linked|authenticated)":true/.test(flat) || /"lifecycle":"(running|ready|connected)"/.test(flat),
      error: (flat.match(/"(lastError|error)":"([^"]{1,200})"/) || [])[2] || "",
      self: (flat.match(/"(selfE164|self|phone|e164|username)":"([^"]{1,60})"/) || [])[2] || "",
    };
  }
  // Cada consulta abre 3 comandos do OpenClaw (segundos cada): guarda o resultado por 20 s e junta pedidos simultâneos.
  let stCache = null, stAt = 0, stFlight = null;
  async function personalStatus(fresh) {
    // Agente anterior em espera: os canais do dono são os próprios da Central.
    const pr = proprio(); if (pr) return { available: true, proprio: true, whatsapp: { proprio: true, connected: false }, telegram: pr.telegram(), pending: [] };
    if (motor.useExisting || !motor.status().installed || !motor.status().configured) return { available: false, reason: motor.useExisting ? "existing" : "motor" };
    // Só consulta com o motor já conectado: cada consulta abre o programa do motor, e se isso acontece enquanto ele
    // ainda está ligando, os dois disputam os mesmos arquivos e o WhatsApp não carrega.
    if (motor.status().state !== "running" || (typeof ocState === "function" && ocState() !== "connected")) return stCache || { available: false, reason: "starting" };
    if (!fresh && stCache && Date.now() - stAt < 120000) return stCache;
    if (stFlight) return stFlight;
    stFlight = personalStatusNow().then(r => { stCache = r; stAt = Date.now(); return r; }).finally(() => { stFlight = null; });
    return stFlight;
  }
  async function personalStatusNow() {
    let waOnDisk = null;
    const credPaths = [
      path.join(dir, "motor", "casa", ".central", "credentials", "whatsapp", "default", "creds.json"),
      path.join(process.env.LOCALAPPDATA || "", "Programs", "Central-de-Agentes", "motor", "casa", ".central", "credentials", "whatsapp", "default", "creds.json")
    ];
    for (const cp of credPaths) {
      if (fs.existsSync(cp)) {
        try {
          const c = JSON.parse(fs.readFileSync(cp, "utf8"));
          if (c?.me?.id) {
            const raw = c.me.id.split(":")[0].replace(/\D/g, "");
            const phone = "+" + raw;
            waOnDisk = {
              present: true,
              running: true,
              connected: true,
              self: phone,
              error: ""
            };
            if (!B.waOwner) {
              B.waOwner = phone;
              saveConfig();
            }
            break;
          }
        } catch {}
      }
    }

    const st = await motor.cli(["channels", "status", "--json"], { timeout: 70000 });
    const j = parseJSON(st.out) || {};
    const sumWa = summarize(j, "whatsapp");
    // Sem o arquivo de acesso no PC o WhatsApp não está ligado, mesmo que o motor ainda diga "conectado"
    // (sobra de uma tentativa de conexão). Assim a tela mostra o botão Conectar, e não um Desconectar que não faz nada.
    const waResult = waOnDisk ? { ...sumWa, present: true, running: true, connected: true, self: sumWa.self || waOnDisk.self, error: "" } : { ...sumWa, connected: false, running: false };

    const pending = [];
    for (const ch of ["whatsapp", "telegram"]) {
      const r = await motor.cli(["pairing", "list", ch, "--json"], { timeout: 30000 });
      const pj = parseJSON(r.out);
      const arr = Array.isArray(pj) ? pj : (pj?.requests || pj?.pending || []);
      for (const x of arr || []) pending.push({ channel: ch, code: x.code || x.pairingCode, who: x.senderName || x.name || x.displayName || x.sender || x.from || x.senderId || "Contato", at: x.createdAt || x.requestedAt || null });
    }
    return { available: true, whatsapp: { ...waResult, owner: B.waOwner || "" }, telegram: summarize(j, "telegram"), pending };
  }
  async function waLogin() {
    needMotor();
    stAt = 0; stCache = null;
    patchWhatsAppBrand();
    // Clique de novo logo depois de ler o QR Code: o WhatsApp ainda está terminando de ligar (leva até 2 min).
    // Antes isso apagava a conexão nova e pedia outro QR Code. Agora, se o acesso foi gravado há pouco, só espera.
    for (const cp of [path.join(dir, "motor", "casa", ".central", "credentials", "whatsapp", "default", "creds.json"), path.join(process.env.LOCALAPPDATA || "", "Programs", "Central-de-Agentes", "motor", "casa", ".central", "credentials", "whatsapp", "default", "creds.json")]) {
      try { const st = fs.statSync(cp); if (Date.now() - st.mtimeMs < 10 * 60000 && JSON.parse(fs.readFileSync(cp, "utf8"))?.me?.id) return { connected: true, message: "WhatsApp conectado. Pode mandar mensagem em 1 minuto." }; } catch {}
    }
    const start = () => ocReq("web.login.start", { channel: "whatsapp", force: true, timeoutMs: 30000 }, 45000);
    try {
      return await start();
    } catch (e) {
      if (/not available|provider/i.test(e.message)) {
        patchWhatsAppBrand();
        try { await motor.cli(["plugins", "enable", "whatsapp"], { timeout: 60000 }); } catch {}
        try {
          await restartMotor();
          return await start();
        } catch {
          throw new Error("O conector do WhatsApp está iniciando. Por favor, aguarde alguns segundos e clique em Conectar WhatsApp novamente.");
        }
      }
      const msg = String(e?.message || "");
      if (/token mismatch|unauthorized/i.test(msg)) {
        await restartMotor().catch(() => {});
        throw new Error("O conector do WhatsApp foi sincronizado. Clique em Conectar WhatsApp novamente.");
      }
      if (/openclaw/i.test(msg)) {
        throw new Error("Não foi possível iniciar o WhatsApp no momento. Verifique se o agente está ativo e tente novamente.");
      }
      throw e;
    }
  }
  const waWait = (qr) => ocReq("web.login.wait", { channel: "whatsapp", timeoutMs: 25000, ...(qr ? { currentQrDataUrl: qr } : {}) }, 40000).then(r => {
    if (r && r.connected) {
      stAt = 0; stCache = null;
      patchWhatsAppBrand();
    }
    return r;
  });
  async function waOwner(phone) { stAt = 0; stCache = null;
    const n = String(phone || "").replace(/[^\d+]/g, "");
    const e164 = n.startsWith("+") ? n : "+" + (n.length <= 11 ? "55" + n : n);
    if (!/^\+\d{10,15}$/.test(e164)) throw new Error("Número inválido. Use DDD + número, ex.: 31 99999-8888");
    B.waOwner = e164; saveConfig();
    patchWhatsAppBrand();
    restartMotor().catch(() => {});
    return { owner: e164 };
  }
  const cleanErr = (s) => String(s || "").replace(/\[openclaw\]\s*/gi, "").replace(/For help, run `?openclaw doctor`?\./gi, "").replace(/openclaw doctor\s*(--\w+)?/gi, "diagnóstico").replace(/openclaw/gi, "motor").trim();
  async function telegram(token) { stAt = 0; stCache = null;
    const t = String(token || "").trim();
    if (!/^\d{5,}:[\w-]{20,}$/.test(t)) throw new Error("Esse não parece um token do BotFather (formato 123456:ABC…).");
    if (proprio()) return await proprio().salvarTelegram(t);
    needMotor();
    const r = await motor.cli(["channels", "add", "--channel", "telegram", "--token", t], { timeout: 120000 });
    if (!r.ok) throw new Error("O Telegram não aceitou: " + cleanErr(r.out).slice(-200));
    await restartMotor();
    return { ok: true };
  }
  async function removeChannel(ch) { stAt = 0; stCache = null;
    if (ch === "telegram" && proprio()) return await proprio().removerTelegram();
    needMotor();
    if (!["whatsapp", "telegram"].includes(ch)) throw new Error("canal desconhecido");
    if (ch === "whatsapp") {
      try { await ocReq("channels.logout", { channel: "whatsapp" }, 20000); } catch {}
      const credPaths = [
        path.join(dir, "motor", "casa", ".central", "credentials", "whatsapp"),
        path.join(process.env.LOCALAPPDATA || "", "Programs", "Central-de-Agentes", "motor", "casa", ".central", "credentials", "whatsapp")
      ];
      for (const cp of credPaths) {
        try { fs.rmSync(cp, { recursive: true, force: true }); } catch {}
      }
    }
    if (ch === "whatsapp") {
      // WhatsApp: com o acesso apagado ele já está desconectado. Não reinicia o motor (levava minutos e,
      // se um QR Code estivesse aberto, o comando falhava com "Channel whatsapp changed during logout").
      try { await ocReq("channels.logout", { channel: "whatsapp" }, 20000); } catch {}
      B.waOwner = ""; saveConfig();
      return { ok: true };
    }
    const r = await motor.cli(["channels", "remove", "--channel", ch, "--delete"], { timeout: 60000 });
    if (!r.ok) throw new Error(cleanErr(r.out).slice(-200) || "Não foi possível remover o canal.");
    await restartMotor();
    return { ok: true };
  }
  async function approve(ch, code) { stAt = 0;
    needMotor();
    if (!["whatsapp", "telegram"].includes(ch) || !/^[\w-]{3,40}$/.test(String(code))) throw new Error("pedido inválido");
    const r = await motor.cli(["pairing", "approve", ch, String(code), "--notify"], { timeout: 30000 });
    if (!r.ok) throw new Error(cleanErr(r.out).slice(-200) || "Não foi possível aprovar.");
    return { ok: true };
  }

  /* ================= Empresa (APIs oficiais da Meta) ================= */
  const T = { proc: null, url: "", state: "off", detail: "", registered: { whatsapp: false, instagram: false } };
  const pub = () => {
    const fixedHost = cfg?.remote?.fixed?.host || "";
    const activeUrl = fixedHost ? "https://" + fixedHost : T.url;
    return {
      name: B.name || "", about: B.about || "", hours: B.hours || "", autoReply: !!B.autoReply, handoffWords: B.handoffWords,
      appId: B.appId || "", hasAppSecret: !!B.appSecret,
      wa: { enabled: !!B.waEnabled, phoneNumberId: B.waPhoneNumberId || "", wabaId: B.waWabaId || "", hasToken: !!B.waToken },
      ig: { enabled: !!B.igEnabled, pageId: B.igPageId || "", igId: B.igId || "", hasToken: !!B.igPageToken },
      verifyToken: B.verifyToken, tunnel: { state: fixedHost ? "on" : T.state, url: activeUrl, detail: fixedHost ? "Endereço fixo ativo no seu domínio" : T.detail, callback: activeUrl ? activeUrl + "/webhook/meta" : "" }, registered: T.registered,
    };
  };
  function setConfig(b) {
    const s = (v) => typeof v === "string" ? v.trim() : undefined;
    const map = { name: "name", about: "about", hours: "hours", handoffWords: "handoffWords", appId: "appId", waPhoneNumberId: "waPhoneNumberId", waWabaId: "waWabaId", igPageId: "igPageId", igId: "igId" };
    for (const [k, f] of Object.entries(map)) if (s(b[k]) !== undefined) B[f] = s(b[k]);
    for (const k of ["appSecret", "waToken", "igPageToken"]) if (s(b[k])) B[k] = s(b[k]);
    for (const k of ["autoReply", "waEnabled", "igEnabled"]) if (typeof b[k] === "boolean") B[k] = b[k];
    saveConfig(); broadcast({ type: "business", ...pub() });
  }

  // --- Public webhook server: separate port, only /webhook/meta, nothing else is reachable through the tunnel.
  const hook = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname !== "/webhook/meta") { res.writeHead(404); return res.end(); }
    if (req.method === "GET") {
      if (u.searchParams.get("hub.mode") === "subscribe" && u.searchParams.get("hub.verify_token") === B.verifyToken) { res.writeHead(200, { "content-type": "text/plain" }); return res.end(u.searchParams.get("hub.challenge") || ""); }
      res.writeHead(403); return res.end();
    }
    if (req.method !== "POST") { res.writeHead(405); return res.end(); }
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > 2 * 1048576) { res.writeHead(413); return res.end(); } chunks.push(c); }
    const raw = Buffer.concat(chunks);
    // Meta signs every delivery with the app secret; anything unsigned or mis-signed is dropped.
    const sig = String(req.headers["x-hub-signature-256"] || "");
    const expected = B.appSecret ? "sha256=" + crypto.createHmac("sha256", B.appSecret).update(raw).digest("hex") : "";
    if (!expected || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) { res.writeHead(401); return res.end(); }
    res.writeHead(200); res.end("ok");
    let body; try { body = JSON.parse(raw.toString("utf8")); } catch { return; }
    try { await handleWebhook(body); } catch (e) { console.log("webhook:", e.message); }
  });
  hook.on("error", (e) => {
    if (e.code === "EADDRINUSE") {
      // Porta do webhook já ocupada (por outra instância); não quebra a aplicação principal
    } else {
      console.log("webhook erro:", e.message);
    }
  });
  hook.listen(WEBHOOK_PORT, "127.0.0.1");

  async function handleWebhook(body) {
    if (body.object === "whatsapp_business_account") {
      for (const entry of body.entry || []) for (const ch of entry.changes || []) {
        const v = ch.value || {};
        const names = Object.fromEntries((v.contacts || []).map(c => [c.wa_id, c.profile?.name]));
        for (const m of v.messages || []) {
          const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? (m.type ? `[${m.type} recebido]` : "");
          await incoming("whatsapp", m.from, names[m.from] || m.from, text, m.id);
        }
      }
    } else if (body.object === "instagram" || body.object === "page") {
      for (const entry of body.entry || []) for (const ev of entry.messaging || []) {
        if (!ev.message || ev.message.is_echo) continue;
        const text = ev.message.text || (ev.message.attachments?.length ? "[anexo recebido]" : "");
        await incoming("instagram", ev.sender.id, ev.sender.id, text, ev.message.mid);
      }
    }
  }
  const convId = (channel, contact) => channel + ":" + contact;
  const convSummary = (c) => ({ id: c.id, channel: c.channel, contact: c.contact, name: c.name, human: !!c.human, unread: c.unread || 0, last: c.messages[c.messages.length - 1] || null });
  async function incoming(channel, contact, name, text, mid) {
    const id = convId(channel, contact);
    const isNew = !conv[id];
    const c = conv[id] ||= { id, channel, contact, name, messages: [], human: false, unread: 0 };
    // Instagram sends only an opaque sender id; look up the profile name once for the inbox.
    if (isNew && channel === "instagram" && B.igPageToken) {
      try { const r = await fetchT(`${GRAPH}/${encodeURIComponent(contact)}?fields=name,username&access_token=${encodeURIComponent(B.igPageToken)}`, {}, 15000); const j = await r.json(); if (j.username || j.name) name = j.name ? `${j.name} (@${j.username || ""})` : "@" + j.username; } catch {}
    }
    if (mid && c.messages.some(m => m.mid === mid)) return;   // Meta can redeliver; ignore duplicates.
    c.name = name || c.name;
    c.messages.push({ from: "cliente", text, at: Date.now(), mid }); c.unread = (c.unread || 0) + 1;
    if (c.messages.length > 300) c.messages.splice(0, c.messages.length - 300);
    saveConv(); broadcast({ type: "inbox", conv: convSummary(c) });
    if (c.human || !B.autoReply) return;
    const words = String(B.handoffWords || "").split(",").map(w => w.trim().toLowerCase()).filter(Boolean);
    if (words.some(w => text.toLowerCase().includes(w))) { await handoff(c, "O cliente pediu um atendente."); return; }

    const cleanContact = String(contact || "").replace(/\D/g, "");
    const cleanOwner = String(B.waOwner || "").replace(/\D/g, "");
    const _normBr = (v) => String(v || "").replace(/\D/g, "").replace(/^55(\d{2})9(\d{8})$/, "55$1$2");
    const isOwner = channel === "whatsapp" && Boolean(cleanOwner && cleanContact && (cleanContact === cleanOwner || _normBr(cleanContact) === _normBr(cleanOwner)));
    const isPcCommand = isOwner && (
      /planilha|download|arquivo|excel|computador|pc|leia|ler|acesse|acessar|buscar|relat[oó]rio|faturamento|resumo|vendas|financeiro|aba|\.xlsx|\.csv|\.xls/i.test(text)
      || c.messages.some(m => m.from === "cliente" && /planilha|download|arquivo|excel/i.test(m.text))
    );

    let reply;
    try {
      if (isOwner) {
        reply = await ownerAgentReply(c);
      } else {
        reply = await businessReply(c);
      }
    } catch (e) { c.messages.push({ from: "sistema", text: "A IA não respondeu: " + e.message, at: Date.now() }); saveConv(); broadcast({ type: "inbox", conv: convSummary(c) }); return; }
    if (/\[\[HUMANO\]\]/.test(reply)) { await handoff(c, "A IA passou para um humano."); return; }
    // Arquivos que o agente indicou (ARQUIVO: C:\...\print.png) vão como anexo no WhatsApp.
    const files = isOwner ? [...String(reply).matchAll(/ARQUIVO:\s*([^\r\n]+)/gi)].map(m => m[1].trim().replace(/^["'`]|["'`.]$/g, "")).filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } }) : [];
    const textOut = String(reply).replace(/^.*ARQUIVO:\s*[^\r\n]+$/gim, "").trim();
    if (textOut) await sendOut(c, textOut, "agente");
    for (const f of files.slice(0, 5)) { try { await sendFile(c, f); } catch (e) { c.messages.push({ from: "sistema", text: "Não consegui enviar o arquivo " + path.basename(f) + ": " + e.message, at: Date.now() }); saveConv(); } }
  }

  // ---- Dono do sistema falando pelo WhatsApp: vai para o AGENTE COMPLETO (motor), com as ferramentas de verdade
  // (arquivos, comandos, navegador com o Chrome do dono, controle da tela). Nada de resposta "de cabeça".
  const OWNER_KEY = "agent:main:dashboard:whatsapp-dono";
  const OWNER_RULES = `[Mensagem do DONO do sistema pelo WhatsApp. Responda pelo WhatsApp: curto, em português do Brasil, sem markdown pesado.]
Você é o agente da ${(brand && brand.appName ? brand.appName() : "") || "Central de Agentes"} com acesso a este computador Windows do dono. Para fazer o que ele pedir, USE AS SUAS FERRAMENTAS: comandos/PowerShell, ler e escrever arquivos, o navegador (perfil "chrome" = o Chrome do dono, com as contas dele), controle da tela (clicar, digitar, capturar a tela).
REGRAS QUE NÃO PODEM SER QUEBRADAS:
1. Nunca diga que fez algo que não fez. Só diga "salvei", "abri", "enviei" depois que a ferramenta confirmou.
2. Só cite arquivos, pastas, números e valores que você realmente viu com uma ferramenta nesta tarefa. Não invente listas, totais ou nomes de arquivo.
3. Pastas do Windows: Área de trabalho = %USERPROFILE%\\Desktop (ou OneDrive\\Área de Trabalho), Downloads = %USERPROFILE%\\Downloads, Imagens = %USERPROFILE%\\Pictures (ou OneDrive\\Imagens), OneDrive = %USERPROFILE%\\OneDrive. Confira com um comando antes de responder.
4. Se pedirem um print/captura de tela, capture a tela, salve como PNG e escreva no fim da resposta: ARQUIVO: <caminho completo do PNG>. Do mesmo jeito para qualquer arquivo que deva ir para o WhatsApp (planilha, PDF): ARQUIVO: <caminho completo>.
5. Se não conseguir (programa fechado, login pedido, erro), diga exatamente o que aconteceu e o que falta. Nunca cite OpenClaw, nomes de IA ou comandos técnicos.
6. Ao terminar no navegador, feche as abas que você abriu. Não use tabelas na resposta.

Pedido do dono:
`;
  async function ownerAgentReply(c) {
    const text = c.messages.filter(m => m.from === "cliente").slice(-1)[0]?.text || "";
    // Agente novo da Central (quando ligado): atende o dono direto, sem o motor antigo.
    const novo = agenteNovo();
    if (novo) {
      const ack = setTimeout(() => { sendOut(c, "⏳ Recebi. Estou fazendo isso no seu computador, já te respondo.", "agente").catch(() => {}); }, 12000);
      try { return await novo.conversar({ sessao: "caixa-dono", texto: OWNER_RULES + text, aprovar: async () => false }); }
      catch (e) { c.messages.push({ from: "sistema", text: "O agente não respondeu (" + e.message + "). Usei a resposta simples.", at: Date.now() }); saveConv(); }
      finally { clearTimeout(ack); }
    }
    else if (typeof ocReq === "function" && typeof ocState === "function" && ocState() === "connected") {
      try { return await ownerViaAgent(c, text); }
      catch (e) { c.messages.push({ from: "sistema", text: "O agente completo não respondeu (" + e.message + "). Usei a resposta simples.", at: Date.now() }); saveConv(); }
    }
    return ownerFallback(c, text);
  }
  function ocMsgText(m) {
    const cc = m?.content ?? m?.text ?? "";
    const t = typeof cc === "string" ? cc : Array.isArray(cc) ? cc.map(b => typeof b === "string" ? b : (b && (b.type === "text" || b.type === "output_text") ? b.text || "" : "")).join("") : "";
    return String(t).replace(/OpenClaw/gi, (brand && brand.appName ? brand.appName() : "") || "Central de Agentes").trim();
  }
  async function ownerViaAgent(c, text) {
    // Espera o fim da tarefa pelos eventos do motor (estado "final"); se não vierem, consulta o histórico.
    let done = false, lastErr = "";
    const off = typeof ocOn === "function" ? ocOn((ev, p) => {
      if (ev !== "chat") return; const key = p?.sessionKey || p?.request?.sessionKey; if (key && key !== OWNER_KEY) return;
      if (["final", "aborted", "error"].includes(p?.state)) { done = true; if (p.state !== "final") lastErr = p.errorMessage || p.state; }
    }) : null;
    // Avisa logo que recebeu, se a tarefa demorar.
    const ack = setTimeout(() => { sendOut(c, "⏳ Recebi. Estou fazendo isso no seu computador, já te respondo.", "agente").catch(() => {}); }, 12000);
    const started = Date.now();
    try {
      await ocReq("chat.send", { sessionKey: OWNER_KEY, message: OWNER_RULES + text, idempotencyKey: crypto.randomUUID() }, 60000);
      const limit = started + 8 * 60000; let stableTx = "", stableN = 0;
      while (Date.now() < limit) {
        await new Promise(r => setTimeout(r, done ? 800 : 4000));
        const h = await ocReq("chat.history", { sessionKey: OWNER_KEY, limit: 16 }, 30000).catch(() => null);
        const msgs = Array.isArray(h) ? h : (h?.messages || []);
        // A resposta é o último texto do assistente DEPOIS da última mensagem do dono.
        let tx = "";
        for (let i = msgs.length - 1; i >= 0; i--) { const m = msgs[i]; if (m.role === "user") break; if (m.role === "assistant") { const t = ocMsgText(m); if (t) { tx = t; break; } } }
        if (done && tx) return tx;
        if (done && !tx) { if (lastErr) throw new Error(lastErr); if (++stableN > 3) throw new Error("terminou sem resposta"); continue; }
        // Sem eventos: considera pronto quando o texto para de mudar por ~12s.
        if (!off && tx) { if (tx === stableTx) { if (++stableN >= 3) return tx; } else { stableTx = tx; stableN = 0; } }
      }
      throw new Error("a tarefa passou de 8 minutos");
    } finally { clearTimeout(ack); off?.(); }
  }
  // Resposta simples (sem o motor): só pesquisa na internet e planilhas lidas de verdade. Nunca finge ações.
  async function ownerFallback(c, text) {
    const recentQueries = c.messages.filter(m => m.from === "cliente").slice(-3).map(m => m.text).join(" ");
    
    // 1. Pesquisa na Web em Tempo Real quando solicitado
    const isWebSearch = /not[ií]cia|pol[ií]tica|presidente|governo|web|pesquis|busca|pesquise|procure|cota[çc]|d[oó]lar|tempo|clima|not[ií]cias|quem [eé]|quem foi|o que [eé]|o que aconteceu|hoje|atual|google|internet|naveg/i.test(text);
    let webContext = "";
    let results = [];
    if (isWebSearch && typeof search === "function") {
      try {
        const cleanQuery = text.replace(/me traga|por favor|o resumo da|o resumo de|resumo de|resumo da|pesquise sobre|pesquise|procure|notícias sobre|noticia sobre|sobre/gi, "").trim();
        results = await search(cleanQuery || text);
        if (results && results.length) {
          webContext += "Resultados da pesquisa na web em tempo real:\n";
          for (const item of results.slice(0, 4)) {
            webContext += `- ${item.titulo}: ${item.url}\n`;
          }
          if (typeof readPage === "function" && results[0]?.url) {
            try {
              const pData = await readPage(results[0].url);
              if (pData?.texto) {
                webContext += `\nConteúdo da notícia mais relevante (${pData.titulo}):\n${pData.texto.slice(0, 4000)}\n`;
              }
            } catch {}
          }
        }
      } catch (we) {
        webContext += `(Erro na busca: ${we.message})\n`;
      }
    }

    // 2. Consulta de Planilhas e Arquivos do PC
    let downloadsContext = "";
    try {
      const searchDirs = [
        path.join(os.homedir(), "Downloads"),
        path.join(os.homedir(), "Downloads", "Rotina_Pendencias_Faturamento", "rotina", "SAIDA")
      ];
      const files = [];
      for (const dPath of searchDirs) {
        if (!fs.existsSync(dPath)) continue;
        for (const f of fs.readdirSync(dPath)) {
          if (/\.(xlsx|xls|csv)$/i.test(f)) {
            try {
              const st = fs.statSync(path.join(dPath, f));
              files.push({ name: f, fullPath: path.join(dPath, f), size: st.size, mtime: st.mtimeMs });
            } catch {}
          }
        }
      }
      files.sort((a, b) => b.mtime - a.mtime);
      const spreadsheets = files.slice(0, 15);

      if (spreadsheets.length && !isWebSearch) {
        downloadsContext += `Planilhas recentes encontradas no PC:\n`;
        for (const s of spreadsheets) {
          downloadsContext += `- ${s.name} (${Math.round(s.size / 1024)} KB)\n`;
        }

        const isFranquia = /franquia|cobran[çc]a|motivo|coleta/i.test(recentQueries);
        const words = recentQueries.toLowerCase().replace(/[^a-z0-9_]/g, " ").split(/\s+/).filter(w => w.length >= 3);
        let target = spreadsheets.find(s => {
          const clean = s.name.toLowerCase();
          return words.filter(w => clean.includes(w)).length >= 2;
        });
        if (!target) {
          target = spreadsheets.find(s => {
            const clean = s.name.toLowerCase();
            return words.some(w => clean.includes(w));
          });
        }
        target ||= spreadsheets[0];

        const sheetMatch = recentQueries.match(/aba\s+([a-zA-Z0-9_\u00C0-\u00FF\s]+?)(?:\s+da|\s+de|\?|$)/i);
        let requestedSheet = sheetMatch ? sheetMatch[1].trim() : "";
        if (isFranquia && !requestedSheet) requestedSheet = "Cobrar_Franquia_Sem_Peso";

        if (target) {
          const targetPath = target.fullPath;
          downloadsContext += `\nDados extraídos da planilha "${target.name}":\n`;
          try {
            const res = lerPlanilhaTexto(targetPath, requestedSheet);   // Node puro: funciona sem Python no PC do cliente
            if (res) downloadsContext += res + "\n";
          } catch (pe) {
            downloadsContext += `(Erro ao analisar a planilha: ${pe.message})\n`;
          }
        }
      }
    } catch (e) {
      downloadsContext = `Erro ao ler arquivos: ${e.message}`;
    }

    // 3. Ações no Computador (Abrir Navegador / Bloco de Notas)
    let pcActionNotice = "";
    if (/abra o navegador|abrir o navegador|abra o chrome|abrir o chrome|abra a p[aá]gina|abrir a p[aá]gina/i.test(text)) {
      try {
        const u = (results && results[0]?.url) ? results[0].url : "https://www.google.com";
        spawn("cmd.exe", ["/c", "start", u], { detached: true, stdio: "ignore" }).unref();
        pcActionNotice += `\n[Ação executada no PC: O navegador foi aberto na página: ${u}]\n`;
      } catch {}
    }
    if (/bloco de notas|notepad|salve no bloco|salve em bloco|salva no bloco/i.test(text)) {
      try {
        const targetFile = path.join(os.homedir(), "Downloads", "Resumo_Politica.txt");
        const outText = `RESUMO - CENTRAL DE AGENTES\nData: ${new Date().toLocaleString("pt-BR")}\n\n${webContext || text}`;
        fs.writeFileSync(targetFile, outText, "utf8");
        spawn("notepad.exe", [targetFile], { detached: true, stdio: "ignore" }).unref();
        pcActionNotice += `\n[Ação executada no PC: O arquivo "Downloads\\\\Resumo_Politica.txt" foi criado e aberto no Bloco de Notas]\n`;
      } catch {}
    }

    const sys = `Você é o Agente Autônomo da Central de Agentes atendendo o PROPRIETÁRIO/ADMINISTRADOR do computador diretamente pelo WhatsApp.
O agente completo (com controle do computador) está DESLIGADO agora. Você só tem o que está abaixo: resultados de pesquisa e dados de planilhas que foram lidos de verdade.
NUNCA diga que salvou, abriu, enviou, verificou ou listou algo que não aparece abaixo. Se o pedido exige mexer no computador (salvar arquivo, abrir programa, ler e-mail, tirar print, ver pastas), responda que o agente completo está desligado e peça para abrir a Central no computador.

${webContext ? `## DADOS PESQUISADOS NA INTERNET EM TEMPO REAL:\n${webContext}\n` : ""}
${downloadsContext ? `## ARQUIVOS E PLANILHAS DO COMPUTADOR:\n${downloadsContext}\n` : ""}
${pcActionNotice ? `## AÇÕES EXECUTADAS NO PC EM TEMPO REAL:\n${pcActionNotice}\n(Confirme para o usuário que a janela foi aberta na tela do computador dele)\n` : ""}

Regras Obrigatórias:
1. Responda em português do Brasil de forma executiva, clara, organizada e direta.
2. Se o usuário perguntou sobre notícias, política ou fatos do dia, use os dados da pesquisa em tempo real acima para entregar um resumo claro, factual, com fontes e datas.
3. Se o usuário perguntou sobre planilhas, faturamento, coletas, pendências ou franquias, explique a regra de negócio com precisão e apresente os números, valores e clientes de forma clara.
4. NUNCA mencione frotas, caminhões, pneus ou ANTT a menos que o usuário pergunte especificamente sobre isso.
5. Só cite números e nomes de arquivo que estejam nos dados acima. Não invente.`;

    const hist = c.messages.filter(m => m.from !== "sistema").slice(-6).map(m => ({ role: m.from === "cliente" ? "user" : "assistant", content: m.text }));
    while (hist.length && hist[0].role !== "user") hist.shift();
    const msgs = [{ role: "system", content: sys }, ...hist];
    const r = await chat({ messages: msgs, provider: "auto" });
    return String(r.message.content || "").trim();
  }

  async function businessReply(c) {
    const userQuery = c.messages.filter(m => m.from === "cliente").slice(-3).map(m => m.text).join(" ");
    const docsContext = knowledge.buildPromptContext(userQuery);
    const knowledgeBlock = docsContext
      ? `Base de Conhecimento e Documentos Oficiais da empresa (use estritamente estas informações para preços, catálogos, serviços, regras e horários):\n${docsContext}\n\n${B.about ? `Informações adicionais da empresa:\n${B.about}` : ""}`
      : `Informações da empresa (use só isto; não invente preços, prazos ou políticas):\n${B.about || "(sem informações cadastradas)"}`;

    const sys = `Você é o atendente virtual da empresa "${B.name || "empresa"}", respondendo clientes pelo ${(c.channel === "whatsapp" ? "WhatsApp" : c.channel === "telegram" ? "Telegram" : "Instagram")}.
${knowledgeBlock}
Horário de atendimento humano: ${B.hours || "não informado"}.
Regras: responda em português do Brasil, curto e cordial, como numa conversa de chat. Fale apenas sobre assuntos da empresa e do atendimento; para outros assuntos, diga com educação que só pode ajudar com a empresa. Você NÃO tem acesso a arquivos, planilhas ou pastas do computador do dono. Se o cliente perguntar sobre arquivos da máquina, diga educadamente que você é o assistente virtual da empresa e só pode ajudar com o atendimento comercial. Se o cliente pedir algo que você não sabe, uma negociação, reclamação séria, ou falar com uma pessoa, responda exatamente [[HUMANO]].`;
    const hist = c.messages.filter(m => m.from !== "sistema").slice(-14).map(m => ({ role: m.from === "cliente" ? "user" : "assistant", content: m.text }));
    while (hist.length && hist[0].role !== "user") hist.shift();
    const msgs = [{ role: "system", content: sys }, ...hist];
    const r = await chat({ messages: msgs, provider: "auto" });
    return String(r.message.content || "").trim();
  }
  async function handoff(c, why) {
    c.human = true;
    c.messages.push({ from: "sistema", text: why + " O robô ficou pausado nesta conversa.", at: Date.now() });
    saveConv(); broadcast({ type: "inbox", conv: convSummary(c), alert: `${c.name} precisa de atendimento humano (${(c.channel === "whatsapp" ? "WhatsApp" : c.channel === "telegram" ? "Telegram" : "Instagram")})` });
    const msg = B.hours ? `Vou chamar uma pessoa da equipe para te atender. Nosso horário é ${B.hours}.` : "Vou chamar uma pessoa da equipe para te atender. Aguarde um pouco, por favor.";
    await sendOut(c, msg, "agente").catch(() => {});
  }
  // Envia um arquivo do computador pelo WhatsApp oficial (imagem aparece como foto; o resto como documento).
  async function sendFile(c, file) {
    if (c.channel !== "whatsapp") throw new Error("anexo só pelo WhatsApp");
    if (!B.waToken || !B.waPhoneNumberId) throw new Error("WhatsApp oficial não configurado");
    const ext = path.extname(file).toLowerCase();
    const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".pdf": "application/pdf", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xls": "application/vnd.ms-excel", ".csv": "text/csv", ".txt": "text/plain", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
    const mime = MIME[ext]; if (!mime) throw new Error("tipo de arquivo não suportado");
    const buf = fs.readFileSync(file); if (buf.length > 15 * 1024 * 1024) throw new Error("arquivo maior que 15 MB");
    const fd = new FormData(); fd.append("messaging_product", "whatsapp"); fd.append("type", mime); fd.append("file", new Blob([buf], { type: mime }), path.basename(file));
    const up = await fetchT(`${GRAPH}/${B.waPhoneNumberId}/media`, { method: "POST", headers: { authorization: "Bearer " + B.waToken }, body: fd }, 60000);
    const uj = await up.json().catch(() => ({})); if (!up.ok || !uj.id) throw new Error(uj.error?.message || "falha no upload");
    const isImg = mime.startsWith("image/");
    const body = { messaging_product: "whatsapp", to: c.contact, type: isImg ? "image" : "document", [isImg ? "image" : "document"]: isImg ? { id: uj.id } : { id: uj.id, filename: path.basename(file) } };
    const r = await fetchT(`${GRAPH}/${B.waPhoneNumberId}/messages`, { method: "POST", headers: { authorization: "Bearer " + B.waToken, "content-type": "application/json" }, body: JSON.stringify(body) }, 30000);
    const j = await r.json().catch(() => ({})); if (!r.ok || j.error) throw new Error(j.error?.message || "falha ao enviar");
    c.messages.push({ from: "agente", text: "📎 " + path.basename(file), at: Date.now() }); saveConv(); broadcast({ type: "inbox", conv: convSummary(c) });
  }
  async function sendOut(c, text, from) {
    let r;
    if (c.channel === "telegram") {
      // Telegram: sai pelo bot da Central (canal próprio).
      let erro = "";
      try { if (!telegramEnviar) throw new Error("Telegram não configurado"); await telegramEnviar(c.contact, text); } catch (e) { erro = e.message || "falha ao enviar"; }
      c.messages.push({ from, text, at: Date.now(), failed: erro || undefined });
      saveConv(); broadcast({ type: "inbox", conv: convSummary(c) });
      if (erro) throw new Error(erro);
      return;
    }
    if (c.channel === "whatsapp") {
      if (!B.waToken || !B.waPhoneNumberId) throw new Error("WhatsApp oficial não configurado");
      r = await fetchT(`${GRAPH}/${B.waPhoneNumberId}/messages`, { method: "POST", headers: { authorization: "Bearer " + B.waToken, "content-type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", to: c.contact, type: "text", text: { body: text.slice(0, 4000) } }) }, 30000);
    } else {
      if (!B.igPageToken) throw new Error("Instagram não configurado");
      r = await fetchT(`${GRAPH}/me/messages?access_token=${encodeURIComponent(B.igPageToken)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ recipient: { id: c.contact }, message: { text: text.slice(0, 1000) } }) }, 30000);
    }
    const j = await r.json().catch(() => ({}));
    const ok = r.ok && !j.error;
    c.messages.push({ from, text, at: Date.now(), failed: ok ? undefined : (j.error?.message || "falha ao enviar") });
    saveConv(); broadcast({ type: "inbox", conv: convSummary(c) });
    if (!ok) throw new Error(j.error?.message || "falha ao enviar");
  }

  // --- Tunnel (Cloudflare quick tunnel, no account): gives the webhook a public HTTPS address.
  function cloudflaredPath() {
    const bin = path.join(dir, "motor", "bin");
    return path.join(bin, process.platform === "win32" ? "cloudflared.exe" : "cloudflared");
  }
  async function ensureCloudflared() {
    const p = cloudflaredPath();
    if (fs.existsSync(p)) return p;
    const arch = process.arch === "arm64" ? "arm64" : "amd64";
    const asset = process.platform === "win32" ? `cloudflared-windows-${arch}.exe` : process.platform === "darwin" ? `cloudflared-darwin-${arch}.tgz` : `cloudflared-linux-${arch}`;
    if (asset.endsWith(".tgz")) throw new Error("No Mac, instale o cloudflared (brew install cloudflared) e tente de novo.");
    T.state = "downloading"; T.detail = "Baixando o conector de internet…"; broadcast({ type: "business", ...pub() });
    const r = await fetchT(`https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`, { redirect: "follow" }, 300000);
    if (!r.ok) throw new Error("Não consegui baixar o conector (" + r.status + ")");
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, Buffer.from(await r.arrayBuffer()), { mode: 0o755 });
    return p;
  }
  async function startTunnel() {
    if (T.proc) return pub();
    let bin;
    try { bin = process.env.CENTRAL_TUNNEL_BIN || await ensureCloudflared(); } catch (e) { T.state = "error"; T.detail = e.message; broadcast({ type: "business", ...pub() }); throw e; }
    T.state = "starting"; T.detail = "Abrindo endereço público…"; broadcast({ type: "business", ...pub() });
    const p = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${WEBHOOK_PORT}`], { windowsHide: true });
    T.proc = p;
    const onData = (d) => {
      const m = String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (m && T.url !== m[0]) { T.url = m[0]; T.state = "on"; T.detail = ""; broadcast({ type: "business", ...pub() }); registerWebhooks().catch(() => {}); }
    };
    p.stdout.on("data", onData); p.stderr.on("data", onData);
    p.on("close", () => { T.proc = null; T.url = ""; T.state = "off"; T.registered = { whatsapp: false, instagram: false }; broadcast({ type: "business", ...pub() }); });
    return pub();
  }
  function stopTunnel() { try { T.proc?.kill(); } catch {} }

  // The quick-tunnel address changes on every start, so the webhook is re-registered each time.
  async function registerWebhooks() {
    const fixedHost = cfg?.remote?.fixed?.host || "";
    const base = fixedHost ? "https://" + fixedHost : T.url;
    if (!base || !B.appId || !B.appSecret) return pub();
    const appToken = `${B.appId}|${B.appSecret}`;
    const reg = async (object, fields) => {
      const form = new URLSearchParams({ object, callback_url: base + "/webhook/meta", verify_token: B.verifyToken, fields, include_values: "true", access_token: appToken });
      const r = await fetchT(`${GRAPH}/${B.appId}/subscriptions`, { method: "POST", body: form }, 30000);
      const j = await r.json().catch(() => ({})); if (!r.ok || j.error) throw new Error(j.error?.message || "falhou");
    };
    const errs = [];
    if (B.waEnabled) {
      try {
        await reg("whatsapp_business_account", "messages");
        if (B.waWabaId && B.waToken) await fetchT(`${GRAPH}/${B.waWabaId}/subscribed_apps`, { method: "POST", headers: { authorization: "Bearer " + B.waToken } }, 30000);
        T.registered.whatsapp = true;
      } catch (e) { T.registered.whatsapp = false; errs.push("WhatsApp: " + e.message); }
    }
    if (B.igEnabled) {
      try {
        await reg("instagram", "messages");
        if (B.igPageId && B.igPageToken) await fetchT(`${GRAPH}/${B.igPageId}/subscribed_apps?subscribed_fields=messages&access_token=${encodeURIComponent(B.igPageToken)}`, { method: "POST" }, 30000);
        T.registered.instagram = true;
      } catch (e) { T.registered.instagram = false; errs.push("Instagram: " + e.message); }
    }
    T.detail = errs.join(" | "); broadcast({ type: "business", ...pub() });
    return pub();
  }
  async function testBusiness() {
    const out = {};
    if (B.waToken && B.waPhoneNumberId) {
      const r = await fetchT(`${GRAPH}/${B.waPhoneNumberId}?fields=display_phone_number,verified_name`, { headers: { authorization: "Bearer " + B.waToken } }, 20000);
      const j = await r.json().catch(() => ({})); out.whatsapp = r.ok && !j.error ? `ok: ${j.verified_name || ""} ${j.display_phone_number || ""}`.trim() : "erro: " + (j.error?.message || r.status);
    }
    if (B.igPageToken) {
      let r = await fetchT(`${GRAPH}/me?fields=name,instagram_business_account&access_token=${encodeURIComponent(B.igPageToken)}`, {}, 20000);
      let j = await r.json().catch(() => ({}));
      if (!r.ok && (j.error?.code === 100 || j.error?.code === 12)) {
        // Tenta como usuário do sistema ou página básica (fields=id,name)
        r = await fetchT(`${GRAPH}/me?fields=id,name&access_token=${encodeURIComponent(B.igPageToken)}`, {}, 20000);
        j = await r.json().catch(() => ({}));
      }
      out.instagram = r.ok && !j.error ? `ok: ${j.name || "Instagram ativo"}${j.instagram_business_account ? " com Instagram vinculado" : ""}` : "erro: " + (j.error?.message || r.status);
    }
    return out;
  }
  const inbox = () => Object.values(conv).map(convSummary).sort((a, b) => (b.last?.at || 0) - (a.last?.at || 0));
  function getConv(id) { const c = conv[id]; if (!c) throw new Error("conversa não encontrada"); c.unread = 0; saveConv(); return c; }
  async function humanReply(id, text) { const c = getConv(id); const t = String(text || "").trim(); if (!t) throw new Error("mensagem vazia"); await sendOut(c, t, "humano"); return convSummary(c); }
  function takeover(id, on) { const c = getConv(id); c.human = !!on; c.messages.push({ from: "sistema", text: on ? "Você assumiu a conversa. O robô está pausado." : "O robô voltou a responder esta conversa.", at: Date.now() }); saveConv(); broadcast({ type: "inbox", conv: convSummary(c) }); return convSummary(c); }

  return {
    personal: { status: personalStatus, waLogin, waWait, waOwner, telegram, remove: removeChannel, approve },
    business: {
      status: pub,
      setConfig,
      startTunnel,
      stopTunnel,
      registerWebhooks,
      test: testBusiness,
      inbox,
      getConv,
      humanReply,
      takeover,
      _incoming: incoming,
      knowledge: {
        list: () => knowledge.listDocs(),
        add: (name, buf, text) => knowledge.addDoc(name, buf, text),
        delete: (name) => knowledge.deleteDoc(name),
        ask: async (query, provider = "auto") => {
          const docsContext = knowledge.buildPromptContext(query, 4500);
          const fullCtx = [
            B.about ? `Resumo da Empresa:\n${B.about}` : "",
            docsContext ? `Documentos Oficiais:\n${docsContext}` : ""
          ].filter(Boolean).join("\n\n");
          const sys = `Você é o assistente inteligente e atendente virtual da empresa "${B.name || "empresa"}".
Base de Conhecimento e Documentos Oficiais:
${fullCtx || "(nenhum documento cadastrado)"}
Regras: responda em português do Brasil de forma clara, prestativa e objetiva com base estritamente nas informações dos documentos.`;
          const r = await chat({ messages: [{ role: "system", content: sys }, { role: "user", content: query }], provider: provider || "auto", fastLocal: true });
          return { answer: String(r.message.content || "").trim(), provider: r.provider, model: r.model, docsContext };
        }
      }
    },
    ensureCloudflared,
    shutdown: () => { stopTunnel(); try { hook.close(); } catch {} },
  };
}
