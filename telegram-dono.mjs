// Central de Agentes — TELEGRAM PRÓPRIO (canal do dono).
// Usa o bot que já foi cadastrado na Central e a API oficial de bots do Telegram, sem o motor antigo.
// Só atende quem confirmou o código de pareamento mostrado na Central. Pedidos de autorização: SIM/NÃO.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { carregarComponente } from "./componentes.mjs";

const RE_SIM = /^\s*(👍|✅|sim|s|pode|ok|okay|autorizo|autorizado|pode enviar|pode mandar|manda|envia|confirmo|confirmado|permitir|pode sim)[\s.!]*$/i;
const RE_NAO = /^\s*(👎|❌|n[ãa]o|cancela|cancelar|recusa|recusar|negar|n[ãa]o pode|para)[\s.!]*$/i;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

export function criarTelegramDono({ DATA, MOTOR_DIR, motor, vozAtual, transcreverAudio = null, clientes = () => null, log = () => {} }) {
  const BASE = path.join(DATA, "dados", "telegram-dono");
  const ARQ = path.join(BASE, "estado.json");
  const CFG_OC = path.join(MOTOR_DIR, "casa", ".central", "central.json");
  fs.mkdirSync(path.join(BASE, "recebidos"), { recursive: true });
  let E = { donos: [], offset: 0, codigo: "" };
  try { E = { ...E, ...JSON.parse(fs.readFileSync(ARQ, "utf8")) }; } catch {}
  if (!E.codigo) E.codigo = String(crypto.randomInt(100000, 999999));
  const salvar = () => { try { fs.writeFileSync(ARQ, JSON.stringify(E, null, 1)); } catch {} };
  salvar();
  const S = { ligado: false, rodando: false, bot: "", erro: "", local: new Map(), ctrl: null };

  // O token fica guardado onde a Central já guardava; nunca é mostrado.
  function lerOc() { try { return JSON.parse(fs.readFileSync(CFG_OC, "utf8")); } catch { return null; } }
  const token = () => String(lerOc()?.channels?.telegram?.botToken || "");
  // Evita os dois atendendo o mesmo bot ao mesmo tempo: desliga o atendimento antigo enquanto este estiver ligado.
  function atendimentoAntigo(ligar) {
    const c = lerOc(); if (!c?.channels?.telegram) return;
    if ((c.channels.telegram.enabled !== false) === ligar) return;
    c.channels.telegram.enabled = ligar;
    try { fs.writeFileSync(CFG_OC, JSON.stringify(c, null, 2)); } catch (e) { log("Telegram próprio: não consegui ajustar o atendimento antigo: " + e.message); }
  }

  async function api(metodo, corpo, ms = 40000) {
    const t = token(); if (!t) throw new Error("Nenhum bot do Telegram cadastrado.");
    const r = await fetch(`https://api.telegram.org/bot${t}/${metodo}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corpo || {}), signal: AbortSignal.any([AbortSignal.timeout(ms), ...(S.ctrl ? [S.ctrl.signal] : [])]) });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.description || ("Telegram respondeu " + r.status));
    return j.result;
  }
  async function enviarArquivo(chat, metodo, campo, arquivo, legenda = "") {
    const fd = new FormData(); fd.set("chat_id", String(chat)); if (legenda) fd.set("caption", legenda.slice(0, 1000));
    fd.set(campo, new Blob([fs.readFileSync(arquivo)]), path.basename(arquivo));
    const r = await fetch(`https://api.telegram.org/bot${token()}/${metodo}`, { method: "POST", body: fd, signal: AbortSignal.timeout(120000) });
    const j = await r.json().catch(() => ({})); if (!j.ok) throw new Error(j.description || "falha ao enviar arquivo");
  }
  async function enviarTexto(chat, texto) {
    const partes = String(texto || "").match(/[\s\S]{1,3900}/g) || [];
    for (const p of partes) {
      try { await api("sendMessage", { chat_id: chat, text: md(p), parse_mode: "HTML", link_preview_options: { is_disabled: true } }); }
      catch { await api("sendMessage", { chat_id: chat, text: p }); } // se a formatação falhar, manda sem formatação
    }
  }
  const html = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const md = (t) => html(String(t)).replace(/```[a-z]*\n?([\s\S]*?)```/g, "<pre>$1</pre>").replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/^#{1,6}\s*(.+)$/gm, "<b>$1</b>");

  async function transcrever(arquivo) {
    if (transcreverAudio) { try { const t = await transcreverAudio(arquivo); if (t) return t; } catch (e) { log("Telegram próprio: transcrição: " + e.message); } }
    return new Promise((resolve) => {
      const script = path.join(MOTOR_DIR, "casa", ".central", "workspace", "ferramentas", "transcrever-audio.mjs");
      if (!fs.existsSync(script)) return resolve("");
      let out = ""; const c = spawn(process.execPath, [script, arquivo, CFG_OC], { windowsHide: true });
      const t = setTimeout(() => { try { c.kill(); } catch {} resolve(out.trim()); }, 120000);
      c.stdout.on("data", (d) => out += d); c.on("close", () => { clearTimeout(t); resolve(out.trim()); }); c.on("error", () => { clearTimeout(t); resolve(""); });
    });
  }
  async function falar(chat, texto) {
    try {
      const v = vozAtual?.() || { voz: "pt-BR-FranciscaNeural", pitch: "+0Hz", rate: "+0%" };
      const t = String(texto || "").replace(/```[\s\S]*?```/g, " ").replace(/https?:\/\/\S+/g, "o link").replace(/[*_#`>|]/g, "").replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 2500);
      if (!t) return;
      const { EdgeTTS } = await carregarComponente(DATA, "node-edge-tts");
      const f = path.join(BASE, "voz-" + Date.now() + ".mp3");
      await new EdgeTTS({ voice: v.voz, lang: "pt-BR", outputFormat: "audio-24khz-48kbitrate-mono-mp3", pitch: v.pitch, rate: v.rate, timeout: 90000 }).ttsPromise(t, f);
      await enviarArquivo(chat, "sendAudio", "audio", f); try { fs.rmSync(f, { force: true }); } catch {}
    } catch (e) { log("Telegram próprio: voz falhou: " + (e?.message || e)); }
  }
  async function baixar(fileId, nome) {
    const f = await api("getFile", { file_id: fileId });
    const r = await fetch(`https://api.telegram.org/file/bot${token()}/${f.file_path}`, { signal: AbortSignal.timeout(120000) });
    const destino = path.join(BASE, "recebidos", `${Date.now()}-${(nome || path.basename(f.file_path)).replace(/[\\/:*?"<>|]/g, "_")}`);
    fs.writeFileSync(destino, Buffer.from(await r.arrayBuffer())); return destino;
  }

  async function tratar(msg) {
    const chat = msg.chat?.id; if (!chat || msg.chat.type !== "private") return;
    const dono = E.donos.includes(chat);
    const textoBruto = String(msg.text || msg.caption || "").trim();
    if (!dono) {
      if (textoBruto.replace(/\D/g, "") === E.codigo) {
        E.donos.push(chat); E.codigo = String(crypto.randomInt(100000, 999999)); salvar();
        await enviarTexto(chat, "✅ Pronto! Este Telegram agora fala direto com o seu agente.");
        return;
      }
      // Atendimento de clientes ligado: a mensagem vai para a Caixa de entrada e o robô da empresa responde.
      const cli = clientes();
      if (cli) {
        const nome = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ") || (msg.from?.username ? "@" + msg.from.username : "Cliente");
        let texto = textoBruto;
        if (!texto && (msg.voice || msg.audio)) { try { const f = await baixar((msg.voice || msg.audio).file_id, "audio.ogg"); texto = await transcrever(f); try { fs.rmSync(f, { force: true }); } catch {} } catch {} if (texto) texto = "🎤 " + texto; }
        if (!texto && (msg.photo || msg.document || msg.video)) texto = msg.photo ? "[imagem]" : msg.video ? "[vídeo]" : "[documento] " + (msg.document?.file_name || "");
        if (texto) cli({ chat: String(chat), nome: nome + (msg.from?.username ? " (@" + msg.from.username + ")" : ""), texto, mid: "tg-" + msg.message_id });
      } else await enviarTexto(chat, "Olá! Este assistente é particular. Se você é o dono, envie aqui o código que aparece na Central (Canais → Telegram).");
      return;
    }
    // resposta a um pedido de autorização
    const pend = S.local.get(chat);
    if (pend && textoBruto && (RE_SIM.test(textoBruto) || RE_NAO.test(textoBruto))) {
      S.local.delete(chat); const sim = RE_SIM.test(textoBruto); pend(sim);
      await enviarTexto(chat, sim ? "✅ Autorizado. Continuando…" : "❌ Cancelado."); return;
    }
    let texto = textoBruto, audio = false;
    const voz = msg.voice || msg.audio;
    if (voz) {
      const f = await baixar(voz.file_id, msg.audio?.file_name || "audio.ogg"); texto = await transcrever(f); audio = true; try { fs.rmSync(f, { force: true }); } catch {}
      if (!texto) { await enviarTexto(chat, "Não consegui entender o áudio. Pode mandar de novo ou escrever?"); return; }
      texto = "[Mensagem de voz do dono pelo Telegram, já transcrita. Responda em texto; a Central transforma em voz sozinha.]\n" + texto;
    }
    const anexo = msg.document || (msg.photo && msg.photo[msg.photo.length - 1]) || msg.video;
    if (anexo) { const f = await baixar(anexo.file_id, msg.document?.file_name || (msg.photo ? "foto.jpg" : "video.mp4")); texto = `[O dono enviou um arquivo pelo Telegram, salvo em: ${f}]` + (textoBruto ? "\n" + textoBruto : ""); }
    if (!texto) return;
    const m = motor(); if (!m) { await enviarTexto(chat, "⚠️ O agente não está disponível agora."); return; }
    const dig = setInterval(() => api("sendChatAction", { chat_id: chat, action: "typing" }, 10000).catch(() => {}), 5000);
    api("sendChatAction", { chat_id: chat, action: "typing" }, 10000).catch(() => {});
    let planoEnviado = false;
    try {
      const resp = await m.conversar({
        sessao: "telegram-dono", texto,
        aprovar: (desc) => new Promise((resolve) => { S.local.set(chat, resolve); enviarTexto(chat, `🛡️ Preciso da sua autorização\n\n${desc}\n\nResponda SIM para autorizar ou NÃO para cancelar.`).catch(() => {}); setTimeout(() => { if (S.local.get(chat) === resolve) { S.local.delete(chat); resolve(false); } }, 10 * 60000); }),
        aoProgresso: (t) => { if (!planoEnviado) { planoEnviado = true; enviarTexto(chat, t).catch(() => {}); } },
        enviarArquivo: async (f, legenda) => { await enviarArquivo(chat, /\.(png|jpe?g|webp)$/i.test(f) ? "sendPhoto" : "sendDocument", /\.(png|jpe?g|webp)$/i.test(f) ? "photo" : "document", f, legenda); return "Arquivo enviado ao dono pelo Telegram."; },
      });
      clearInterval(dig); await enviarTexto(chat, resp); if (audio) falar(chat, resp);
    } catch (e) { clearInterval(dig); await enviarTexto(chat, "⚠️ Não consegui terminar: " + (e.message || e)).catch(() => {}); }
  }

  async function laco() {
    if (S.rodando) return; S.rodando = true; let falhas = 0;
    while (S.ligado) {
      try {
        if (!S.bot) { const me = await api("getMe", {}, 15000); S.bot = me.username || ""; S.erro = ""; }
        const ups = await api("getUpdates", { offset: E.offset, timeout: 25, allowed_updates: ["message"] }, 40000);
        falhas = 0; S.erro = "";
        for (const u of ups) { E.offset = u.update_id + 1; salvar(); if (u.message) tratar(u.message).catch((e) => log("Telegram próprio: " + e.message)); }
      } catch (e) {
        if (!S.ligado) break;
        falhas++; S.erro = /Conflict/i.test(e.message) ? "O bot ainda está sendo usado pelo atendimento antigo; tentando de novo…" : e.message;
        await espera(Math.min(60000, 2000 * falhas));
      }
    }
    S.rodando = false;
  }

  function ligar(on) {
    S.ligado = !!on;
    if (on) { S.bot = ""; S.erro = ""; atendimentoAntigo(false); S.ctrl = new AbortController(); laco(); log("Telegram próprio ligado"); }
    else { S.ctrl?.abort(); S.ctrl = null; atendimentoAntigo(true); log("Telegram próprio desligado"); }
  }
  function status() { return { ligado: S.ligado, temBot: !!token(), bot: S.bot, pareado: E.donos.length > 0, codigo: E.codigo, erro: S.erro }; }
  function esquecerDonos() { E.donos = []; E.codigo = String(crypto.randomInt(100000, 999999)); salvar(); }
  async function avisarDono(texto, arquivo) {
    if (!S.ligado || !E.donos.length) throw new Error("Telegram próprio desligado ou sem dono pareado.");
    for (const c of E.donos) { if (arquivo && fs.existsSync(arquivo)) await enviarArquivo(c, "sendDocument", "document", arquivo, texto); else await enviarTexto(c, texto); }
  }
  return { ligar, status, esquecerDonos, avisarDono, enviarPara: (chat, texto) => enviarTexto(chat, texto), ehDono: (id) => E.donos.includes(Number(id)) || E.donos.map(String).includes(String(id)) };
}
