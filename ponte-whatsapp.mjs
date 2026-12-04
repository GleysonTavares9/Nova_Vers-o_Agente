// Central de Agentes — ponte entre o canal PRÓPRIO do WhatsApp do dono e o agente.
// Mensagem no "Mensagem para mim" → pedido para o agente → resposta volta no WhatsApp (em voz também, se o dono mandou áudio).
// Pedidos de autorização chegam em português e o dono responde SIM ou NÃO por texto.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { criarWhatsAppDono } from "./whatsapp-dono.mjs";
import { carregarComponente } from "./componentes.mjs";

const RE_SIM = /^\s*(👍|✅|sim|s|pode|ok|okay|autorizo|autorizado|pode enviar|pode mandar|manda|envia|confirmo|confirmado|permitir|pode sim)[\s.!]*$/i;
const RE_NAO = /^\s*(👎|❌|n[ãa]o|cancela|cancelar|recusa|recusar|negar|n[ãa]o pode|para)[\s.!]*$/i;

export function criarPonteWhatsApp({ DATA, MOTOR_DIR, ocReq, ocOn, textoMsg, vozAtual, motorNovo = () => null, transcreverAudio = null, log = () => {} }) {
  const SESSAO = "agent:main:main";
  const P = { janelaAte: 0, audio: false, pendente: null, digitando: null, local: null };
  const wa = criarWhatsAppDono({ DATA, MOTOR_DIR, log, aoReceber });

  async function transcrever(arquivo) {
    if (transcreverAudio) { try { const t = await transcreverAudio(arquivo); if (t) return t; } catch (e) { log("WhatsApp próprio: transcrição: " + e.message); } }
    return new Promise((resolve) => {
      const script = path.join(MOTOR_DIR, "casa", ".central", "workspace", "ferramentas", "transcrever-audio.mjs");
      const cfgOc = path.join(MOTOR_DIR, "casa", ".central", "central.json");
      if (!fs.existsSync(script)) return resolve("");
      let out = "";
      const c = spawn(process.execPath, [script, arquivo, cfgOc], { windowsHide: true, env: { ...process.env } });
      const t = setTimeout(() => { try { c.kill(); } catch {} resolve(out.trim()); }, 120000);
      c.stdout.on("data", (d) => out += d);
      c.on("close", () => { clearTimeout(t); resolve(out.trim()); });
      c.on("error", () => { clearTimeout(t); resolve(""); });
    });
  }
  async function falar(texto) {
    try {
      const v = vozAtual?.() || { voz: "pt-BR-FranciscaNeural", pitch: "+0Hz", rate: "+0%" };
      const t = String(texto || "").replace(/```[\s\S]*?```/g, " ").replace(/https?:\/\/\S+/g, "o link").replace(/[*_#`>|]/g, "").replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 2500);
      if (!t) return;
      const { EdgeTTS } = await carregarComponente(DATA, "node-edge-tts");
      const pasta = path.join(DATA, "dados", "whatsapp-dono", "voz"); fs.mkdirSync(pasta, { recursive: true });
      for (const x of fs.readdirSync(pasta)) { try { fs.rmSync(path.join(pasta, x), { force: true }); } catch {} }
      const f = path.join(pasta, Date.now() + ".mp3");
      await new EdgeTTS({ voice: v.voz, lang: "pt-BR", outputFormat: "audio-24khz-48kbitrate-mono-mp3", pitch: v.pitch, rate: v.rate, timeout: 90000 }).ttsPromise(t, f);
      await wa.enviarAudio(fs.readFileSync(f));
    } catch (e) { log("WhatsApp próprio: voz falhou: " + (e?.message || e)); }
  }
  // Formatação do WhatsApp: *negrito*, sem títulos de markdown.
  const zap = (t) => String(t || "").replace(/\*\*(.+?)\*\*/g, "*$1*").replace(/^#{1,6}\s*(.+)$/gm, "*$1*").replace(/^\s*-{3,}\s*$/gm, "").replace(/`([^`\n]+)`/g, "$1").replace(/\n{3,}/g, "\n\n").trim();
  const pararDigitando = () => { clearInterval(P.digitando); P.digitando = null; wa.digitando(false); };

  async function aoReceber(m) {
    // Resposta a uma autorização pedida pelo motor próprio
    if (m.tipo === "texto" && P.local && (RE_SIM.test(m.texto) || RE_NAO.test(m.texto))) {
      const l = P.local; P.local = null; l.resolve(RE_SIM.test(m.texto)); await wa.enviarTexto(RE_SIM.test(m.texto) ? "✅ Autorizado. Continuando…" : "❌ Cancelado.").catch(() => {}); return;
    }
    // Resposta a um pedido de autorização aberto
    if (m.tipo === "texto" && P.pendente && Date.now() < P.pendente.ate && (RE_SIM.test(m.texto) || RE_NAO.test(m.texto))) {
      const sim = RE_SIM.test(m.texto); const pend = P.pendente; P.pendente = null;
      try {
        await ocReq(pend.kind === "exec" ? "exec.approval.resolve" : "plugin.approval.resolve", { id: pend.id, decision: sim ? "allow-once" : "deny" }, 20000);
        await wa.enviarTexto(sim ? "✅ Autorizado. Continuando…" : "❌ Cancelado.");
      } catch (e) { await wa.enviarTexto("Não consegui registrar sua resposta: " + (e.message || e)); }
      return;
    }
    let texto = m.texto || "", audio = false;
    if (m.tipo === "audio") {
      texto = await transcrever(m.arquivo); audio = true;
      try { fs.rmSync(m.arquivo, { force: true }); } catch {}
      if (!texto) { await wa.enviarTexto("Não consegui entender o áudio. Pode mandar de novo ou escrever?"); return; }
      texto = "[Mensagem de voz do dono pelo WhatsApp, já transcrita. Responda em texto; a Central transforma em voz sozinha.]\n" + texto;
    }
    if (m.tipo === "arquivo") texto = `[O dono enviou um arquivo pelo WhatsApp, salvo em: ${m.arquivo}]` + (m.texto ? "\n" + m.texto : "");
    if (!texto.trim()) return;
    const novo = motorNovo();
    if (novo) {
      clearInterval(P.digitando); wa.digitando(true); P.digitando = setInterval(() => wa.digitando(true), 20000);
      let planoEnviado = false;
      try {
        const resp = await novo.conversar({
          sessao: "whatsapp-dono", texto,
          aprovar: (desc) => new Promise((resolve) => { P.local = { resolve }; wa.enviarTexto(`🛡️ *Preciso da sua autorização*\n\n${desc}\n\nResponda *SIM* para autorizar ou *NÃO* para cancelar.`).catch(() => {}); setTimeout(() => { if (P.local?.resolve === resolve) { P.local = null; resolve(false); } }, 10 * 60000); }),
          aoProgresso: (t) => { if (!planoEnviado) { planoEnviado = true; wa.enviarTexto(t).catch(() => {}); } },
          enviarArquivo: async (f, legenda) => { await wa.enviarArquivo(f, legenda || ""); return "Arquivo enviado ao dono pelo WhatsApp."; },
        });
        pararDigitando(); await wa.enviarTexto(zap(resp));
        if (audio) falar(resp);
      } catch (e) { pararDigitando(); await wa.enviarTexto("⚠️ Não consegui terminar: " + (e.message || e)).catch(() => {}); }
      return;
    }
    P.janelaAte = Date.now() + 30 * 60000; P.audio = audio;
    clearInterval(P.digitando); wa.digitando(true); P.digitando = setInterval(() => wa.digitando(true), 20000);
    try { await ocReq("chat.send", { sessionKey: SESSAO, message: texto, idempotencyKey: "wa-" + m.id }, 60000); }
    catch (e) { pararDigitando(); await wa.enviarTexto("⚠️ O agente não está disponível agora (" + (e.message || e) + "). Tente de novo em instantes.").catch(() => {}); }
  }

  ocOn(async (ev, p) => {
    try {
      if (wa.status().estado !== "conectado") return;
      if (/^(plugin|exec)\.approval\.requested$/.test(ev)) {
        const id = p?.id || p?.approvalId; if (!id) return;
        const kind = ev.startsWith("exec") ? "exec" : "plugin";
        const req = p.request || p;
        const sk = req.sessionKey || p.sessionKey || "";
        if (sk && sk !== SESSAO && Date.now() > P.janelaAte) return; // pedido de outra conversa (ex.: a janela da Central)
        P.pendente = { id, kind, ate: Number(p.expiresAtMs) || Date.now() + 10 * 60000 };
        const corpo = kind === "exec" ? `Rodar este comando no computador:\n${String(req.command || req.commandText || "").slice(0, 600)}` : `${req.title || "Ação do agente"}\n${String(req.description || "").slice(0, 900)}`;
        await wa.enviarTexto(`🛡️ *Preciso da sua autorização*\n\n${corpo}\n\nResponda *SIM* para autorizar ou *NÃO* para cancelar.`);
        return;
      }
      if (ev !== "chat" || p?.sessionKey !== SESSAO || Date.now() > P.janelaAte) return;
      if (!["final", "error", "aborted"].includes(p.state)) return;
      pararDigitando();
      let t = p.state === "final" ? (textoMsg(p.message) || "").trim() : p.state === "error" ? "⚠️ " + (p.errorMessage || "Deu um erro ao fazer isso.") : "";
      if (!t || /^NO_REPLY$/i.test(t)) return;
      await wa.enviarTexto(zap(t));
      if (P.audio && p.state === "final") { P.audio = false; falar(t); }
    } catch (e) { log("WhatsApp próprio: " + (e?.message || e)); }
  });

  const digitos = (s) => String(s || "").replace(/\D/g, "");
  const ehDono = (para) => { const a = digitos(para), b = digitos(wa.status().numero); return !!a && !!b && (a === b || a.endsWith(b.slice(-10)) || b.endsWith(a.slice(-10))); };
  const conectado = () => wa.status().estado === "conectado";
  async function enviar({ message, mediaUrl }) {
    if (mediaUrl && fs.existsSync(mediaUrl)) return wa.enviarArquivo(mediaUrl, message || "");
    return wa.enviarTexto(message || "");
  }
  return { wa, iniciar: () => wa.iniciar(), conectado, ehDono, enviar };
}
