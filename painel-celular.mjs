// Central de Agentes — telas do app: IDEIAS (o agente sugere sozinho o que pode fazer), METAS (acompanhadas pelo agente)
// e BIBLIOTECA (arquivos que ele gerou). Guardado em dados/celular/.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const CATEGORIAS_META = [
  { id: "saude", nome: "Saúde", icone: "heart-outline" },
  { id: "relacionamentos", nome: "Relacionamentos", icone: "account-group-outline" },
  { id: "financas", nome: "Finanças", icone: "currency-usd" },
  { id: "carreira", nome: "Carreira", icone: "office-building-outline" },
  { id: "interesses", nome: "Interesses", icone: "palette-outline" },
  { id: "produtividade", nome: "Produtividade", icone: "laptop" },
  { id: "outro", nome: "Outro", icone: "target" },
];
const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const json = (t) => { const m = String(t || "").match(/\{[\s\S]*\}/); if (!m) throw new Error("sem JSON"); return JSON.parse(m[0]); };

export function criarPainelCelular({ DATA, motor, conversaRecente = () => [], publicar = () => {}, log = () => {} }) {
  const DIR = path.join(DATA, "dados", "celular"); fs.mkdirSync(DIR, { recursive: true });
  const ARQ_METAS = path.join(DIR, "metas.json"), ARQ_IDEIAS = path.join(DIR, "ideias.json");
  const ler = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) ?? d; } catch { return d; } };
  const gravar = (f, o) => { try { fs.writeFileSync(f + ".tmp", JSON.stringify(o, null, 1)); fs.renameSync(f + ".tmp", f); } catch (e) { log("painel: " + e.message); } };
  let metas = ler(ARQ_METAS, []);

  // ---------------- METAS ----------------
  function listarMetas() { return metas.filter((m) => m.status !== "apagada").sort((a, b) => (a.status === "ativa" ? 0 : 1) - (b.status === "ativa" ? 0 : 1) || b.atualizada - a.atualizada); }
  function salvarMeta(m) {
    const cat = CATEGORIAS_META.some((c) => c.id === m.categoria) ? m.categoria : "outro";
    let x = m.id ? metas.find((y) => y.id === m.id) : null;
    if (!x) { x = { id: crypto.randomBytes(4).toString("hex"), criada: Date.now(), status: "ativa", andamento: "", historico: [] }; metas.push(x); }
    if (m.titulo != null) x.titulo = String(m.titulo).slice(0, 120);
    if (m.descricao != null) x.descricao = String(m.descricao).slice(0, 1000);
    x.categoria = m.categoria ? cat : x.categoria || cat;
    if (m.status && ["ativa", "pausada", "concluida", "apagada"].includes(m.status)) x.status = m.status;
    if (m.andamento) { x.andamento = String(m.andamento).slice(0, 600); x.historico = [...(x.historico || []), { data: hoje(), texto: x.andamento }].slice(-30); }
    if (typeof m.acompanhar === "boolean") x.acompanhar = m.acompanhar; else if (x.acompanhar == null) x.acompanhar = true;
    x.atualizada = Date.now(); gravar(ARQ_METAS, metas); return x;
  }
  // o agente revê as metas ativas 1x por dia (curto, pelo modelo rápido) e atualiza o andamento
  async function revisarMetas() {
    const m = motor(); if (!m?.iaTexto) return;
    if (m.consumo?.nivel?.() && m.consumo.nivel() !== "normal") return;
    const ativas = metas.filter((x) => x.status === "ativa" && x.acompanhar !== false && x.revisada !== hoje()).slice(0, 6);
    for (const x of ativas) {
      try {
        const r = await m.conversar({ sessao: "metas-" + x.id, maxPassos: 12, texto: `[ACOMPANHAMENTO DE META — o dono não está olhando]\nMeta: ${x.titulo}\n${x.descricao || ""}\nÚltimo andamento: ${x.andamento || "(nenhum)"}\nVeja, com as ferramentas que tiver (e-mail, agenda, arquivos, conectores), o que avançou desde a última vez. NÃO envie mensagens nem mude nada fora do computador. Responda em 1 a 2 frases o andamento atual e, se fizer sentido, o próximo passo sugerido.`, aprovar: async () => false });
        x.revisada = hoje(); salvarMeta({ id: x.id, andamento: String(r || "").slice(0, 600) });
      } catch (e) { log("painel: meta " + e.message); }
    }
  }

  // ---------------- IDEIAS (sugestões proativas, 1x por dia) ----------------
  async function gerarIdeias(forcar = false) {
    const atual = ler(ARQ_IDEIAS, { data: "", ideias: [] });
    if (!forcar && atual.data === hoje() && atual.ideias?.length) return atual.ideias;
    const m = motor(); if (!m?.iaTexto) return atual.ideias || [];
    if (!forcar && m.consumo?.nivel?.() && m.consumo.nivel() !== "normal") return atual.ideias || [];
    let contexto = ""; try { contexto = String(m.aprendizado?.contexto?.("") || "").slice(0, 2500); } catch {}
    const recentes = conversaRecente().slice(-20).map((x) => `${x.de === "voce" ? "Dono" : "Agente"}: ${String(x.texto || "").slice(0, 200)}`).join("\n");
    const ms = listarMetas().filter((x) => x.status === "ativa").map((x) => `- ${x.titulo}: ${x.andamento || ""}`).join("\n");
    try {
      const j = json(await m.iaTexto([
        { role: "system", content: "Você é o assistente pessoal do dono e propõe, por conta própria, coisas ÚTEIS e CONCRETAS que você pode fazer por ele hoje com suas ferramentas (planilhas, documentos, e-mail, agenda, pesquisa, sistemas, WhatsApp com autorização, lembretes). Baseie-se no que sabe dele, nas conversas recentes e nas metas. Nada genérico. Nunca cite nomes de IAs ou empresas de IA. Responda só JSON." },
        { role: "user", content: `O QUE SEI DO DONO:\n${contexto || "(pouco ainda)"}\n\nCONVERSAS RECENTES:\n${recentes || "(nenhuma)"}\n\nMETAS ATIVAS:\n${ms || "(nenhuma)"}\n\nDevolva {"ideias":[{"emoji":"um emoji","titulo":"frase curta começando com verbo (ex.: Transforme…, Posso preparar…)","texto":"2 frases: o que você faria e o ganho para ele","pedido":"o pedido completo que ele mandaria para você fazer isso"}]} com 4 ideias diferentes entre si.` },
      ], "conversa"));
      const ideias = (j.ideias || []).slice(0, 6).map((x) => ({ id: crypto.randomBytes(3).toString("hex"), emoji: String(x.emoji || "💡").slice(0, 4), titulo: String(x.titulo || "").slice(0, 120), texto: String(x.texto || "").slice(0, 400), pedido: String(x.pedido || x.titulo || "").slice(0, 600) })).filter((x) => x.titulo);
      gravar(ARQ_IDEIAS, { data: hoje(), ideias });
      return ideias;
    } catch (e) { log("painel: ideias " + e.message); return atual.ideias || []; }
  }
  function dispensarIdeia(id) { const a = ler(ARQ_IDEIAS, { data: "", ideias: [] }); a.ideias = (a.ideias || []).filter((x) => x.id !== id); gravar(ARQ_IDEIAS, a); return a.ideias; }

  // rotina: 07:10 ideias do dia; 08:30 revisão das metas
  let feitoIdeias = "", feitoMetas = "";
  setInterval(() => {
    const hm = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
    if (hm >= "07:10" && feitoIdeias !== hoje()) { feitoIdeias = hoje(); gerarIdeias().catch(() => {}); }
    if (hm >= "08:30" && feitoMetas !== hoje()) { feitoMetas = hoje(); revisarMetas().catch(() => {}); }
  }, 60000).unref?.();

  // ferramenta do agente: ele cria e atualiza metas quando o dono pede ("quero acompanhar…", "minha meta é…")
  const ferramenta = { nome: "metas", descricao: "Metas do dono, acompanhadas por você (aparecem no app). criar = nova meta (titulo, categoria, descricao); atualizar = registrar andamento/status; listar. Use quando ele disser 'minha meta é…', 'quero acompanhar…', 'me ajude a…' de forma contínua, ou para registrar avanço de algo que você está acompanhando.", esquema: { type: "object", properties: { acao: { type: "string", enum: ["criar", "atualizar", "listar"] }, id: { type: "string" }, titulo: { type: "string" }, categoria: { type: "string", enum: CATEGORIAS_META.map((c) => c.id) }, descricao: { type: "string" }, andamento: { type: "string" }, status: { type: "string", enum: ["ativa", "pausada", "concluida"] } }, required: ["acao"] } };
  async function usar(a = {}) {
    if (a.acao === "listar") return listarMetas().map((m) => `- [${m.id}] ${m.titulo} (${m.status}) ${m.andamento ? "— " + m.andamento : ""}`).join("\n") || "Nenhuma meta ainda.";
    const x = salvarMeta(a); return `Meta ${a.acao === "criar" ? "criada" : "atualizada"}: ${x.titulo} [${x.id}]`;
  }

  return { listarMetas, salvarMeta, revisarMetas, gerarIdeias, dispensarIdeia, ferramenta, usar, CATEGORIAS_META };
}
