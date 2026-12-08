// Central de Agentes — MISSÕES: o agente trabalha SOZINHO, em segundo plano, até concluir um objetivo grande
// (horas, centenas de passos), avisando o andamento no celular e pedindo autorização lá quando precisar.
// • Cada rodada vai até 200 passos; se não terminou, ele continua de onde parou (até o limite de rodadas/horas).
// • Termina quando o agente escreve MISSÃO CONCLUÍDA (ou MISSÃO BLOQUEADA: motivo, se depender do dono).
// • Se a Central reiniciar no meio, a missão continua sozinha (até 2 vezes).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export function criarMissoes({ BASE, conversar, parar, canais = () => ({}), podeContinuar = () => true, log = () => {} }) {
  const ARQ = path.join(BASE, "missoes.json");
  let lista = []; try { lista = JSON.parse(fs.readFileSync(ARQ, "utf8")) || []; } catch {}
  const gravar = () => { try { fs.writeFileSync(ARQ, JSON.stringify(lista.slice(-50), null, 1)); } catch {} };
  const rodando = new Map(); // id -> { parar: bool }
  const avisar = (t, x, extra) => { try { canais().avisar?.(t, x, extra); } catch {} };

  const REGRAS = (m) => `[MISSÃO EM SEGUNDO PLANO — o dono NÃO está olhando a conversa]
Objetivo: ${m.objetivo}
Como trabalhar:
- Trabalhe sozinho até concluir. Comece com \`plano\`. Para sistemas/sites/apps use \`projeto\` (modo desenvolvedor) e anote o andamento no NOTAS.md.
- Não pergunte coisas ao dono: decida pelo mais razoável e registre a decisão. Só peça autorização (as ferramentas pedem sozinhas) para o que é arriscado.
- Confira o resultado de verdade (abra, teste, rode) antes de dar por concluído. Mande os arquivos finais com enviar_arquivo (ou projeto acao=entregar).
- Quando terminar, escreva na resposta final a linha: MISSÃO CONCLUÍDA — e um resumo curto do que entregou e onde está.
- Se ficar impossível sem o dono (login, pagamento, informação que só ele tem), escreva: MISSÃO BLOQUEADA: <o que precisa dele>.
Prazo: até ${new Date(m.prazo).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}.`;

  async function rodar(m) {
    if (rodando.has(m.id)) return;
    const ctl = { parar: false }; rodando.set(m.id, ctl);
    m.status = "rodando"; gravar();
    const sessao = "missao-" + m.id;
    try {
      while (!ctl.parar) {
        if (Date.now() > m.prazo) { m.status = "prazo"; avisar("Missão parou no prazo", `⏰ "${m.titulo}" chegou ao limite de tempo na rodada ${m.rodada}. Último andamento:\n${m.ultimo || "-"}`, { sugestao: `Continue a missão ${m.id} por mais 2 horas` }); break; }
        if (!podeContinuar()) { m.status = "pausada"; avisar("Missão pausada pelo limite de consumo", `⏸️ "${m.titulo}" parou na rodada ${m.rodada} porque o limite de consumo de IA foi ultrapassado. Aumente o limite no painel e peça para continuar.`, { sugestao: `Continue a missão ${m.id}` }); break; }
        if (m.rodada >= m.maxRodadas) { m.status = "limite"; avisar("Missão pausada", `⏸️ "${m.titulo}" usou as ${m.maxRodadas} rodadas. Último andamento:\n${m.ultimo || "-"}`, { sugestao: `Continue a missão ${m.id} por mais 2 horas` }); break; }
        m.rodada++; gravar();
        const texto = m.rodada === 1 ? REGRAS(m) : `[MISSÃO — rodada ${m.rodada}] Continue a missão de onde parou (objetivo: ${m.objetivo}). Revise o plano e o NOTAS.md se houver, faça o que falta e confira. Termine com MISSÃO CONCLUÍDA ou MISSÃO BLOQUEADA: motivo.`;
        const c = canais();
        let resp = "";
        try {
          resp = await conversar({ sessao, texto, maxPassos: 200,
            aprovar: (d) => c.aprovar ? c.aprovar(`[Missão "${m.titulo}"] ${d}`) : Promise.resolve(false),
            aoFerramenta: (e) => { if (e.fase === "inicio" && e.nome !== "plano") { m.passos = (m.passos || 0) + 1; m.agora = e.nome; } },
            aoProgresso: (t) => { m.plano = String(t).slice(0, 1500); },
            enviarArquivo: c.enviarArquivo });
        } catch (e) {
          if (ctl.parar || /parado/.test(e.message)) break;
          m.erros = (m.erros || 0) + 1; m.ultimo = "Erro: " + e.message;
          if (m.erros >= 3) { m.status = "erro"; avisar("Missão com erro", `❌ "${m.titulo}" falhou 3 vezes: ${e.message}`); break; }
          await new Promise((r) => setTimeout(r, 30000)); continue;
        }
        m.ultimo = String(resp || "").slice(0, 1200); gravar();
        if (/MISS[ÃA]O CONCLU[ÍI]DA/i.test(resp)) { m.status = "concluida"; m.fim = Date.now(); avisar("Missão concluída ✅", `"${m.titulo}" — ${Math.round((m.fim - m.inicio) / 60000)} min, ${m.passos || 0} passos.\n\n${String(resp).replace(/MISS[ÃA]O CONCLU[ÍI]DA\s*[—:-]?\s*/i, "").slice(0, 2500)}`); break; }
        if (/MISS[ÃA]O BLOQUEADA/i.test(resp)) { m.status = "bloqueada"; avisar("Missão precisa de você", `✋ "${m.titulo}": ${String(resp).split(/MISS[ÃA]O BLOQUEADA\s*:?\s*/i)[1]?.slice(0, 1200) || resp.slice(0, 1200)}`, { sugestao: `Continue a missão ${m.id}: ` }); break; }
        if (m.rodada % 2 === 0) avisar("Missão em andamento", `🔄 "${m.titulo}" — rodada ${m.rodada}, ${m.passos || 0} passos.\n${m.ultimo.slice(0, 500)}`);
      }
      if (ctl.parar) { m.status = "parada"; avisar("Missão parada", `⏹️ "${m.titulo}" foi parada.`); }
    } finally { rodando.delete(m.id); m.agora = ""; gravar(); log(`missão ${m.id}: ${m.status}`); }
  }

  function iniciar({ objetivo, titulo, horas = 4, rodadas = 8 }) {
    objetivo = String(objetivo || "").trim(); if (objetivo.length < 10) throw new Error("Descreva o objetivo da missão.");
    const m = { id: crypto.randomBytes(3).toString("hex"), titulo: String(titulo || objetivo).slice(0, 70), objetivo: objetivo.slice(0, 4000), inicio: Date.now(), prazo: Date.now() + Math.min(24, Math.max(0.25, Number(horas) || 4)) * 3600000, maxRodadas: Math.min(20, Math.max(1, Number(rodadas) || 8)), rodada: 0, passos: 0, status: "rodando", retomadas: 0 };
    lista.push(m); gravar();
    avisar("Missão iniciada", `🚀 "${m.titulo}" — vou trabalhar sozinho e aviso aqui o andamento. Prazo: ${Math.round((m.prazo - m.inicio) / 3600000 * 10) / 10} h.`);
    setImmediate(() => rodar(m).catch((e) => log("missão: " + e.message)));
    return m;
  }
  function continuar(id, horas = 2) {
    const m = lista.find((x) => x.id === id); if (!m) throw new Error("Missão não encontrada: " + id);
    if (rodando.has(id)) return m;
    m.prazo = Date.now() + Math.min(24, Math.max(0.25, Number(horas) || 2)) * 3600000; m.maxRodadas = m.rodada + 6; m.erros = 0;
    setImmediate(() => rodar(m).catch((e) => log("missão: " + e.message)));
    return m;
  }
  function pararMissao(id) { const c = rodando.get(id); if (!c) return false; c.parar = true; try { parar("missao-" + id); } catch {} return true; }
  const resumo = (m) => `- [${m.id}] ${m.titulo} — ${m.status}${rodando.has(m.id) ? ` (rodada ${m.rodada}, ${m.passos || 0} passos${m.agora ? ", agora: " + m.agora : ""})` : ""}`;

  // Volta sozinha depois de reiniciar a Central.
  setTimeout(() => {
    for (const m of lista) if (m.status === "rodando" && !rodando.has(m.id)) {
      if ((m.retomadas || 0) >= 2 || Date.now() > m.prazo) { m.status = "interrompida"; continue; }
      m.retomadas = (m.retomadas || 0) + 1; log(`missão ${m.id}: retomando depois de reiniciar`);
      rodar(m).catch((e) => log("missão: " + e.message));
    }
    gravar();
  }, 20000).unref?.();

  const ferramenta = { nome: "missao", descricao: "AGENTE AUTÔNOMO: para objetivos grandes que levam muito tempo (criar um sistema inteiro, montar um vídeo, pesquisar e montar um relatório grande, organizar muitos arquivos). iniciar = começa a trabalhar sozinho em segundo plano (até horas, centenas de passos), avisando o dono no celular; ver/lista = andamento; parar; continuar = retomar uma missão pausada/bloqueada. Use quando o dono pedir algo grande ou disser 'faça sozinho', 'trabalhe nisso', 'me avise quando terminar'. Depois de iniciar, responda ao dono que começou e que ele vai receber os avisos.",
    esquema: { type: "object", properties: { acao: { type: "string", enum: ["iniciar", "ver", "lista", "parar", "continuar"] }, objetivo: { type: "string", description: "o que deve ficar pronto, com todos os detalhes que o dono deu" }, titulo: { type: "string" }, horas: { type: "number", description: "prazo máximo (padrão 4, máx. 24)" }, id: { type: "string" } }, required: ["acao"] } };

  function usar(a = {}) {
    if (a.acao === "iniciar") { const m = iniciar(a); return `Missão ${m.id} iniciada em segundo plano: "${m.titulo}". O dono recebe os avisos no celular.`; }
    if (a.acao === "lista" || (a.acao === "ver" && !a.id)) return lista.slice(-10).reverse().map(resumo).join("\n") || "Nenhuma missão.";
    const m = lista.find((x) => x.id === String(a.id || "")); if (!m) return "Missão não encontrada. " + (lista.slice(-5).map(resumo).join("\n"));
    if (a.acao === "ver") return resumo(m) + "\nObjetivo: " + m.objetivo.slice(0, 500) + "\nÚltimo andamento: " + (m.ultimo || "-") + (m.plano ? "\nPlano:\n" + m.plano : "");
    if (a.acao === "parar") return pararMissao(m.id) ? "Parando a missão." : "Essa missão não está rodando.";
    if (a.acao === "continuar") { continuar(m.id, a.horas); return `Missão ${m.id} retomada.`; }
    return "Ação desconhecida.";
  }

  return { ferramenta, usar, iniciar, continuar, parar: pararMissao, lista: () => lista.map((m) => ({ ...m, rodandoAgora: rodando.has(m.id) })) };
}
