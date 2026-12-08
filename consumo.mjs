// Central de Agentes — CONSUMO DE IA com limites por DIA, SEMANA e MÊS.
// • Registra cada chamada de IA (tokens de entrada/saída e custo estimado em US$).
// • Avisa o dono no celular ao chegar em 80% e 100% de cada limite.
// • Passou do limite: modo ECONOMIA (só IAs baratas) e tarefas pesadas (missão, subagentes, modo desenvolvedor) só com autorização.
// • Passou de 120% (ou "ao_estourar": "parar"): BLOQUEIA o que é pesado; a conversa simples continua no modo econômico.
// Limites e preços em dados/motor-central/limites.json (o dono edita pelo painel ou pelo arquivo).
// CLIENTES (licença com franquia do plano): os avisos são em PORCENTAGEM DA FRANQUIA do plano (50%, 80%, 95%, 100%),
// sem valores em dinheiro e sem nomes de IA; a franquia é controlada pelo servidor da Central.
import fs from "node:fs";
import path from "node:path";

const PADRAO = {
  dia: { custo: 3, tokens: 0 },      // US$ por dia (0 = sem limite)
  semana: { custo: 15, tokens: 0 },
  mes: { custo: 50, tokens: 0 },
  aviso_pct: 80,
  ao_estourar: "economia",           // "economia" (padrão) ou "parar"
  // US$ por 1 milhão de tokens [entrada, saída]. "*" = qualquer outra IA. Ajuste com os preços reais dos seus contratos.
  precos: { padrao: [0.75, 3.75], avancado: [0.75, 3.75], rapido: [0.3, 2.5], ollama: [0, 0], groq: [0.1, 0.3], cerebras: [0.1, 0.3], deepseek: [0.3, 1.2], gemini: [0.75, 3.75], openrouter: [0.5, 2], "*": [1, 4] },
};
const BARATAS = new Set(["rapido", "ollama", "groq", "cerebras", "sambanova", "deepseek"]);

const fmtData = (d) => { const s = String(d || ""); const x = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? s + "T12:00:00" : s); return isNaN(x) ? s : x.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }); };
export function criarConsumo({ BASE, avisar = () => {}, cotaPlano = () => null, log = () => {} }) {
  // franquia do plano do cliente (null no PC do dono / sem franquia)
  const cota = () => { try { const q = cotaPlano(); if (!q || q.unlimited || q.owner) return null; const total = Number(q.total || 0); if (!(total > 0) && q.percent == null) return null; const usado = Number(q.used || 0); const pct = Number(q.percent != null ? q.percent : (usado / total) * 100); return { ...q, total, usado, restante: Number(q.remaining != null ? q.remaining : Math.max(0, total - usado)), pct: Math.max(0, Math.min(100, pct)) }; } catch { return null; } };
  const DIR = path.join(BASE, "consumo"); fs.mkdirSync(DIR, { recursive: true });
  const ARQ_LIM = path.join(BASE, "limites.json");
  const ARQ_DIAS = path.join(DIR, "dias.json");
  const ler = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) ?? d; } catch { return d; } };
  let dias = ler(ARQ_DIAS, {}); // { "2026-12-06": { tokens_in, tokens_out, custo, chamadas, porIA: { id: {...} } } }
  let avisados = ler(path.join(DIR, "avisos.json"), {});
  let sujo = false;
  setInterval(() => { if (sujo) { sujo = false; try { fs.writeFileSync(ARQ_DIAS, JSON.stringify(dias)); fs.writeFileSync(path.join(DIR, "avisos.json"), JSON.stringify(avisados)); } catch {} } }, 5000).unref?.();

  function limites() { const l = ler(ARQ_LIM, null); if (!l) { try { fs.writeFileSync(ARQ_LIM, JSON.stringify(PADRAO, null, 1)); } catch {} return PADRAO; } return { ...PADRAO, ...l, precos: { ...PADRAO.precos, ...(l.precos || {}) } }; }
  function salvarLimites(novo) { const atual = limites(); const l = { ...atual, ...novo, precos: { ...atual.precos, ...(novo?.precos || {}) } }; fs.writeFileSync(ARQ_LIM, JSON.stringify(l, null, 1)); avisados = {}; sujo = true; return l; }

  const hoje = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
  function periodo(tipo, agora = new Date()) {
    const h = hoje(agora);
    if (tipo === "dia") return [h];
    if (tipo === "mes") return Object.keys(dias).filter((d) => d.slice(0, 7) === h.slice(0, 7));
    // semana: segunda a domingo
    const d = new Date(h + "T12:00:00"); const dow = (d.getDay() + 6) % 7; const ini = new Date(d); ini.setDate(d.getDate() - dow);
    const lista = []; for (let i = 0; i <= dow; i++) { const x = new Date(ini); x.setDate(ini.getDate() + i); lista.push(x.toLocaleDateString("sv-SE")); }
    return lista;
  }
  function somar(lista) {
    const t = { tokens: 0, custo: 0, chamadas: 0, porIA: {} };
    for (const d of lista) { const x = dias[d]; if (!x) continue; t.tokens += x.tokens_in + x.tokens_out; t.custo += x.custo; t.chamadas += x.chamadas; for (const [k, v] of Object.entries(x.porIA || {})) { const p = (t.porIA[k] ||= { tokens: 0, custo: 0, chamadas: 0 }); p.tokens += v.tokens; p.custo += v.custo; p.chamadas += v.chamadas; } }
    t.custo = Math.round(t.custo * 10000) / 10000; return t;
  }

  function registrar({ ia = "?", entrada = 0, saida = 0, custoReal = null }) {
    const l = limites(); const preco = l.precos[ia] || l.precos["*"] || [1, 4];
    const custo = custoReal != null && isFinite(custoReal) ? Number(custoReal) : (entrada * preco[0] + saida * preco[1]) / 1e6;
    const d = hoje(); const x = (dias[d] ||= { tokens_in: 0, tokens_out: 0, custo: 0, chamadas: 0, porIA: {} });
    x.tokens_in += entrada; x.tokens_out += saida; x.custo += custo; x.chamadas++;
    const p = (x.porIA[ia] ||= { tokens: 0, custo: 0, chamadas: 0 }); p.tokens += entrada + saida; p.custo += custo; p.chamadas++;
    // guarda só ~400 dias
    const ks = Object.keys(dias); if (ks.length > 400) for (const k of ks.sort().slice(0, ks.length - 400)) delete dias[k];
    sujo = true;
    checarAvisos();
  }

  // situação de cada período em relação ao limite
  function status() {
    const q = cota();
    if (q) return { modo: "plano", plano: q.plan || "", periodo: q.period || "", pct: Math.round(q.pct), usado: q.usado, total: q.total, restante: q.restante, renova: q.reset || q.resetAt || q.renews || q.cycleEnd || "", nivel: q.pct >= 100 ? "bloqueado" : q.pct >= 90 ? "economia" : "normal" };
    const l = limites(); const out = { limites: { dia: l.dia, semana: l.semana, mes: l.mes, aviso_pct: l.aviso_pct, ao_estourar: l.ao_estourar } };
    for (const tipo of ["dia", "semana", "mes"]) {
      const s = somar(periodo(tipo)); const lim = l[tipo] || {};
      const pc = Math.max(lim.custo > 0 ? s.custo / lim.custo : 0, lim.tokens > 0 ? s.tokens / lim.tokens : 0);
      out[tipo] = { ...s, pct: Math.round(pc * 100) };
    }
    const pior = Math.max(out.dia.pct, out.semana.pct, out.mes.pct);
    out.nivel = pior >= 120 || (pior >= 100 && l.ao_estourar === "parar") ? "bloqueado" : pior >= 100 ? "economia" : "normal";
    return out;
  }
  const nivel = () => status().nivel;

  function checarAvisosPlano(q) {
    const chave = "plano:" + (q.period || q.cycle || new Date().toISOString().slice(0, 7));
    const marco = [100, 95, 80, 50].find((x) => q.pct >= x);
    if (!marco || avisados[chave] >= marco) return;
    avisados[chave] = marco; sujo = true;
    const plano = q.plan ? ` do plano ${q.plan}` : "";
    const renova = q.reset || q.resetAt || q.renews || q.cycleEnd; const quando = renova ? ` A franquia renova em ${fmtData(renova)}.` : "";
    const txt = marco >= 100 ? `🛑 Você usou 100% da franquia de IA${plano} neste período.${quando} Para continuar agora, faça um upgrade de plano no painel (Conta → Planos).`
      : marco >= 95 ? `⚠️ Você já usou ${Math.floor(q.pct)}% da franquia de IA${plano}. Restam ${Math.round(q.restante).toLocaleString("pt-BR")} tokens.${quando} Tarefas grandes (missões, equipe de agentes) vão pedir confirmação para economizar.`
      : marco >= 80 ? `ℹ️ Você já usou ${Math.floor(q.pct)}% da franquia de IA${plano}.${quando} Se precisar de mais, veja os planos no painel.`
      : `ℹ️ Você já usou metade da franquia de IA${plano} deste período.${quando}`;
    avisar("Franquia do seu plano", txt); log("consumo (plano): " + txt);
  }
  setInterval(() => { const q = cota(); if (q) checarAvisosPlano(q); }, 60000).unref?.();
  function checarAvisos() {
    const q = cota(); if (q) return checarAvisosPlano(q);
    try {
      const st = status(); const l = limites(); const nomes = { dia: "do dia", semana: "da semana", mes: "do mês" };
      for (const tipo of ["dia", "semana", "mes"]) {
        const pc = st[tipo].pct; const chave = tipo + ":" + periodo(tipo)[0];
        const marco = [120, 100, l.aviso_pct].find((x) => pc >= x); // só o aviso mais alto alcançado
        {
          if (marco && !(avisados[chave] >= marco)) {
            avisados[chave] = marco; sujo = true;
            const txt = marco >= 120 ? `🛑 O consumo de IA ${nomes[tipo]} passou de 120% do limite (US$ ${st[tipo].custo.toFixed(2)}). Missões, subagentes e modo desenvolvedor estão pausados; a conversa segue no modo econômico. Para liberar, aumente o limite no painel.`
              : marco >= 100 ? `⚠️ O consumo de IA ${nomes[tipo]} chegou ao limite (US$ ${st[tipo].custo.toFixed(2)}). Entrei no modo econômico; tarefas pesadas vão pedir sua autorização.`
              : `ℹ️ O consumo de IA ${nomes[tipo]} chegou a ${pc}% do limite (US$ ${st[tipo].custo.toFixed(2)}).`;
            avisar("Consumo de IA", txt); log("consumo: " + txt);
          }
        }
      }
    } catch {}
  }

  // Ordem de IAs no modo econômico: só as baratas (se não houver nenhuma barata, mantém a ordem).
  function aplicarEconomia(ordem) {
    if (nivel() === "normal") return ordem;
    const id = (x) => (typeof x === "string" ? x : x?.id);
    const b = ordem.filter((x) => BARATAS.has(id(x)));
    return b.length ? b : ordem;
  }
  // Tarefas pesadas: liberadas no normal; no econômico pedem autorização; bloqueadas acima de 120%.
  async function liberarPesado(oque, aprovar) {
    const n = nivel();
    if (cota()) {
      if (n === "bloqueado") return { ok: false, motivo: `A franquia de IA do plano acabou neste período; ${oque} fica para quando renovar (ou depois de um upgrade de plano).` };
      if (n === "economia") { const ok = await aprovar?.(`Sua franquia de IA está quase no fim. Usar ${oque} mesmo assim? (gasta mais da franquia)`); return ok ? { ok: true } : { ok: false, motivo: `O usuário preferiu economizar a franquia; ${oque} ficou para depois.` }; }
      return { ok: true };
    }
    if (n === "normal") return { ok: true };
    if (n === "bloqueado") return { ok: false, motivo: `O limite de consumo de IA foi ultrapassado; ${oque} fica em pausa até o dono aumentar o limite no painel.` };
    const ok = await aprovar?.(`O consumo de IA já chegou ao limite. Liberar ${oque} mesmo assim? (vai gastar mais)`);
    return ok ? { ok: true } : { ok: false, motivo: `O dono não liberou ${oque} acima do limite de consumo; ficou para depois.` };
  }

  function resumoTexto() {
    const st = status();
    if (st.modo === "plano") return `${st.plano ? "Plano " + st.plano + ": " : ""}${st.pct}% da franquia de IA usada neste período (${Math.round(st.usado).toLocaleString("pt-BR")} de ${Math.round(st.total).toLocaleString("pt-BR")} tokens; restam ${Math.round(st.restante).toLocaleString("pt-BR")}).${st.renova ? " Renova em " + fmtData(st.renova) + "." : ""}`; const f = (t, n) => `${n}: US$ ${st[t].custo.toFixed(2)}${st.limites[t]?.custo ? " de " + st.limites[t].custo : ""} (${st[t].pct}%) · ${Math.round(st[t].tokens / 1000)} mil tokens · ${st[t].chamadas} chamadas`;
    return [f("dia", "Hoje"), f("semana", "Semana"), f("mes", "Mês"), `Situação: ${st.nivel === "normal" ? "normal" : st.nivel === "economia" ? "modo econômico" : "tarefas pesadas pausadas"}`].join("\n");
  }

  return { registrar, status, nivel, limites, salvarLimites, aplicarEconomia, liberarPesado, resumoTexto };
}
