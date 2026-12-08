// Central de Agentes — conversa do APLICATIVO DO CELULAR com o agente (estilo assistente pessoal).
// O app chama estas rotas pelo endereço de acesso remoto, já logado (o login do painel vale para o app).
// - Mensagens ficam guardadas em dados/celular/conversa.json (últimas 300).
// - O agente roda em segundo plano; o app pergunta "o que mudou?" e mostra progresso, autorizações e respostas.
// - Resumos e rotinas também caem aqui como cartões ("Resumo da manhã").
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const SESSAO = "celular";
const MAX = 300;

export function criarCelular({ DATA, motor, mascote, criarRotina = null, log = () => {} }) {
  const DIR = path.join(DATA, "dados", "celular");
  const ARQ = path.join(DIR, "conversa.json");
  const ARQS = path.join(DIR, "arquivos");
  fs.mkdirSync(ARQS, { recursive: true });
  let msgs = [];
  try { msgs = JSON.parse(fs.readFileSync(ARQ, "utf8")); if (!Array.isArray(msgs)) msgs = []; } catch {}
  const S = { trabalhando: false, progresso: "", pendente: null, inicio: 0 };
  // id -> caminho (para baixar no celular); guardado em disco para a Biblioteca continuar funcionando depois de reiniciar
  const ARQ_MAPA = path.join(DIR, "arquivos.json");
  const arquivos = new Map(Object.entries((() => { try { return JSON.parse(fs.readFileSync(ARQ_MAPA, "utf8")) || {}; } catch { return {}; } })()));
  const gravarMapa = () => { try { const ent = [...arquivos.entries()].slice(-500); fs.writeFileSync(ARQ_MAPA, JSON.stringify(Object.fromEntries(ent))); } catch {} };

  let gravarT = null;
  const gravar = () => { clearTimeout(gravarT); gravarT = setTimeout(() => { try { fs.writeFileSync(ARQ, JSON.stringify(msgs.slice(-MAX))); } catch {} }, 400); };
  function adicionar(m) {
    const item = { id: crypto.randomBytes(6).toString("hex"), ts: Date.now(), ...m };
    msgs.push(item); if (msgs.length > MAX) msgs = msgs.slice(-MAX); gravar();
    return item;
  }

  // Sugestões de um toque (chips), como num assistente pessoal.
  function sugestoes() {
    const ult = [...msgs].reverse().find((m) => m.de === "agente");
    if (S.pendente) return ["Sim, pode", "Não"];
    if (ult?.sugestao && Date.now() - ult.ts < 12 * 3600000) return [ult.sugestao, "Não, obrigado"];
    if (ult && /\?\s*$/.test(String(ult.texto || "").trim()) && Date.now() - ult.ts < 30 * 60000) return ["Sim", "Não, obrigado"];
    if (!msgs.length) return ["Quero o resumo da manhã", "O que tenho na agenda hoje?", "Tem cliente sem resposta no WhatsApp da empresa?", "Quais e-mails importantes chegaram?"];
    return ["Resumo do meu dia", "E-mails importantes de hoje", "Clientes sem resposta", "Crie uma rotina para mim"];
  }

  // Pedido de autorização (SIM/NÃO) no celular — também usado pelas missões em segundo plano.
  // Uma por vez: se já houver outra esperando, esta espera a vez.
  let filaAut = Promise.resolve();
  function pedirAutorizacao(desc, minutos = 10) {
    const vez = filaAut.catch(() => {}).then(() => new Promise((resolve) => {
      const id = crypto.randomBytes(5).toString("hex");
      S.pendente = { id, texto: String(desc).slice(0, 600), resolve };
      adicionar({ de: "agente", tipo: "autorizacao", texto: "Preciso da sua autorização:\n" + String(desc).slice(0, 600) });
      setTimeout(() => { if (S.pendente?.id === id) { S.pendente = null; resolve(false); adicionar({ de: "sistema", texto: `Sem resposta em ${minutos} minutos: não fiz.` }); } }, minutos * 60000);
    }));
    filaAut = vez; return vez;
  }
  async function enviarArquivoDono(f, legenda) {
    const id = crypto.randomBytes(8).toString("hex"); arquivos.set(id, f); gravarMapa();
    adicionar({ de: "agente", tipo: "arquivo", texto: legenda || path.basename(f), arquivo: { id, nome: path.basename(f) } });
    return "Arquivo enviado ao dono no aplicativo do celular.";
  }
  async function enviar(texto) {
    texto = String(texto || "").trim().slice(0, 8000);
    if (!texto) throw new Error("mensagem vazia");
    // resposta a um pedido de autorização
    if (S.pendente && /^(sim|s|pode|ok|autorizo|sim, pode|pode sim)\b/i.test(texto)) { adicionar({ de: "voce", texto }); return aprovar(S.pendente.id, true); }
    if (S.pendente && /^(n[ãa]o|cancela|n[ãa]o, obrigado)\b/i.test(texto)) { adicionar({ de: "voce", texto }); return aprovar(S.pendente.id, false); }
    // atalho: resumo da manhã vira rotina diária (e já roda agora)
    if (/^quero o resumo da manh[ãa]$/i.test(texto) && criarRotina) {
      adicionar({ de: "voce", texto });
      try { criarRotina(); adicionar({ de: "agente", texto: "Combinado! Todo dia às 7h eu preparo o seu resumo da manhã: agenda do dia, e-mails importantes, clientes sem resposta no WhatsApp da empresa e o que ficou pendente. Ele aparece aqui e no seu WhatsApp. Vou fazer o de hoje agora." }); } catch (e) { log("celular: rotina: " + e.message); }
      texto = "Prepare agora o meu resumo da manhã (curto, em tópicos): compromissos de hoje na agenda, e-mails importantes não lidos, clientes do WhatsApp da empresa esperando resposta e tarefas pendentes. Só consulta, não envie nada.";
    } else adicionar({ de: "voce", texto });
    const m = motor(); if (!m) { adicionar({ de: "sistema", texto: "O agente não está disponível agora." }); return estado(); }
    S.trabalhando = true; S.progresso = "Pensando…"; S.inicio = Date.now();
    try { mascote?.evento?.("chat", { runId: "mc-celular", state: "delta", sessionKey: "agent:main:celular" }); } catch {}
    m.conversar({
      sessao: SESSAO, texto: "[Mensagem do dono pelo aplicativo do celular. Responda curto, em português, pronto para ler no celular.]\n" + texto,
      aprovar: (desc) => pedirAutorizacao(desc),
      aoProgresso: (t) => { S.progresso = String(t).slice(0, 400); },
      aoFerramenta: (e) => { if (e.fase === "inicio" && e.nome !== "plano") S.progresso = rotuloFerramenta(e.nome, e.args); },
      enviarArquivo: (f, legenda) => enviarArquivoDono(f, legenda),
    }).then(async (resp) => {
      // arquivos entregues (linhas ARQUIVO:/MEDIA: ou caminho completo) viram anexos no app: o dono vê e baixa ali mesmo
      const arqs = []; let txt = String(resp || "Pronto.").replace(/^\s*(?:MEDIA|ARQUIVO):\s*(.+?)\s*$/gim, (_, c) => { arqs.push(c.trim()); return ""; });
      for (const m of txt.matchAll(/[A-Za-z]:\\[^\n<>"|?*`]*?\.(mp4|mov|webm|mp3|wav|m4a|png|jpe?g|gif|webp|pdf|docx?|xlsx?|csv|pptx?|html?|zip|apk)\b/gi)) if (!arqs.includes(m[0])) arqs.push(m[0]);
      adicionar({ de: "agente", texto: txt.replace(/\n{3,}/g, "\n\n").trim() || "Pronto." });
      for (const c of arqs) { try { if (fs.existsSync(c) && fs.statSync(c).isFile()) await enviarArquivoDono(c, path.basename(c)); } catch {} } try { mascote?.evento?.("chat", { runId: "mc-celular", state: "final", sessionKey: "agent:main:celular" }); } catch {} })
      .catch((e) => { adicionar({ de: "sistema", texto: /parado/.test(e.message) ? "Parei." : "Não consegui terminar: " + e.message }); try { mascote?.evento?.("chat", { runId: "mc-celular", state: "error", sessionKey: "agent:main:celular" }); } catch {} })
      .finally(() => { S.trabalhando = false; S.progresso = ""; });
    return estado();
  }
  function rotuloFerramenta(nome, a = {}) {
    if (nome === "navegador") return a.acao === "abrir" ? "Abrindo " + String(a.url || "o site").replace(/^https?:\/\//, "").slice(0, 40) : "Usando o navegador";
    if (nome === "consumo") return "Vendo o consumo";
    if (nome === "subagente") return "Equipe de agentes trabalhando" + (a.titulo ? ": " + String(a.titulo).slice(0, 30) : "");
    if (nome === "delegar") return "Dividindo o trabalho";
    if (nome === "habilidade") return "Cuidando das habilidades";
    if (nome === "missao") return a.acao === "iniciar" ? "Começando a missão" : "Vendo as missões";
    if (nome === "projeto" || nome === "editar" || nome === "buscar" || nome === "processo") return "Desenvolvendo";
    if (nome === "programa") return a.acao === "esperar_download" ? "Esperando o download" : a.acao === "digitar" ? "Digitando no programa" : a.acao === "clicar" ? "Clicando no programa" : "Lendo o programa" + (a.janela ? " " + String(a.janela).slice(0, 30) : "");
    if (nome === "comando") return "Executando no computador";
    if (nome === "codigo") return "Calculando";
    if (/email/i.test(nome)) return "Olhando seus e-mails";
    if (/agenda/i.test(nome)) return "Olhando sua agenda";
    if (/whatsapp/i.test(nome)) return "Olhando o WhatsApp";
    if (/arquivo|pasta/.test(nome)) return "Mexendo nos arquivos";
    if (/memoria/.test(nome)) return "Lembrando";
    return "Trabalhando";
  }
  function aprovar(id, sim) {
    if (!S.pendente || S.pendente.id !== id) return estado();
    const p = S.pendente; S.pendente = null; p.resolve(!!sim);
    adicionar({ de: "sistema", texto: sim ? "✅ Autorizado. Continuando…" : "❌ Cancelado." });
    return estado();
  }
  function parar() { try { motor()?.parar(SESSAO); } catch {} if (S.pendente) aprovar(S.pendente.id, false); return estado(); }
  // Rotinas, checagens automáticas e resumos aparecem como cartões na conversa.
  function publicar(titulo, texto, tipo = "resumo", extra = {}) { adicionar({ de: "agente", tipo, titulo: String(titulo || "").slice(0, 80), texto: String(texto || "").slice(0, 8000), ...(extra.sugestao ? { sugestao: String(extra.sugestao).slice(0, 300) } : {}) }); }

  function estado() {
    let masc = null; try { masc = mascote?.estadoPublico?.() || null; } catch {}
    return { trabalhando: S.trabalhando, progresso: S.progresso, pendente: S.pendente ? { id: S.pendente.id, texto: S.pendente.texto } : null, sugestoes: sugestoes(), mascote: masc, total: msgs.length, ultima: msgs[msgs.length - 1]?.ts || 0 };
  }
  function conversa(depois = 0) { return { mensagens: msgs.filter((m) => m.ts > depois).slice(-120), ...estado() }; }
  // Biblioteca: arquivos que o agente entregou (mais recentes primeiro)
  function biblioteca() {
    const vistos = new Set(); const out = [];
    for (const m of [...msgs].reverse()) {
      if (!m.arquivo?.id || vistos.has(m.arquivo.id)) continue; vistos.add(m.arquivo.id);
      const f = arquivos.get(m.arquivo.id); let tam = 0, existe = false; try { const st = fs.statSync(f); tam = st.size; existe = true; } catch {}
      const ext = String(path.extname(m.arquivo.nome || f || "")).slice(1).toLowerCase();
      out.push({ id: m.arquivo.id, nome: m.arquivo.nome, ext, tipo: /^(png|jpe?g|gif|webp|mp4|mov|mp3|ogg|wav|m4a)$/.test(ext) ? "midia" : "arquivo", tamanho: tam, ts: m.ts, legenda: m.texto || "", existe });
      if (out.length >= 120) break;
    }
    return out;
  }
  function arquivo(id) { const f = arquivos.get(String(id)); return f && fs.existsSync(f) ? f : null; }
  function limpar() { msgs = []; gravar(); try { motor()?.conversar && motor().conversar({ sessao: SESSAO, texto: "/novo" }).catch(() => {}); } catch {} return estado(); }

  return { enviar, aprovar, parar, publicar, estado, conversa, arquivo, limpar, pedirAutorizacao, enviarArquivoDono, biblioteca, recentes: () => msgs.slice(-30) };
}
