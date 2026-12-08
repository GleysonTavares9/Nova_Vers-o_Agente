// Central de Agentes — PROFESSOR DE IDIOMAS (inglês e espanhol; outros idiomas funcionam do mesmo jeito).
// • Nivelamento por conversa (A1…C2), objetivo e área de trabalho do aluno (o vocabulário segue o ramo dele).
// • Conversa de prática: responde no idioma, no nível do aluno, corrige com gentileza e explica em português.
// • Caderno de erros e palavras com revisão espaçada (revisa logo antes de esquecer: 1, 2, 4, 8, 16 dias).
// • Aula do dia (10 min) no celular/WhatsApp, com áudio da pronúncia; situações reais (entrevista, reunião, cliente, viagem…).
// • Progresso: minutos, dias seguidos, palavras dominadas, nível.
// Roda onde a Central roda (PC, máquina virtual Linux/Windows) — não depende do computador do dono se estiver numa VM.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const IDIOMAS = {
  ingles: { nome: "inglês", voz: "en-US-JennyNeural", vozM: "en-US-GuyNeural", lingua: "English" },
  espanhol: { nome: "espanhol", voz: "es-MX-DaliaNeural", vozM: "es-ES-AlvaroNeural", lingua: "Español" },
  frances: { nome: "francês", voz: "fr-FR-DeniseNeural", vozM: "fr-FR-HenriNeural", lingua: "Français" },
  italiano: { nome: "italiano", voz: "it-IT-ElsaNeural", vozM: "it-IT-DiegoNeural", lingua: "Italiano" },
  alemao: { nome: "alemão", voz: "de-DE-KatjaNeural", vozM: "de-DE-ConradNeural", lingua: "Deutsch" },
};
export const SITUACOES = [
  { id: "livre", nome: "Conversa livre" },
  { id: "entrevista", nome: "Entrevista de emprego" },
  { id: "reuniao", nome: "Reunião de trabalho" },
  { id: "cliente", nome: "Atendimento a cliente" },
  { id: "telefone", nome: "Ligação telefônica" },
  { id: "email", nome: "Escrever e-mails" },
  { id: "viagem", nome: "Viagem e aeroporto" },
  { id: "restaurante", nome: "Restaurante e compras" },
  { id: "negociacao", nome: "Negociação" },
  { id: "apresentacao", nome: "Apresentação" },
];
const NIVEIS = ["A1", "A2", "B1", "B2", "C1", "C2"];
const INTERVALOS = [0, 1, 2, 4, 8, 16, 32]; // dias por caixa (revisão espaçada)
const DIA = 86400000;
const hoje = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const json = (txt) => { const m = String(txt || "").match(/\{[\s\S]*\}/); if (!m) throw new Error("resposta sem JSON"); return JSON.parse(m[0]); };

export function criarProfessor({ DATA, chamarIA, falar = null, publicar = () => {}, log = () => {} }) {
  const DIR = path.join(DATA, "dados", "professor"); fs.mkdirSync(path.join(DIR, "audios"), { recursive: true });
  const ARQ = path.join(DIR, "alunos.json");
  let alunos = {}; try { alunos = JSON.parse(fs.readFileSync(ARQ, "utf8")) || {}; } catch {}
  const gravar = () => { try { fs.writeFileSync(ARQ + ".tmp", JSON.stringify(alunos, null, 1)); fs.renameSync(ARQ + ".tmp", ARQ); } catch (e) { log("professor: " + e.message); } };

  function aluno(id = "dono") {
    const a = (alunos[id] ||= { id, idioma: "ingles", nivel: "", objetivo: "", area: "", minutosDia: 10, horario: "07:30", aulaDiaria: false, nomeProfessor: "", criado: Date.now(),
      palavras: [], erros: [], dias: {}, sequencia: 0, ultimoDia: "", historico: [], situacao: "livre", conversa: [] });
    a.palavras ||= []; a.erros ||= []; a.dias ||= {}; a.conversa ||= []; a.historico ||= [];
    return a;
  }
  const idi = (a) => IDIOMAS[a.idioma] || IDIOMAS.ingles;

  function marcarDia(a, segundos = 60) {
    const d = hoje(); const ontem = new Date(Date.now() - DIA).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
    if (a.ultimoDia !== d) { a.sequencia = a.ultimoDia === ontem ? (a.sequencia || 0) + 1 : 1; a.ultimoDia = d; }
    a.dias[d] = (a.dias[d] || 0) + Math.max(10, Math.min(600, segundos));
    const ks = Object.keys(a.dias); if (ks.length > 400) for (const k of ks.sort().slice(0, ks.length - 400)) delete a.dias[k];
  }
  function guardarPalavra(a, p) {
    const termo = String(p?.termo || "").trim(); if (!termo || termo.length > 60) return;
    const ja = a.palavras.find((x) => norm(x.termo) === norm(termo));
    if (ja) { ja.vistas = (ja.vistas || 1) + 1; return; }
    a.palavras.push({ id: crypto.randomBytes(4).toString("hex"), termo, traducao: String(p.traducao || "").slice(0, 80), exemplo: String(p.exemplo || "").slice(0, 160), caixa: 1, proxima: Date.now() + DIA, vistas: 1, criada: Date.now() });
    if (a.palavras.length > 3000) a.palavras.splice(0, a.palavras.length - 3000);
  }
  function guardarErro(a, e) {
    const errado = String(e?.errado || "").trim(), certo = String(e?.certo || "").trim(); if (!errado || !certo || norm(errado) === norm(certo)) return;
    const ja = a.erros.find((x) => norm(x.errado) === norm(errado) || (norm(x.certo) === norm(certo) && x.regra === e.regra));
    if (ja) { ja.vezes = (ja.vezes || 1) + 1; ja.caixa = 1; ja.proxima = Date.now() + DIA; return; }
    a.erros.push({ id: crypto.randomBytes(4).toString("hex"), errado: errado.slice(0, 160), certo: certo.slice(0, 160), explicacao: String(e.explicacao || "").slice(0, 300), regra: String(e.regra || "").slice(0, 60), vezes: 1, caixa: 1, proxima: Date.now() + DIA, criado: Date.now() });
    if (a.erros.length > 1500) a.erros.splice(0, a.erros.length - 1500);
  }
  const vencidos = (lista, n) => lista.filter((x) => (x.proxima || 0) <= Date.now()).sort((x, y) => (x.proxima || 0) - (y.proxima || 0)).slice(0, n);

  function perfilTexto(a) {
    const I = idi(a);
    return [
      `Idioma: ${I.nome} (${I.lingua}). Nível: ${a.nivel || "ainda não avaliado (comece simples e vá ajustando)"}.`,
      a.objetivo ? `Objetivo do aluno: ${a.objetivo}.` : "",
      a.area ? `Área de trabalho: ${a.area} (use vocabulário e exemplos desse ramo).` : "",
      a.erros.length ? `Erros frequentes: ${[...a.erros].sort((x, y) => y.vezes - x.vezes).slice(0, 6).map((e) => `"${e.errado}"→"${e.certo}"`).join("; ")}.` : "",
    ].filter(Boolean).join("\n");
  }

  // Como um bom professor age (vale para a conversa livre e para a aula guiada).
  const PEDAGOGIA = (a) => {
    const nv = a.nivel || "A2"; const baixo = ["A1", "A2", ""].includes(a.nivel || "");
    return `COMO VOCÊ ENSINA (você é professor, não só um parceiro de conversa):
- Objetivo claro: cada interação serve ao objetivo da aula/unidade atual. Diga o que o aluno vai conseguir fazer ao final ("hoje você vai conseguir…").
- Faça o aluno produzir: pergunte, peça para ele tentar, completar, reformular. Fale pouco (no máximo 3 frases curtas por vez) e devolva a vez com UMA pergunta ou tarefa.
- Não entregue a resposta de cara: se ele errar, primeiro dê uma pista (andaime): mostre onde está o erro, dê a primeira letra/palavra ou um exemplo parecido. Só mostre a resposta certa na 2ª tentativa.
- Correção: corrija o que atrapalha a comunicação e o que é foco da aula; deslizes pequenos fora do foco, só reformule a frase dele do jeito certo (sem apontar). Máximo 2 correções explícitas por vez.
- Confira se ele entendeu com perguntas de checagem (ex.: "Uso 'did' no passado ou no presente?"), não com "entendeu?".
- Ajuste a dificuldade: 2 erros seguidos → simplifique (frases menores, mais exemplos, mais português); 3 acertos seguidos → aumente (menos ajuda, frases maiores, pergunta aberta).
- Português: ${baixo ? "use bastante português para explicar (aluno iniciante), o idioma só nos exemplos e na prática" : nv.startsWith("B") ? "explique em português só o que for difícil; conduza a aula no idioma" : "conduza tudo no idioma; português só se ele pedir"}.
- Elogie de forma específica ("ótimo uso do 'have been'!"), nunca genérica; erro é normal, mostre progresso.
- Use a vida e o trabalho dele nos exemplos; recicle palavras e erros antigos do caderno dele.
- Ensine pronúncia quando houver risco (som que brasileiro erra), com dica prática em português.
- Nunca diga qual IA ou empresa está por trás de você.`;
  };
  const REGRAS = (a) => {
    const I = idi(a); const nv = a.nivel || "A2";
    return `Você é ${a.nomeProfessor || "o professor"} de ${I.nome}, paciente, animado e exigente na medida certa, ensinando um brasileiro.
${perfilTexto(a)}
${PEDAGOGIA(a)}
Nesta conversa de prática:
- Fale no ${I.nome} no nível ${nv} e sempre termine com UMA pergunta para ele continuar falando.
- Ensine 1 a 3 palavras/expressões úteis por mensagem, de preferência do ramo dele.
- Se o aluno escrever em português, ajude a dizer aquilo no ${I.nome} e peça para ele repetir.
Responda APENAS um JSON: {"resposta":"sua fala no ${I.nome}","traducao":"tradução da sua fala em português","correcoes":[{"errado":"","certo":"","explicacao":"em português","regra":"nome curto da regra"}],"palavras":[{"termo":"","traducao":"","exemplo":""}],"dica":"dica curta em português ou vazio","nivel_estimado":"A1|A2|B1|B2|C1|C2 ou vazio"}`;
  };

  // ---------------- conversa de prática ----------------
  async function conversar({ id = "dono", texto, situacao, segundos = 60 }) {
    const a = aluno(id); if (situacao) a.situacao = situacao;
    const sit = SITUACOES.find((s) => s.id === a.situacao) || SITUACOES[0];
    const msgs = [
      { role: "system", content: REGRAS(a) + (sit.id !== "livre" ? `\nSituação de prática: ${sit.nome}. Faça o papel da outra pessoa (entrevistador, cliente, atendente…) de forma realista.` : "") },
      ...a.conversa.slice(-12).map((m) => ({ role: m.de === "aluno" ? "user" : "assistant", content: m.de === "aluno" ? m.texto : JSON.stringify({ resposta: m.texto }) })),
      { role: "user", content: String(texto || "").slice(0, 2000) },
    ];
    const j = json(await chamarIA(msgs, "conversa"));
    const resposta = String(j.resposta || "").trim() || "…";
    for (const c of (Array.isArray(j.correcoes) ? j.correcoes : []).slice(0, 3)) guardarErro(a, c);
    for (const p of (Array.isArray(j.palavras) ? j.palavras : []).slice(0, 3)) guardarPalavra(a, p);
    if (j.nivel_estimado && NIVEIS.includes(j.nivel_estimado) && !a.nivel) a.nivel = j.nivel_estimado;
    a.conversa.push({ de: "aluno", texto: String(texto).slice(0, 1000), ts: Date.now() }, { de: "professor", texto: resposta, ts: Date.now() });
    a.conversa = a.conversa.slice(-40);
    marcarDia(a, segundos); gravar();
    return { resposta, traducao: String(j.traducao || ""), correcoes: (j.correcoes || []).slice(0, 3), palavras: (j.palavras || []).slice(0, 3), dica: String(j.dica || ""), audio: await audio(a, resposta) };
  }

  // ---------------- nivelamento (5 perguntas, a última avalia) ----------------
  async function nivelamento({ id = "dono", resposta = "" }) {
    const a = aluno(id); a.teste ||= { passo: 0, respostas: [] };
    if (resposta) a.teste.respostas.push(String(resposta).slice(0, 800));
    const I = idi(a);
    if (a.teste.respostas.length >= 5) {
      const j = json(await chamarIA([{ role: "system", content: `Você avalia o nível de ${I.nome} (QECR A1–C2) de um brasileiro. Responda só JSON: {"nivel":"A1|A2|B1|B2|C1|C2","pontos_fortes":"em português","melhorar":"em português, 2 a 3 itens","erros":[{"errado":"","certo":"","explicacao":"","regra":""}]}` }, { role: "user", content: a.teste.respostas.map((r, i) => `Resposta ${i + 1}: ${r}`).join("\n") }], "conversa"));
      a.nivel = NIVEIS.includes(j.nivel) ? j.nivel : "A2"; delete a.plano; delete a.licao;
      for (const e of (j.erros || []).slice(0, 6)) guardarErro(a, e);
      a.historico.push({ data: hoje(), nivel: a.nivel }); delete a.teste; marcarDia(a, 300); gravar();
      return { fim: true, nivel: a.nivel, pontos_fortes: j.pontos_fortes || "", melhorar: j.melhorar || "" };
    }
    const n = a.teste.respostas.length;
    const PERG = [
      "Apresente-se: seu nome, de onde você é e o que faz no trabalho.",
      "Descreva o que você fez ontem, do começo ao fim do dia.",
      "Quais são seus planos para os próximos meses? Por quê?",
      "Conte um problema que você resolveu no trabalho e como resolveu.",
      "Na sua opinião, a tecnologia está mudando o seu ramo? Explique.",
    ];
    let pergunta = PERG[n];
    try { const j = json(await chamarIA([{ role: "system", content: `Traduza para ${I.nome} natural e responda só JSON {"p":"..."}` }, { role: "user", content: PERG[n] }], "rapido")); if (j.p) pergunta = j.p; } catch {}
    gravar();
    return { fim: false, passo: n + 1, total: 5, pergunta, ajuda: PERG[n], audio: await audio(a, pergunta) };
  }

  // ---------------- aula do dia (revisão espaçada + conteúdo novo + exercício) ----------------
  async function aulaDoDia({ id = "dono" } = {}) {
    const a = aluno(id); const I = idi(a);
    const revPal = vencidos(a.palavras, 5), revErr = vencidos(a.erros, 3);
    const j = json(await chamarIA([{ role: "system", content: `Você prepara uma aula diária de 10 minutos de ${I.nome} para um brasileiro. ${perfilTexto(a)}
Responda só JSON: {"titulo":"tema curto em português","frase_do_dia":{"texto":"frase útil no ${I.nome}","traducao":"","quando_usar":"em português"},"palavras_novas":[{"termo":"","traducao":"","exemplo":""}],"mini_dialogo":"4 a 6 falas curtas no ${I.nome}, do dia a dia do trabalho dele","exercicios":[{"pergunta":"em português ou no idioma","resposta":"resposta esperada"}],"desafio":"uma tarefa curta para ele responder falando ou escrevendo"}
Use 3 palavras novas e 3 exercícios. Inclua nos exercícios a revisão destes itens (se houver): palavras ${JSON.stringify(revPal.map((p) => p.termo))}; erros ${JSON.stringify(revErr.map((e) => e.certo))}.` }, { role: "user", content: `Aula de ${hoje()}` }], "conversa"));
    for (const p of (j.palavras_novas || []).slice(0, 5)) guardarPalavra(a, p);
    a.aulaAtual = { data: hoje(), exercicios: (j.exercicios || []).slice(0, 5), revisao: { palavras: revPal.map((p) => p.id), erros: revErr.map((e) => e.id) } };
    gravar();
    const texto = [
      `📚 Aula de ${I.nome} — ${j.titulo || "hoje"}`,
      j.frase_do_dia?.texto ? `\n💬 Frase do dia: "${j.frase_do_dia.texto}"\n(${j.frase_do_dia.traducao || ""}) — ${j.frase_do_dia.quando_usar || ""}` : "",
      (j.palavras_novas || []).length ? "\n🆕 Palavras:\n" + j.palavras_novas.map((p) => `• ${p.termo} — ${p.traducao}${p.exemplo ? `\n  “${p.exemplo}”` : ""}`).join("\n") : "",
      j.mini_dialogo ? `\n🎭 Diálogo:\n${j.mini_dialogo}` : "",
      (j.exercicios || []).length ? "\n✍️ Exercícios (responda aqui):\n" + j.exercicios.map((e, i) => `${i + 1}. ${e.pergunta}`).join("\n") : "",
      j.desafio ? `\n🎯 Desafio: ${j.desafio}` : "",
      `\n🔥 Sequência: ${a.sequencia || 0} dia(s)`,
    ].filter(Boolean).join("\n");
    return { texto, titulo: j.titulo || "", frase: j.frase_do_dia || null, palavras: j.palavras_novas || [], exercicios: (j.exercicios || []).map((e) => e.pergunta), audio: j.frase_do_dia?.texto ? await audio(a, j.frase_do_dia.texto) : null };
  }
  async function corrigirAula({ id = "dono", respostas }) {
    const a = aluno(id); const au = a.aulaAtual; if (!au?.exercicios?.length) return { texto: "Não há aula aberta. Peça a aula do dia." };
    const j = json(await chamarIA([{ role: "system", content: `Corrija os exercícios de ${idi(a).nome} de um aluno brasileiro, com gentileza, em português. Responda só JSON: {"acertos":0,"total":0,"comentarios":["por exercício, curto"],"correcoes":[{"errado":"","certo":"","explicacao":"","regra":""}],"incentivo":"1 frase"}` }, { role: "user", content: JSON.stringify({ exercicios: au.exercicios, respostas_do_aluno: String(respostas || "").slice(0, 3000) }) }], "conversa"));
    for (const c of (j.correcoes || []).slice(0, 5)) guardarErro(a, c);
    // revisão espaçada: acertou bem → itens revisados sobem de caixa; senão voltam para a 1
    const bom = (j.total ? j.acertos / j.total : 0) >= 0.67;
    for (const pid of au.revisao?.palavras || []) { const p = a.palavras.find((x) => x.id === pid); if (p) { p.caixa = bom ? Math.min(6, (p.caixa || 1) + 1) : 1; p.proxima = Date.now() + INTERVALOS[p.caixa] * DIA; } }
    for (const eid of au.revisao?.erros || []) { const e = a.erros.find((x) => x.id === eid); if (e) { e.caixa = bom ? Math.min(6, (e.caixa || 1) + 1) : 1; e.proxima = Date.now() + INTERVALOS[e.caixa] * DIA; } }
    delete a.aulaAtual; marcarDia(a, 300); gravar();
    return { texto: `✅ ${j.acertos ?? "?"} de ${j.total ?? au.exercicios.length}\n${(j.comentarios || []).map((c, i) => `${i + 1}. ${c}`).join("\n")}\n\n${j.incentivo || ""}`.trim(), acertos: j.acertos, total: j.total };
  }

  // ---------------- PLANO DE ESTUDOS (programa por nível, como num curso) ----------------
  async function planoDeEstudos({ id = "dono", refazer = false } = {}) {
    const a = aluno(id); const I = idi(a);
    if (a.plano?.unidades?.length && a.plano.nivel === (a.nivel || "A1") && a.plano.idioma === a.idioma && !refazer) return a.plano;
    const j = json(await chamarIA([{ role: "system", content: `Você é coordenador pedagógico de um curso de ${I.nome} para brasileiros (QECR). Monte o programa do nível ${a.nivel || "A1"} para este aluno. ${a.objetivo ? "Objetivo: " + a.objetivo + "." : ""} ${a.area ? "Área de trabalho: " + a.area + "." : ""}
Responda só JSON: {"unidades":[{"titulo":"curto em português","objetivo":"Consigo … (o que o aluno vai conseguir fazer, em português)","gramatica":"ponto gramatical principal","vocabulario":"tema de vocabulário","funcao":"função comunicativa (ex.: pedir informações)","situacao":"situação real de uso, de preferência do trabalho dele"}]}
Faça 8 unidades em ordem de dificuldade, cada uma de 2 a 3 aulas.` }, { role: "user", content: "Programa do nível" }], "conversa"));
    a.plano = { idioma: a.idioma, nivel: a.nivel || "A1", criado: Date.now(), atual: 0, unidades: (j.unidades || []).slice(0, 12).map((u, k) => ({ n: k + 1, titulo: String(u.titulo || "Unidade " + (k + 1)), objetivo: String(u.objetivo || ""), gramatica: String(u.gramatica || ""), vocabulario: String(u.vocabulario || ""), funcao: String(u.funcao || ""), situacao: String(u.situacao || ""), aulas: 0, dominio: 0 })) };
    gravar(); return a.plano;
  }

  // ---------------- AULA GUIADA (uma etapa por vez, esperando o aluno, como numa aula de verdade) ----------------
  const ETAPAS = [
    { id: "aquecimento", nome: "Aquecimento", oque: "retome a última aula/lição de casa (se houver) e faça 1–2 perguntas pessoais ligadas ao tema; ative o que ele já sabe" },
    { id: "apresentacao", nome: "Explicação", oque: "apresente o ponto da aula com 2–3 exemplos do mundo dele, explique de forma simples e faça 1 pergunta de checagem de entendimento" },
    { id: "pratica", nome: "Prática guiada", oque: "exercícios curtos, UM por vez (completar, transformar, traduzir, escolher), com pista antes da resposta; 4 a 6 itens; suba a dificuldade quando ele acertar" },
    { id: "livre", nome: "Prática livre", oque: "role-play da situação da unidade: você faz o papel da outra pessoa; ele precisa usar o ponto da aula; corrija no fim de cada fala dele só o essencial" },
    { id: "fechamento", nome: "Fechamento", oque: "resuma o que ele aprendeu (o que ele agora consegue fazer), elogie algo específico, aponte 1 coisa para melhorar e passe uma lição de casa curta (1 tarefa)" },
  ];
  async function aulaGuiada({ id = "dono", texto = "", comecar = false, segundos = 60 }) {
    const a = aluno(id); const I = idi(a);
    const plano = await planoDeEstudos({ id });
    const u = plano.unidades[Math.min(plano.atual, plano.unidades.length - 1)];
    if (comecar || !a.licao) a.licao = { unidade: u.n, etapa: 0, inicio: Date.now(), turnos: 0, acertosSeguidos: 0, errosSeguidos: 0, notas: [], historico: [] };
    const L = a.licao; const et = ETAPAS[L.etapa];
    const ajuste = L.errosSeguidos >= 2 ? "AJUSTE: ele errou 2 vezes seguidas — simplifique agora." : L.acertosSeguidos >= 3 ? "AJUSTE: ele acertou 3 seguidas — aumente a dificuldade." : "";
    const casa = a.licaoDeCasa && L.etapa === 0 ? `Lição de casa passada: ${a.licaoDeCasa}` : "";
    const sistema = `Você é ${a.nomeProfessor || "o professor"} de ${I.nome} dando uma AULA particular, etapa por etapa.
${perfilTexto(a)}
${PEDAGOGIA(a)}
UNIDADE ${u.n}/${plano.unidades.length}: ${u.titulo} — objetivo: ${u.objetivo}
Gramática: ${u.gramatica} · Vocabulário: ${u.vocabulario} · Função: ${u.funcao} · Situação: ${u.situacao}
ETAPA ATUAL (${L.etapa + 1}/${ETAPAS.length}) — ${et.nome}: ${et.oque}.
${casa}
${ajuste}
${L.notas.length ? "Observações desta aula: " + L.notas.slice(-4).join("; ") : ""}
Conduza SÓ esta etapa. Quando o objetivo da etapa tiver sido cumprido pelo aluno (não por você), marque etapa_concluida=true e já faça a abertura da próxima etapa na mesma fala.
Responda APENAS JSON: {"fala":"o que você diz agora (curto; termina com pergunta/tarefa para ele, exceto no fim da aula)","traducao":"tradução das partes no idioma, se ajudar","avaliacao":"certo|parcial|errado|nao_se_aplica","competencia":"fala|escrita|gramatica|vocabulario|compreensao","etapa_concluida":false,"correcoes":[{"errado":"","certo":"","explicacao":"","regra":""}],"palavras":[{"termo":"","traducao":"","exemplo":""}],"observacao":"nota curta para você mesmo sobre o desempenho dele","licao_de_casa":"só no fechamento","resumo":"só no fechamento: o que ele aprendeu"}`;
    const msgs = [{ role: "system", content: sistema }, ...L.historico.slice(-14), { role: "user", content: comecar || !texto ? "(o aluno abriu a aula)" : String(texto).slice(0, 2000) }];
    const j = json(await chamarIA(msgs, "conversa"));
    const fala = String(j.fala || "").trim() || "…";
    // avaliação → dificuldade e competências
    if (j.avaliacao === "certo") { L.acertosSeguidos++; L.errosSeguidos = 0; } else if (j.avaliacao === "errado") { L.errosSeguidos++; L.acertosSeguidos = 0; } else if (j.avaliacao === "parcial") { L.acertosSeguidos = 0; }
    const comp = ["fala", "escrita", "gramatica", "vocabulario", "compreensao"].includes(j.competencia) ? j.competencia : null;
    if (comp && j.avaliacao !== "nao_se_aplica") { a.competencias ||= {}; const v = j.avaliacao === "certo" ? 100 : j.avaliacao === "parcial" ? 60 : 20; a.competencias[comp] = Math.round((a.competencias[comp] ?? 50) * 0.8 + v * 0.2); }
    for (const c of (j.correcoes || []).slice(0, 2)) guardarErro(a, c);
    for (const p of (j.palavras || []).slice(0, 3)) guardarPalavra(a, p);
    if (j.observacao) L.notas.push(String(j.observacao).slice(0, 160));
    L.historico.push({ role: "user", content: texto || "(abriu a aula)" }, { role: "assistant", content: JSON.stringify({ fala }) });
    L.historico = L.historico.slice(-20); L.turnos++;
    let fim = false;
    if (j.etapa_concluida) { L.etapa++; L.acertosSeguidos = 0; L.errosSeguidos = 0; }
    if (L.etapa >= ETAPAS.length) {
      fim = true;
      if (j.licao_de_casa) a.licaoDeCasa = String(j.licao_de_casa).slice(0, 400);
      u.aulas = (u.aulas || 0) + 1;
      // domínio da unidade: média das competências + aulas dadas; com 2+ aulas e domínio ≥ 70 → próxima unidade
      const media = Object.values(a.competencias || {}).reduce((s, v, _, arr) => s + v / arr.length, 0) || 50;
      u.dominio = Math.round(Math.min(100, media * 0.7 + Math.min(u.aulas, 3) * 10));
      if (u.aulas >= 2 && u.dominio >= 70 && plano.atual < plano.unidades.length - 1) plano.atual++;
      else if (u.aulas >= 2 && u.dominio >= 70 && plano.atual >= plano.unidades.length - 1) { const nx = NIVEIS[NIVEIS.indexOf(a.nivel || "A1") + 1]; if (nx) { a.historico.push({ data: hoje(), nivel: nx }); a.nivel = nx; delete a.plano; } }
      a.aulasDadas = (a.aulasDadas || 0) + 1;
      a.ultimaAula = { data: hoje(), unidade: u.n, titulo: u.titulo, resumo: String(j.resumo || ""), casa: a.licaoDeCasa || "" };
      delete a.licao;
    }
    marcarDia(a, segundos); gravar();
    return { fala, traducao: String(j.traducao || ""), etapa: fim ? ETAPAS.length : (a.licao?.etapa ?? 0) + 1, etapas: ETAPAS.length, etapaNome: fim ? "Aula concluída" : ETAPAS[Math.min(a.licao?.etapa ?? 0, ETAPAS.length - 1)].nome, unidade: { n: u.n, titulo: u.titulo, objetivo: u.objetivo }, correcoes: (j.correcoes || []).slice(0, 2), palavras: (j.palavras || []).slice(0, 3), fim, licaoDeCasa: fim ? a.licaoDeCasa || "" : "", resumo: fim ? String(j.resumo || "") : "", audio: await audio(a, fala.replace(/\([^)]*\)/g, "").slice(0, 600)) };
  }

  // ---------------- áudio (pronúncia) ----------------
  async function audio(a, texto) {
    if (!falar || !texto) return null;
    try {
      const nome = crypto.createHash("sha1").update(a.idioma + "|" + texto).digest("hex").slice(0, 16) + ".mp3";
      const f = path.join(DIR, "audios", nome);
      if (!fs.existsSync(f)) await falar(String(texto).slice(0, 1200), idi(a).voz, f);
      // limpa áudios com mais de 7 dias
      try { for (const x of fs.readdirSync(path.join(DIR, "audios"))) { const p = path.join(DIR, "audios", x); if (Date.now() - fs.statSync(p).mtimeMs > 7 * DIA) fs.rmSync(p, { force: true }); } } catch {}
      return nome;
    } catch (e) { log("professor: áudio " + e.message); return null; }
  }
  const arquivoAudio = (nome) => (/^[a-f0-9]{16}\.mp3$/.test(String(nome)) ? path.join(DIR, "audios", nome) : "");

  // ---------------- progresso ----------------
  function progresso(id = "dono") {
    const a = aluno(id); const semana = []; for (let i = 6; i >= 0; i--) { const d = new Date(Date.now() - i * DIA).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }); semana.push({ dia: d, minutos: Math.round((a.dias[d] || 0) / 60) }); }
    const dominadas = a.palavras.filter((p) => (p.caixa || 1) >= 4).length;
    return { idioma: a.idioma, idiomaNome: idi(a).nome, nivel: a.nivel || "", objetivo: a.objetivo, area: a.area, sequencia: a.ultimoDia === hoje() || a.ultimoDia === new Date(Date.now() - DIA).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }) ? a.sequencia : 0,
      minutosSemana: semana.reduce((s, x) => s + x.minutos, 0), semana, palavras: a.palavras.length, dominadas, paraRevisar: vencidos(a.palavras, 999).length + vencidos(a.erros, 999).length,
      errosFrequentes: [...a.erros].sort((x, y) => y.vezes - x.vezes).slice(0, 5).map(({ errado, certo, explicacao, vezes }) => ({ errado, certo, explicacao, vezes })),
      plano: a.plano ? { atual: a.plano.atual, unidades: a.plano.unidades.map(({ n, titulo, objetivo, aulas, dominio }) => ({ n, titulo, objetivo, aulas, dominio })) } : null,
      competencias: a.competencias || {}, aulasDadas: a.aulasDadas || 0, aulaEmAndamento: a.licao ? { etapa: a.licao.etapa + 1, etapas: ETAPAS.length } : null, ultimaAula: a.ultimaAula || null, licaoDeCasa: a.licaoDeCasa || "",
      aulaDiaria: !!a.aulaDiaria, horario: a.horario, situacao: a.situacao, situacoes: SITUACOES, idiomas: Object.entries(IDIOMAS).map(([id, x]) => ({ id, nome: x.nome })), conversa: a.conversa.slice(-20) };
  }
  function configurar({ id = "dono", ...c }) {
    const a = aluno(id);
    if (c.idioma && IDIOMAS[c.idioma] && c.idioma !== a.idioma) { a.idioma = c.idioma; a.nivel = ""; a.conversa = []; }
    if (c.nivel && NIVEIS.includes(c.nivel) && c.nivel !== a.nivel) { a.nivel = c.nivel; delete a.plano; delete a.licao; }
    for (const k of ["objetivo", "area", "nomeProfessor"]) if (typeof c[k] === "string") a[k] = c[k].slice(0, 200);
    if (typeof c.aulaDiaria === "boolean") a.aulaDiaria = c.aulaDiaria;
    if (/^\d{2}:\d{2}$/.test(String(c.horario || ""))) a.horario = c.horario;
    if (c.situacao && SITUACOES.some((s) => s.id === c.situacao)) a.situacao = c.situacao;
    if (c.limparConversa) a.conversa = [];
    gravar(); return progresso(id);
  }

  // aula diária automática no horário escolhido (uma vez por dia)
  setInterval(async () => {
    const hm = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
    for (const a of Object.values(alunos)) {
      if (!a.aulaDiaria || a.aulaEnviada === hoje() || hm < a.horario) continue;
      a.aulaEnviada = hoje(); gravar();
      try {
        const pl = await planoDeEstudos({ id: a.id }); const u = pl.unidades[pl.atual];
        publicar(`Aula de ${idi(a).nome}`, `📚 Hora da aula de ${idi(a).nome}!\nUnidade ${u.n}: ${u.titulo}\n🎯 ${u.objetivo}${a.licaoDeCasa ? "\n📝 Traga a lição de casa: " + a.licaoDeCasa : ""}\n🔥 Sequência: ${a.sequencia || 0} dia(s)\n\nAbra o Professor de idiomas e toque em "Começar aula" (uns 15 minutos).`, a.id);
      } catch (e) { log("professor: aula do dia " + e.message); }
    }
  }, 60000).unref?.();

  // ferramenta do agente (WhatsApp, Telegram, painel): o dono pede "aula de inglês", "vamos praticar"…
  const ferramenta = { nome: "idiomas", descricao: "PROFESSOR DE IDIOMAS do dono (inglês, espanhol e outros). aula_guiada = AULA de verdade, etapa por etapa (comece com texto vazio; depois mande exatamente o que o aluno respondeu e devolva a fala do professor SEM resumir; continue usando aula_guiada até ela terminar); plano = programa do curso; aula = aula do dia (mostre o texto como veio); corrigir = corrige as respostas dos exercícios da aula; praticar = conversa de prática (mande o que o dono disse; devolva a resposta do professor + correções); nivelamento = teste de nível (5 respostas); progresso; configurar (idioma, objetivo, area, aulaDiaria, horario).", esquema: { type: "object", properties: { acao: { type: "string", enum: ["aula_guiada", "aula", "corrigir", "praticar", "nivelamento", "progresso", "plano", "configurar"] }, texto: { type: "string" }, idioma: { type: "string", enum: Object.keys(IDIOMAS) }, objetivo: { type: "string" }, area: { type: "string" }, aulaDiaria: { type: "boolean" }, horario: { type: "string" }, situacao: { type: "string", enum: SITUACOES.map((s) => s.id) } }, required: ["acao"] } };
  async function usar(a = {}) {
    if (a.acao === "aula_guiada") { const r = await aulaGuiada({ texto: a.texto || "", comecar: !a.texto && !aluno("dono").licao }); return [`[${r.etapaNome} ${Math.min(r.etapa, r.etapas)}/${r.etapas} · Unidade ${r.unidade.n}: ${r.unidade.titulo}]`, r.fala, r.traducao ? `(${r.traducao})` : "", ...r.correcoes.map((c) => `✏️ ${c.errado} → ${c.certo}: ${c.explicacao}`), r.fim && r.licaoDeCasa ? "📝 Lição de casa: " + r.licaoDeCasa : ""].filter(Boolean).join("\n"); }
    if (a.acao === "plano") { const p = await planoDeEstudos({}); return `Programa ${p.nivel}:\n` + p.unidades.map((u, k) => `${k === p.atual ? "▶" : u.aulas ? "✓" : "·"} ${u.n}. ${u.titulo} — ${u.objetivo}`).join("\n"); }
    if (a.acao === "aula") return (await aulaDoDia({})).texto;
    if (a.acao === "corrigir") return (await corrigirAula({ respostas: a.texto })).texto;
    if (a.acao === "praticar") { const r = await conversar({ texto: a.texto || "Hi!", situacao: a.situacao }); return [r.resposta, r.traducao ? `(${r.traducao})` : "", ...r.correcoes.map((c) => `✏️ ${c.errado} → ${c.certo}: ${c.explicacao}`), ...r.palavras.map((p) => `🆕 ${p.termo} = ${p.traducao}`), r.dica ? "💡 " + r.dica : ""].filter(Boolean).join("\n"); }
    if (a.acao === "nivelamento") { const r = await nivelamento({ resposta: a.texto || "" }); return r.fim ? `Seu nível: ${r.nivel}\n✅ ${r.pontos_fortes}\n🎯 ${r.melhorar}` : `Pergunta ${r.passo}/${r.total}: ${r.pergunta}\n(${r.ajuda})`; }
    if (a.acao === "configurar") { const p = configurar(a); return `Pronto: ${p.idiomaNome}, nível ${p.nivel || "a avaliar"}${p.aulaDiaria ? `, aula diária às ${p.horario}` : ""}.`; }
    const p = progresso(); return `${p.idiomaNome} — nível ${p.nivel || "a avaliar"} · 🔥 ${p.sequencia} dia(s) · ${p.minutosSemana} min nesta semana · ${p.palavras} palavras (${p.dominadas} dominadas) · ${p.paraRevisar} para revisar`;
  }

  return { conversar, nivelamento, aulaDoDia, corrigirAula, aulaGuiada, planoDeEstudos, progresso, configurar, arquivoAudio, ferramenta, usar, SITUACOES, IDIOMAS };
}
