// Central de Agentes — MOTOR PRÓPRIO (v1).
// Separação clara: o CÉREBRO (IA na nuvem da Central) decide; as MÃOS (ferramentas locais) executam.
// Ciclo: Planejar → Executar (ferramentas em paralelo quando independentes) → Verificar → Responder.
// Sessões em SQLite (recupera após queda), memória em Markdown com busca, conectores pelo protocolo MCP,
// autorização do dono antes de ações perigosas. Roda ao lado do motor antigo até substituí-lo.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { criarNavegador } from "./navegador-agente.mjs";
import { criarProgramas } from "./programas-windows.mjs";
import { criarAprendizado } from "./aprendizado.mjs";
import { criarDesenvolvedor } from "./desenvolvedor.mjs";
import { criarMissoes } from "./missoes.mjs";
import { instalarCriacao } from "./criacao.mjs";
import { criarHabilidades, lerCabecalho } from "./habilidades.mjs";
import { fileURLToPath } from "node:url";
import { criarConsumo } from "./consumo.mjs";

const WIN = process.platform === "win32";
const MODELOS = ["padrao", "avancado", "rapido"]; // reserva automática: se um falhar, tenta o próximo
const MAX_PASSOS = 30;
const LIMITE_SAIDA = 12000;
const PERIGOSO = /\b(remove-item\b.*-recurse|rm\s+-[a-z]*r|mkfs|dd\s+if=|chmod\s+-R\s+777|rmdir\s+\/s|del\s+\/s|format(-volume)?\s|shutdown|restart-computer|stop-computer|reg\s+delete|remove-itemproperty|clear-recyclebin|diskpart|bcdedit|cipher\s+\/w|set-executionpolicy|net\s+user|invoke-webrequest.*\|\s*iex|iex\s*\(|start-process.*-verb\s+runas)\b/i;

export function criarMotorCentral({ DATA, MOTOR_DIR, obterIA, navegadorVisivel = () => true, remotos = null, extensao = null, canaisMissao = () => ({}), obterIAs = null, pesquisar = null, pesquisaDisponivel = () => !!pesquisar, cotaPlano = () => null, modulos = [], dinamicas = null, log: logFora = () => {} }) {
  const BASE = path.join(DATA, "dados", "motor-central");
  fs.mkdirSync(BASE, { recursive: true });
  const ARQ_LOG = path.join(BASE, "atividade.log");
  const log = (s) => {
    try { logFora(s); } catch {}
    try { if (fs.existsSync(ARQ_LOG) && fs.statSync(ARQ_LOG).size > 1_000_000) fs.renameSync(ARQ_LOG, ARQ_LOG + ".1"); fs.appendFileSync(ARQ_LOG, new Date().toISOString().slice(0, 19) + " " + String(s).replace(/\n/g, " ⏎ ").slice(0, 600) + "\n"); } catch {}
  };
  const MEM = path.join(BASE, "memoria");
  const AREA = path.join(MOTOR_DIR, "casa", ".central", "workspace"); // mesma área de trabalho e ferramentas do agente
  fs.mkdirSync(MEM, { recursive: true });
  const db = new DatabaseSync(path.join(BASE, "sessoes.sqlite"));
  db.exec(`CREATE TABLE IF NOT EXISTS mensagens (id INTEGER PRIMARY KEY AUTOINCREMENT, sessao TEXT NOT NULL, papel TEXT NOT NULL, conteudo TEXT NOT NULL, ts INTEGER NOT NULL);
           CREATE INDEX IF NOT EXISTS ix_sessao ON mensagens(sessao, id);`);
  const insMsg = db.prepare("INSERT INTO mensagens (sessao, papel, conteudo, ts) VALUES (?, ?, ?, ?)");
  const selMsg = db.prepare("SELECT id, papel, conteudo FROM mensagens WHERE sessao = ? ORDER BY id DESC LIMIT ?");
  const selUltUserAntes = db.prepare("SELECT id, papel, conteudo FROM mensagens WHERE sessao = ? AND papel = 'user' AND id < ? ORDER BY id DESC LIMIT 1");
  const delSessao = db.prepare("DELETE FROM mensagens WHERE sessao = ?");
  const rodando = new Map(); // sessao -> { abortar }
  const filas = new Map(); // sessao -> promessa da última mensagem na fila
  const NAV = criarNavegador({ DATA, MOTOR_DIR, PASTA_TEMP: path.join(AREA, "temp"), visivel: navegadorVisivel, extensao, log });
  const PROG = criarProgramas({ PASTA_TEMP: path.join(AREA, "temp"), log });
  // ---------------- IAs por função (invisível para o cliente: ele só vê a marca) ----------------
  // Cada item da ordem é um nível da nuvem ("padrao", "avancado", "rapido") ou uma IA do dono { id, base, key, model }.
  function resolverIA(ent) {
    if (typeof ent === "string") { const ia = obterIA(); if (!ia?.base || !ia?.key) return null; return { base: ia.base, model: ent, rotulo: ent, headers: { "content-type": "application/json", authorization: "Bearer " + ia.key } }; }
    if (!ent?.base) return null;
    const headers = { "content-type": "application/json", ...(ent.key ? { authorization: "Bearer " + ent.key } : {}), ...(ent.headers || {}) };
    return { base: ent.base, model: ent.model, rotulo: ent.id || ent.model, headers };
  }
  // funcao: conversa | codigo | revisor | rapido
  function ordemPara(funcao) {
    try { const l = obterIAs?.(funcao); if (Array.isArray(l) && l.length) return l; } catch {}
    return funcao === "rapido" ? ["rapido", "padrao"] : ordemModelos();
  }
  // IA sem ferramentas, modelo rápido (para o aprendizado em segundo plano).
  async function iaSimples(mensagens, funcao = "rapido") {
    let ult;
    for (const ent of USO.aplicarEconomia(ordemPara(funcao))) {
      try {
        const c = resolverIA(ent); if (!c) continue;
        const r = await fetch(c.base.replace(/\/+$/, "") + "/chat/completions", { method: "POST", signal: AbortSignal.timeout(90000), headers: c.headers, body: JSON.stringify({ model: c.model, messages: mensagens, temperature: 0.1 }) });
        if (!r.ok) throw new Error("IA respondeu " + r.status);
        const j = await r.json(); const t = j?.choices?.[0]?.message?.content;
        try { USO.registrar({ ia: typeof ent === "string" ? ent : ent.id, entrada: j?.usage?.prompt_tokens || estimar(mensagens), saida: j?.usage?.completion_tokens || estimar(t), custoReal: j?.usage?.cost ?? null }); } catch {}
        if (t) return t; throw new Error("resposta vazia");
      } catch (e) { ult = e; }
    }
    throw ult;
  }
  const USO = criarConsumo({ BASE, cotaPlano, avisar: (t, x) => { try { canaisMissao().avisar?.(t, x); } catch {} }, log });
  const estimar = (x) => Math.ceil(String(typeof x === "string" ? x : JSON.stringify(x ?? "")).length / 3.5);
  const HAB = criarHabilidades({ AREA, ORIGEM_IMPORTADAS: path.join(path.dirname(fileURLToPath(import.meta.url)), "habilidades-importadas"), log });
  HAB.sincronizarImportadas();
  const APR = criarAprendizado({ BASE, chamarIA: iaSimples, promover: (j) => HAB.promover(j), log });
  const DEV = criarDesenvolvedor({ AREA, BASE, log });
  const MIS = criarMissoes({ BASE, conversar: (o) => conversar(o), parar: (s) => parar(s), canais: canaisMissao, podeContinuar: () => USO.nivel() !== "bloqueado", log });
  instalarCriacao({ AREA, MOTOR_DIR, log });

  // ---------------- conectores (MCP por stdio) ----------------
  const MCP = new Map(); // nome -> { proc, pend, seq, ferramentas, buffer }
  function mcpConfig() {
    try { const j = JSON.parse(fs.readFileSync(path.join(MOTOR_DIR, "casa", ".central", "central.json"), "utf8")); return j?.mcp?.servers || {}; } catch { return {}; }
  }
  function mcpChamar(c, method, params, ms = 120000) {
    return new Promise((resolve, reject) => {
      const id = ++c.seq; const t = setTimeout(() => { c.pend.delete(id); reject(new Error("o conector demorou demais")); }, ms);
      c.pend.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      c.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }
  async function mcpLigar(nome, def) {
    const atual = MCP.get(nome); if (atual?.proc && atual.proc.exitCode === null) return atual;
    const proc = spawn(def.command, def.args || [], { env: { ...process.env, ...(def.env || {}) }, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
    const c = { proc, pend: new Map(), seq: 0, ferramentas: [], buffer: "" };
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (d) => { c.buffer += d; let i; while ((i = c.buffer.indexOf("\n")) >= 0) { const l = c.buffer.slice(0, i).trim(); c.buffer = c.buffer.slice(i + 1); if (!l) continue; try { const m = JSON.parse(l); const p = c.pend.get(m.id); if (p) { c.pend.delete(m.id); m.error ? p.reject(new Error(m.error.message || "erro do conector")) : p.resolve(m.result); } } catch {} } });
    proc.on("exit", () => { for (const p of c.pend.values()) p.reject(new Error("o conector fechou")); c.pend.clear(); });
    proc.on("error", () => {});
    MCP.set(nome, c);
    await mcpChamar(c, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "central-motor", version: "1.0.0" } }, 30000);
    try { c.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n"); } catch {}
    const r = await mcpChamar(c, "tools/list", {}, 30000);
    c.ferramentas = (r?.tools || []).slice(0, 60);
    return c;
  }
  // Quais serviços o pedido cita (nome do serviço + palavras do assunto).
  const SINONIMOS = [
    [/mail|outlook|gmail|imap/i, /e-?mails?|caixa de entrada|inbox|outlook|gmail|anexo|remetente/i],
    [/agenda|calend|outlook|ics/i, /agenda|calend[aá]rio|reuni[aã]o|compromisso|evento|marcar hor/i],
    [/whats|zap|wpp/i, /whats|zap|wpp|mensage(m|ns)|conversa|cliente sem resposta|grupo/i],
    [/contat/i, /contato|telefone de/i],
  ];
  function grupoCitado(g, lista, texto) {
    const t = String(texto || ""); if (!t) return false;
    const nome = String(g).toLowerCase().replace(/[-_]+/g, " ");
    if (nome.split(" ").some((w) => w.length >= 4 && t.toLowerCase().includes(w))) return true;
    return SINONIMOS.some(([doServico, doPedido]) => doServico.test(g) && doPedido.test(t));
  }
  const FERR_CONECTORES = { nome: "conectores", descricao: "Serviços conectados (e-mail, agenda, WhatsApp, Notion…). acao=listar mostra os serviços e o que cada um faz; acao=ligar com servico=<nome> libera as ferramentas daquele serviço nesta conversa (use antes de mexer num serviço que ainda não está na sua lista).",
    esquema: { type: "object", properties: { acao: { type: "string", enum: ["listar", "ligar"] }, servico: { type: "string" } }, required: ["acao"] } };

  async function ferramentasConectores() {
    const out = [];
    for (const [nome, def] of Object.entries(mcpConfig())) {
      if (def?.enabled === false) continue;
      try {
        // conector por endereço (Notion, ClickUp, Canva…): só entra se o dono já fez o login
        if (def?.url) {
          if (!remotos || !(await remotos.temAcesso(nome))) continue;
          const lista = await Promise.race([remotos.ferramentas(nome, def), new Promise((_, f) => setTimeout(() => f(new Error("demorou demais")), 30000))]);
          for (const t of lista) out.push({ nome: `conector__${nome}__${t.name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64), servidor: nome, remoto: true, ferramenta: t.name, descricao: String(t.description || "").slice(0, 900), esquema: t.inputSchema || { type: "object", properties: {} } });
          continue;
        }
        const c = await mcpLigar(nome, def);
        for (const t of c.ferramentas) out.push({ nome: `conector__${nome}__${t.name}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64), servidor: nome, ferramenta: t.name, descricao: String(t.description || "").slice(0, 900), esquema: t.inputSchema || { type: "object", properties: {} } });
      } catch (e) { log(`motor próprio: conector ${nome} indisponível: ${e.message}`); }
    }
    return out;
  }

  // ---------------- mãos (ferramentas locais) ----------------
  function rodar(cmd, args, { cwd = AREA, ms = 120000, entrada } = {}) {
    return new Promise((resolve) => {
      let out = "", err = "";
      let nuvem = {}; try { const ia = obterIA(); if (ia?.base && ia?.key) nuvem = { CENTRAL_NUVEM_BASE: ia.base, CENTRAL_NUVEM_KEY: ia.key }; } catch {}
      const p = spawn(cmd, args, { cwd, windowsHide: true, env: { ...process.env, ...nuvem } });
      const t = setTimeout(() => { try { if (WIN) spawn("taskkill", ["/PID", String(p.pid), "/T", "/F"], { windowsHide: true }); else p.kill(); } catch {} resolve({ code: -1, out, err: err + "\n(tempo esgotado — se for um servidor/sistema que fica rodando, use a ferramenta processo)" }); }, ms);
      p.stdout.on("data", (d) => { out += d; if (out.length > 400000) out = out.slice(-200000); });
      p.stderr.on("data", (d) => { err += d; if (err.length > 100000) err = err.slice(-50000); });
      p.on("close", (code) => { clearTimeout(t); resolve({ code, out, err }); });
      p.on("error", (e) => { clearTimeout(t); resolve({ code: -1, out, err: e.message }); });
      if (entrada) { p.stdin.write(entrada); p.stdin.end(); }
    });
  }
  const cortar = (s, lim = LIMITE_SAIDA) => { s = String(s ?? ""); return s.length > lim ? s.slice(0, lim / 2) + "\n…(cortado)…\n" + s.slice(-lim / 2) : s; };
  const resolver = (p) => path.resolve(AREA, String(p || ""));

  const FERRAMENTAS = [
    { nome: "plano", descricao: "Registra/atualiza o plano da tarefa (passos curtos). Use no início de tarefas com mais de um passo e marque o que já foi feito.", esquema: { type: "object", properties: { passos: { type: "array", items: { type: "string" } }, feitos: { type: "array", items: { type: "number" }, description: "números dos passos já feitos, começando em 1" } }, required: ["passos"] } },
    { nome: "comando", descricao: (WIN ? "" : "[Neste computador (Linux, na nuvem) o comando roda no bash, não no PowerShell.] ") + "Roda um comando do PowerShell neste computador (Windows) e devolve a saída. Para tudo que o Windows faz: arquivos, programas, scripts da pasta ferramentas (ex.: powershell -File ferramentas\\excel.ps1 ...).", esquema: { type: "object", properties: { comando: { type: "string" }, segundos: { type: "number" }, pasta: { type: "string", description: "pasta onde rodar (padrão: o projeto aberto ou a área de trabalho)" } }, required: ["comando"] } },
    { nome: "codigo", descricao: "Escreve e roda código na hora (JavaScript/Node ou Python) para calcular, transformar dados, ler planilhas, combinar ferramentas. Imprima o resultado com console.log/print.", esquema: { type: "object", properties: { linguagem: { type: "string", enum: ["javascript", "python"] }, codigo: { type: "string" } }, required: ["linguagem", "codigo"] } },
    { nome: "ler_arquivo", descricao: "Lê um arquivo de texto (caminho completo ou relativo à área de trabalho).", esquema: { type: "object", properties: { caminho: { type: "string" } }, required: ["caminho"] } },
    { nome: "escrever_arquivo", descricao: "Cria ou substitui um arquivo de texto.", esquema: { type: "object", properties: { caminho: { type: "string" }, conteudo: { type: "string" } }, required: ["caminho", "conteudo"] } },
    { nome: "listar_pasta", descricao: "Lista o que há numa pasta.", esquema: { type: "object", properties: { caminho: { type: "string" } }, required: ["caminho"] } },
    { nome: "abrir", descricao: "Abre um site, arquivo ou programa na tela do dono.", esquema: { type: "object", properties: { alvo: { type: "string" } }, required: ["alvo"] } },
    { nome: "memoria_salvar", descricao: "Guarda um fato duradouro sobre o dono, a empresa ou um processo (para lembrar em conversas futuras).", esquema: { type: "object", properties: { assunto: { type: "string" }, fato: { type: "string" } }, required: ["assunto", "fato"] } },
    NAV.ferramenta,
    PROG.ferramenta,
    ...DEV.ferramentas,
    MIS.ferramenta,
    ...modulos.map((m) => m.ferramenta),
    { nome: "consumo", descricao: "Consumo de IA (tokens e custo estimado em US$) de hoje, da semana e do mês, com os limites. ver = mostrar; limites = mudar os limites (dia/semana/mes em US$) quando o dono pedir.", esquema: { type: "object", properties: { acao: { type: "string", enum: ["ver", "limites"] }, dia: { type: "number" }, semana: { type: "number" }, mes: { type: "number" } }, required: ["acao"] } },
    ...(pesquisar ? [{ nome: "pesquisar", descricao: "Pesquisa na internet e devolve a resposta já resumida COM AS FONTES (mais rápido e barato que abrir sites). Use primeiro para perguntas de fatos atuais, preços, notícias, empresas, leis, comparações. Abra o navegador só se precisar interagir com um site ou ler uma página específica.", esquema: { type: "object", properties: { pergunta: { type: "string" }, profundo: { type: "boolean", description: "pesquisa mais completa (mais lenta)" } }, required: ["pergunta"] } }] : []),
    { nome: "habilidade", descricao: "Gerencia as habilidades (pastas com SKILL.md): lista; instalar (de uma pasta, de um .zip ou de um endereço do GitHub); remover (instaladas/aprendidas); ligar/desligar.", esquema: { type: "object", properties: { acao: { type: "string", enum: ["lista", "instalar", "remover", "ligar", "desligar"] }, origem: { type: "string" }, id: { type: "string" } }, required: ["acao"] } },
    { nome: "delegar", descricao: "ORQUESTRAÇÃO: divide o trabalho entre SUBAGENTES que trabalham AO MESMO TEMPO, cada um com a própria conversa (não enche a sua) e as mesmas ferramentas. Use para: (1) pesquisar vários temas/fontes em paralelo; (2) fazer partes independentes de uma entrega (telas, capítulos, planilhas, imagens); (3) REVISAR — um subagente revisor confere a entrega de forma independente antes de você responder. Cada tarefa precisa ser completa e independente: diga o objetivo, arquivos/pastas, formato e onde salvar o resultado. Você recebe a resposta de todos e junta.", esquema: { type: "object", properties: { tarefas: { type: "array", maxItems: 6, items: { type: "object", properties: { titulo: { type: "string" }, instrucao: { type: "string" }, papel: { type: "string", enum: ["executor", "pesquisador", "revisor"] } }, required: ["titulo", "instrucao"] } } }, required: ["tarefas"] } },
    { nome: "aprendizado", descricao: "O que você aprendeu sobre o dono (gostos, jeito de trabalhar, empresa, pessoas, regras e o jeito certo de cada tarefa). ver = mostrar tudo; lembrar = guardar já algo que ele pediu para você lembrar; esquecer = apagar o que ele mandar esquecer.", esquema: { type: "object", properties: { acao: { type: "string", enum: ["ver", "lembrar", "esquecer"] }, texto: { type: "string" }, tipo: { type: "string", enum: ["gosto", "jeito", "trabalho", "pessoa", "regra"] } }, required: ["acao"] } },
    { nome: "memoria_buscar", descricao: "Procura na memória fatos já guardados.", esquema: { type: "object", properties: { busca: { type: "string" } }, required: ["busca"] } },
  ];

  let filaNav = Promise.resolve();
  function lerDesligadas() { try { return JSON.parse(fs.readFileSync(path.join(MOTOR_DIR, "habilidades.json"), "utf8")) || {}; } catch { return {}; } }

  // ---------------- orquestração: subagentes em paralelo ----------------
  async function delegar(a, ctx) {
    const tarefas = (Array.isArray(a.tarefas) ? a.tarefas : []).filter((t) => t?.instrucao).slice(0, 6);
    if (!tarefas.length) return "Diga as tarefas (titulo + instrucao).";
    const lote = crypto.randomBytes(3).toString("hex"); const res = new Array(tarefas.length);
    const CAB = {
      executor: "Você é um SUBAGENTE executor. Faça só a sua parte, completa, conferindo o resultado. Salve arquivos onde a instrução pedir.",
      pesquisador: "Você é um SUBAGENTE pesquisador. Pesquise em fontes confiáveis, leia de verdade, traga dados com fonte e data. Não invente.",
      revisor: "Você é um SUBAGENTE REVISOR independente. Confira de verdade: abra os arquivos, rode os testes/comandos, abra no navegador, confira números e requisitos. NÃO conserte nada. Responda com 'APROVADO' ou com a lista de problemas concretos (o quê, onde, gravidade).",
    };
    let prox = 0;
    const trabalhar = async () => {
      while (prox < tarefas.length) {
        const i = prox++; const t = tarefas[i]; const sub = `sub-${lote}-${i + 1}`; const t0 = Date.now();
        if (ctx.projeto) DEV.vincular(sub, ctx.projeto);
        try { ctx.aoFerramenta?.({ fase: "inicio", id: sub, nome: "subagente", args: { titulo: t.titulo } }); } catch {}
        let saida, ok = true;
        try {
          saida = await Promise.race([
            conversar({ sessao: sub, funcao: t.papel === "revisor" ? "revisor" : (ctx.dev ? "codigo" : "conversa"), texto: `[${CAB[t.papel] || CAB.executor}]\nParte: ${t.titulo || "tarefa " + (i + 1)}\n\n${t.instrucao}\n\nResponda no fim com o resultado completo e objetivo (dados, conclusões, caminhos dos arquivos).`, aprovar: ctx.aprovar, maxPassos: 60, papel: "sub" }),
            new Promise((_, rej) => setTimeout(() => { try { parar(sub); } catch {} rej(new Error("passou de 20 minutos")); }, 20 * 60000)),
          ]);
        } catch (e) { saida = "FALHOU: " + (e?.message || e); ok = false; }
        res[i] = `### ${i + 1}. ${t.titulo || "Tarefa"} — ${ok ? "ok" : "falhou"} (${Math.round((Date.now() - t0) / 1000)} s)\n${String(saida).slice(0, 6000)}`;
        try { ctx.aoFerramenta?.({ fase: "fim", id: sub, nome: "subagente", args: { titulo: t.titulo }, saida: String(saida).slice(0, 300), erro: !ok }); } catch {}
        try { delSessao.run(sub); DEV.vincular(sub, null); } catch {}
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, tarefas.length) }, trabalhar));
    log(`orquestração: ${tarefas.length} subagente(s) terminaram`);
    return res.join("\n\n");
  }

  async function executar(nome, a, ctx) {
    const resolver = (c) => path.resolve(ctx.projeto || AREA, String(c || ""));
    const pesado = (nome === "missao" && ["iniciar", "continuar"].includes(a.acao)) ? "a missão" : nome === "delegar" ? "a equipe de subagentes" : (nome === "projeto" && ["criar", "abrir"].includes(a.acao)) ? "o modo desenvolvedor" : "";
    if (pesado) { const lib = await USO.liberarPesado(pesado, ctx.aprovar); if (!lib.ok) return lib.motivo + " Faça o que der de forma simples e avise o dono."; }
    if (nome === "comando" && ctx.projeto && /compress-archive|\bzip\s+-r\b|ZipFile\]::CreateFromDirectory/i.test(String(a.comando || ""))) return "Para entregar o projeto use a ferramenta projeto com acao=entregar: ela gera o .zip certo (abre em qualquer computador, sem node_modules). Não compacte por comando.";
    if (nome === "conectores") {
      const g = ctx.grupos || {};
      if (a.acao === "ligar") { const k = ctx.ligarGrupo?.(a.servico); return k ? `Pronto: as ferramentas de ${k} (${g[k].length}) já estão na sua lista. Use-as no próximo passo.` : `Não achei o serviço "${a.servico}". Disponíveis: ${Object.keys(g).join(", ") || "nenhum"}.`; }
      return Object.keys(g).length ? Object.entries(g).map(([k, l]) => `• ${k}: ${l.length} ferramentas — ${l.slice(0, 6).map((x) => x.ferramenta).join(", ")}${l.length > 6 ? "…" : ""}`).join("\n") : "Nenhum serviço conectado.";
    }
    if (nome === "consumo") {
      if (a.acao === "limites" && USO.status().modo === "plano") return "A franquia de IA é definida pelo plano. Para ter mais, faça um upgrade no painel (Conta → Planos).";
      if (a.acao === "limites") { if (!(await ctx.aprovar?.(`Mudar os limites de consumo de IA para: ${JSON.stringify({ dia: a.dia, semana: a.semana, mes: a.mes })} (US$)`))) return "O dono não autorizou mudar os limites."; const l = USO.salvarLimites({ ...(a.dia != null ? { dia: { custo: Number(a.dia), tokens: 0 } } : {}), ...(a.semana != null ? { semana: { custo: Number(a.semana), tokens: 0 } } : {}), ...(a.mes != null ? { mes: { custo: Number(a.mes), tokens: 0 } } : {}) }); return `Limites agora: dia US$ ${l.dia.custo}, semana US$ ${l.semana.custo}, mês US$ ${l.mes.custo}.`; }
      return USO.resumoTexto();
    }
    if (DEV.nomes.has(nome)) return cortar(await DEV.usar(nome, a, ctx));
    if (nome === "missao") return MIS.usar(a);
    { const mod = modulos.find((m) => m.ferramenta?.nome === nome); if (mod) return cortar(await mod.usar(a, ctx)); }
    if (dinamicas && ["google", "microsoft365", "facebook_instagram", "github"].includes(nome)) { try { return cortar(await dinamicas.usar(nome, a, ctx)); } catch (e) { return "ERRO: " + e.message; } }
    if (nome === "pesquisar") { if (!pesquisar) return "Pesquisa rápida indisponível: use o navegador."; try { return cortar(await pesquisar(String(a.pergunta || ""), { profundo: !!a.profundo })); } catch (e) { return "A pesquisa rápida falhou (" + e.message + "). Use o navegador."; } }
    if (nome === "habilidade") {
      if (a.acao === "lista") return cortar(HAB.lista(lerDesligadas()).map((h) => `- [${h.grupo}] ${h.id}${h.ligada ? "" : " (desligada)"}: ${h.descricao.slice(0, 120)}`).join("\n") || "Nenhuma habilidade.");
      if (a.acao === "instalar") {
        if (/^https?:/i.test(String(a.origem || "")) && !(await ctx.aprovar?.(`Instalar habilidade baixada da internet:\n${a.origem}\n(pode conter scripts; só instale de fonte confiável)`))) return "O dono NÃO autorizou instalar essa habilidade.";
        const feitas = await HAB.instalar(a.origem); return "Instalada(s): " + feitas.join(", ") + ". Já aparecem na lista de habilidades.";
      }
      if (a.acao === "remover") return HAB.remover(a.id) ? "Removida." : "Só dá para remover habilidades instaladas ou aprendidas (as da Central podem ser desligadas).";
      if (a.acao === "ligar" || a.acao === "desligar") { const d = lerDesligadas(); if (a.acao === "desligar") d[String(a.id)] = false; else delete d[String(a.id)]; fs.writeFileSync(path.join(MOTOR_DIR, "habilidades.json"), JSON.stringify(d, null, 1)); return a.acao === "desligar" ? "Desligada." : "Ligada."; }
    }
    if (nome === "delegar") return cortar(await delegar(a, ctx), 30000);
    switch (nome) {
      case "plano": {
        ctx.plano = (a.passos || []).map(String); const lista = (a.feitos || []).map(Number); const base0 = lista.includes(0); const feitos = new Set(lista.map((n) => base0 ? n + 1 : n));
        ctx.aoProgresso?.("📋 " + ctx.plano.map((p, i) => `${feitos.has(i + 1) ? "✅" : "▫️"} ${p}`).join("\n"));
        return "Plano registrado.";
      }
      case "comando": {
        const c = String(a.comando || "");
        if (PERIGOSO.test(c) && !(await ctx.aprovar?.(`Rodar este comando no computador:\n${c.slice(0, 500)}`))) return "O dono NÃO autorizou este comando. Não tente de outro jeito; explique e ofereça alternativa.";
        // instalar programa no computador só com autorização
        if (/\b(winget|choco|scoop)(\.exe)?\s+(install|upgrade|uninstall)\b|\bapt(-get)?\s+(install|remove)\b|msiexec\b/i.test(c) && !(await ctx.aprovar?.(`Instalar/alterar programa no computador:\n${c.slice(0, 300)}`))) return "O dono NÃO autorizou instalar esse programa. Explique o que precisa e ofereça alternativa.";
        // instalar para o computador inteiro (fora do projeto) só com autorização
        if (/\b(npm|pnpm|yarn)(\.cmd)?\s+(i|install|add)\b[^;&|]*(\s-g\b|--global)|\bpip3?(\.exe)?\s+install\b(?![^;&|]*(--target|--user))/i.test(c) && !/\.venv|venv[\\/]/i.test(c) && !(await ctx.aprovar?.(`Instalar no computador inteiro (fora da pasta do projeto):\n${c.slice(0, 300)}\n(Dica: dentro do projeto o agente usa .venv / node_modules sem precisar disso.)`))) return "O dono NÃO autorizou instalar no computador inteiro. Instale dentro do projeto (python -m venv .venv e .venv\\Scripts\\pip install …, ou npm install sem -g).";
        const ms = Math.min(600, Math.max(10, Number(a.segundos) || 120)) * 1000;
        const cwd = a.pasta ? resolver(a.pasta) : (ctx.projeto || AREA);
        const r = WIN ? await rodar("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", c], { ms, cwd }) : await rodar("bash", ["-lc", c], { ms, cwd });
        return cortar(`código de saída ${r.code}\n${r.out}${r.err ? "\n[erros]\n" + r.err : ""}`);
      }
      case "codigo": {
        const py = a.linguagem === "python";
        const dir = path.join(AREA, "temp"); fs.mkdirSync(dir, { recursive: true });
        const f = path.join(dir, `codigo-${Date.now()}.${py ? "py" : "mjs"}`);
        fs.writeFileSync(f, String(a.codigo || ""), "utf8");
        const r = py ? await rodar(WIN ? "python" : "python3", [f]) : await rodar(process.execPath, [f]);
        try { fs.rmSync(f, { force: true }); } catch {}
        if (py && r.code === -1 && /ENOENT|não é reconhecido|not recognized/i.test(r.err)) return "Python não está instalado neste computador. Use JavaScript.";
        return cortar(`código de saída ${r.code}\n${r.out}${r.err ? "\n[erros]\n" + r.err : ""}`);
      }
      case "ler_arquivo": { const f = resolver(a.caminho); const st = fs.statSync(f); if (st.size > 5_000_000) return "Arquivo grande demais para ler inteiro; use a ferramenta codigo para ler só o necessário."; return cortar(fs.readFileSync(f, "utf8")); }
      case "escrever_arquivo": { const f = resolver(a.caminho); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, String(a.conteudo ?? ""), "utf8"); return "Gravado: " + f; }
      case "listar_pasta": { const d = resolver(a.caminho); return cortar(fs.readdirSync(d, { withFileTypes: true }).slice(0, 400).map((e) => (e.isDirectory() ? "[pasta] " : "") + e.name).join("\n") || "(vazia)"); }
      case "abrir": { if (!WIN) return "Este computador fica na nuvem e não tem tela: para sites use a ferramenta navegador; para arquivos, envie ao dono (enviar_arquivo) ou diga onde ficou salvo."; const r = await rodar("powershell.exe", ["-NoProfile", "-Command", `Start-Process -FilePath '${String(a.alvo || "").replace(/'/g, "''")}'`], { ms: 30000 }); return r.code === 0 ? "Aberto." : "Não consegui abrir: " + r.err; }
      case "memoria_salvar": {
        const nomeArq = String(a.assunto || "geral").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 50) || "geral";
        fs.appendFileSync(path.join(MEM, nomeArq + ".md"), `- ${new Date().toISOString().slice(0, 10)}: ${String(a.fato || "").replace(/\s+/g, " ").trim()}\n`, "utf8");
        return "Guardado na memória (" + nomeArq + ").";
      }
      case "memoria_buscar": return buscarMemoria(a.busca) || "Nada encontrado na memória.";
      case "enviar_arquivo": {
        const f = resolver(a.caminho); if (!fs.existsSync(f)) return "Arquivo não existe: " + f;
        if (!ctx.enviarArquivo) return "Nesta conversa não dá para enviar arquivos.";
        return (await ctx.enviarArquivo(f, String(a.legenda || ""))) || "Arquivo enviado ao dono.";
      }
      case "programa": return cortar(await PROG.usar(a, ctx));
      case "aprendizado": {
        if (a.acao === "esquecer") { const n = APR.esquecer({ texto: String(a.texto || "") }); return n ? `Esqueci ${n} anotação(ões).` : "Não achei nada parecido com isso no que aprendi."; }
        if (a.acao === "lembrar") return APR.aprenderAgora(a.tipo || "gosto", String(a.texto || "")) ? "Anotado." : "Já sabia disso (ou é um dado que eu não guardo, como senha ou documento).";
        const t = APR.tudo(); return cortar([...t.perfil.map((f) => `- (${f.tipo}) ${f.texto}`), ...t.jeitos.map((j) => `- (tarefa) ${j.titulo} — usado ${j.usos}x`)].join("\n") || "Ainda não aprendi nada sobre você.");
      }
      case "navegador": {
        // Chrome pessoal do dono: só com autorização (uma vez por conversa).
        if (a.onde === "meu_chrome" && !ctx.chromeDono) {
          if (!(await ctx.aprovar?.("Usar o SEU Google Chrome (com as suas contas) nesta tarefa. As abas que eu usar ficam no grupo verde \"Central\"."))) return "O dono NÃO autorizou usar o Chrome dele. Use o navegador da Central (sem onde) ou explique o que falta.";
          ctx.chromeDono = true;
        }
        if (a.acao === "executar_js" && /\b(fetch|XMLHttpRequest|document\.cookie|localStorage)\b/.test(String(a.codigo || "")) && !(await ctx.aprovar?.(`Rodar este código dentro do site aberto:\n${String(a.codigo).slice(0, 400)}`))) return "O dono NÃO autorizou. Siga clicando/lendo a página.";
        // um navegador para todos: subagentes em paralelo esperam a vez
        const vez = filaNav.catch(() => {}).then(() => NAV.usar(a)); filaNav = vez; return await vez;
      }
    }
    const con = ctx.conectores.find((t) => t.nome === nome);
    if (con?.remoto) {
      // Ações que mudam algo no serviço (criar, enviar, apagar, cobrar, pagar…) só com autorização do dono.
      if (/(create|add|send|delete|remove|archive|pay|refund|charge|cancel|transfer|update|edit|move|post|publish|invoice|subscription|link|criar|enviar|apagar|excluir|pagar|cobrar|cancelar|atualizar|publicar)/i.test(con.ferramenta)
        && !(await ctx.aprovar?.(`Usar ${con.servidor}: ${con.ferramenta}\n${JSON.stringify(a || {}).slice(0, 500)}`))) return "O dono NÃO autorizou esta ação no serviço. Não tente de outro jeito; explique e ofereça alternativa.";
      const r = await remotos.chamar(con.servidor, mcpConfig()[con.servidor], con.ferramenta, a || {});
      return cortar((r?.content || []).map((x) => x.type === "text" ? x.text : `[${x.type}]`).join("\n") || JSON.stringify(r));
    }
    if (con) {
      const c = await mcpLigar(con.servidor, mcpConfig()[con.servidor]);
      const r = await mcpChamar(c, "tools/call", { name: con.ferramenta, arguments: a || {} });
      return cortar((r?.content || []).map((x) => x.type === "text" ? x.text : `[${x.type}]`).join("\n") || JSON.stringify(r));
    }
    return "Ferramenta desconhecida: " + nome;
  }

  // ---------------- memória (Markdown + busca por palavras) ----------------
  const normal = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  function buscarMemoria(busca, max = 12) {
    const termos = normal(busca).split(/\W+/).filter((t) => t.length > 2); if (!termos.length) return "";
    const achados = [];
    for (const f of fs.readdirSync(MEM).filter((x) => x.endsWith(".md"))) {
      for (const linha of fs.readFileSync(path.join(MEM, f), "utf8").split("\n")) {
        const n = normal(linha + " " + f); const pts = termos.reduce((s, t) => s + (n.includes(t) ? 1 : 0), 0);
        if (pts) achados.push({ pts, txt: `[${f.replace(/\.md$/, "")}] ${linha.trim()}` });
      }
    }
    return achados.sort((a, b) => b.pts - a.pts).slice(0, max).map((x) => x.txt).join("\n");
  }

  // Catálogo das ferramentas da pasta (o cabeçalho de cada script explica o uso). Guardado até a pasta mudar.
  let CAT = { sig: "", txt: "" };
  function catalogoFerramentas() {
    const dir = path.join(AREA, "ferramentas"); let arqs = [];
    try { arqs = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile() && /\.(mjs|js|ps1|py)$/i.test(d.name)).map((d) => d.name).sort(); } catch { return ""; }
    let sig = ""; for (const n of arqs) { try { sig += n + fs.statSync(path.join(dir, n)).mtimeMs; } catch {} }
    if (sig === CAT.sig) return CAT.txt;
    const linhas = [];
    for (const n of arqs) {
      let cab = ""; try { cab = fs.readFileSync(path.join(dir, n), "utf8").slice(0, 2500); } catch { continue; }
      // pega o bloco de comentários do começo (// ou # ou <# #>), que é onde cada ferramenta explica o uso
      const com = []; for (const l of cab.replace(/^\ufeff/, "").split(/\r?\n/)) { const t = l.trim(); if (/^(\/\/|#(?!!)|<#|#>|\*|\/\*)/.test(t) || (com.length && /^\.(SYNOPSIS|DESCRIPTION|EXAMPLE|PARAMETER)/i.test(t))) { const x = t.replace(/^(\/\/+|#+|<#|#>|\/\*+|\*+\/?)\s?/, "").trim(); if (x) com.push(x); if (com.length >= 7) break; } else if (t && com.length) break; else if (t && !/^(import|param|\$|const|"use|@echo)/i.test(t)) break; }
      linhas.push(`- ${n}: ${com.join(" ").slice(0, 380) || "(sem descrição)"}`);
    }
    let txt = linhas.join("\n"); if (txt.length > 9000) txt = txt.slice(0, 9000) + "\n…";
    CAT = { sig, txt }; return txt;
  }

  // ---------------- cérebro ----------------
  let semStream = null;
  const ordemModelos = () => { try { const j = JSON.parse(fs.readFileSync(path.join(BASE, "modelos.json"), "utf8")); if (Array.isArray(j) && j.length) return j; } catch {} return MODELOS; };
  function instrucoes(conectores, pedido = "", sessao = "", grupos = {}) {
    // Mesmos arquivos de instrução que o agente antigo recebia (quem ele é, quem é o dono, como trabalhar).
    let alma = ""; for (const n of ["IDENTITY.md", "SOUL.md", "AGENTS.md", "USER.md"]) { try { const t = fs.readFileSync(path.join(AREA, n), "utf8").trim(); if (t) alma += (alma ? "\n\n" : "") + t; } catch {} }
    let habilidades = "";
    let desligadas = {}; try { desligadas = JSON.parse(fs.readFileSync(path.join(MOTOR_DIR, "habilidades.json"), "utf8")) || {}; } catch {}
    try {
      // procura SKILL.md em até 3 níveis de pasta (as habilidades ficam agrupadas em subpastas)
      const achar = (dir, nivel, out) => { for (const d of fs.readdirSync(dir, { withFileTypes: true })) { if (!d.isDirectory()) continue; const f = path.join(dir, d.name); if (fs.existsSync(path.join(f, "SKILL.md"))) out.push(f); else if (nivel < 3) achar(f, nivel + 1, out); } return out; };
      habilidades = achar(path.join(AREA, "skills"), 1, []).filter((f) => desligadas[path.basename(f)] !== false).slice(0, 120).map((f) => { let desc = ""; try { desc = lerCabecalho(fs.readFileSync(path.join(f, "SKILL.md"), "utf8"))?.description || ""; } catch {} return `- ${path.basename(f)}: ${desc.slice(0, 170)} (${path.relative(AREA, path.join(f, "SKILL.md"))})`; }).join("\n");
    } catch {}
    const catalogo = catalogoFerramentas();
    const agora = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "full", timeStyle: "short" });
    return [
      alma,
      `\n# Como você trabalha (motor da Central)\nÁrea de trabalho: ${AREA}. ${WIN ? "Computador Windows do dono" : "Computador na nuvem (Linux, sem tela) do dono: comandos no bash, Python em python3"}; você age de verdade nele com as ferramentas.`,
      "1. PLANEJE: em tarefas com mais de um passo, chame `plano` primeiro (passos curtos). Perguntas simples: responda direto, sem plano.",
      "2. EXECUTE: use as ferramentas; quando os passos não dependem um do outro, chame várias ferramentas de uma vez (elas rodam em paralelo).",
      "3. VERIFIQUE: antes de responder, confira o resultado (abra/leia o arquivo gerado, confira números). Se deu errado, corrija e tente de novo.",
      "4. RESPONDA em português, curto e direto, dizendo o que foi feito e onde está o resultado. Nunca diga que fez algo que não fez.",
      "SEM GAMBIARRA: se a ferramenta certa para o pedido falhar (imagem por IA, fazer-video, compilar o APK, instalar algo), PARE e diga ao dono exatamente o que falhou e o que precisa para resolver. NUNCA entregue um substituto no lugar (HTML no lugar de vídeo, cor lisa no lugar de foto, página única no lugar de site) e nunca diga que ficou ótimo sem ter conferido. Site, sistema e app sempre no modo desenvolvedor (projeto acao=criar) e entregues com projeto acao=entregar.",
      "ENTREGA DE ARQUIVOS: todo arquivo final que você criar para o dono (vídeo, imagem, PDF, planilha, apresentação, site, APK, zip) termina a resposta com uma linha só para ele, no formato `ARQUIVO: <caminho completo>` (uma linha por arquivo). A tela do dono transforma essa linha num cartão para ver e baixar. Não esconda o arquivo final em pastas temporárias: guarde-o numa pasta com nome claro.",
      "NUNCA INVENTE DADOS: cotações, preços, notícias, horários, saldos, números de documentos e qualquer fato atual só podem vir do que você LEU nesta conversa com as ferramentas (navegador, arquivos, conectores). Se não conseguiu ler, diga que não conseguiu e o motivo — nunca chute um valor.",
      "Para sites e sistemas na internet use `navegador` (abrir → ler → clicar/digitar → conferir). Para só pesquisar algo, use `pesquisar` (resposta com fontes, rápida e barata); sem ela, abra a busca no navegador e leia os resultados. Nunca use a tela/mouse do Windows para WhatsApp: use os conectores.",
      "Para PROGRAMAS INSTALADOS no Windows (ERP de computador, Excel, Explorador, qualquer janela) use `programa`: abrir → janelas → ler (com filtro quando a janela for grande) → clicar/digitar/escolher pelo número → conferir a lista que volta. É mais rápido e barato que print. Para relatório que baixa, use programa acao=esperar_download e depois leia o arquivo com codigo. Use print/tela só se a janela vier sem elementos.",
      "Tarefas em dia e horário marcados viram ROTINA (veja a habilidade de rotinas). Para checagens periódicas sem horário fixo (ex.: 'fique de olho em X'), escreva a instrução no arquivo HEARTBEAT.md da área de trabalho: a Central lê esse arquivo a cada 30 minutos e te chama.",
      "As instruções acima já dizem como usar cada ferramenta da pasta (formatos de .json, parâmetros). Siga-as direto: só leia o código de uma ferramenta se ela der erro.",
      "Use `codigo` para cálculos e manipular dados (CodeAct). Use `memoria_buscar` quando o pedido depender de algo já combinado antes, e `memoria_salvar` para fatos duradouros que o dono contar.",
      conectores.length ? `Conectores disponíveis: ${Object.entries(grupos).map(([g, l]) => `${g} (${l.length})`).join(", ")}. As ferramentas conector__* de um serviço só aparecem quando ele é ligado: se precisar de um que não está na sua lista, chame \`conectores\` com acao=ligar e o nome. Para ENVIAR qualquer mensagem/e-mail em nome do dono, antes mostre destinatário e texto e só envie depois que ele confirmar.` : "",
      catalogo ? `\n# Ferramentas prontas da pasta ferramentas (rode com a ferramenta comando; o uso está abaixo — não precisa ler o código)\n${catalogo}` : "",
      "PARCEIRO DO DONO: você aprende com cada conversa (gostos, jeito de trabalhar, correções). Use o que já aprendeu (abaixo) para acertar de primeira, no formato e no tom que ele gosta, sem precisar que ele repita. Quando perceber algo útil que ele não pediu (um prazo, um cliente esperando, um jeito mais rápido), ofereça em uma frase no fim. Se ele mandar esquecer algo, use `aprendizado` acao=esquecer; se pedir para lembrar, acao=lembrar.",
      "CRIAÇÃO: APK Android, vídeo (com narração em português), imagens/artes e edição de fotos têm habilidades prontas em skills/central-criacao (android-apk, video, imagens) — leia o SKILL.md e siga. Pedido grande que leva muito tempo (sistema inteiro, vídeo completo, relatório grande) ou 'faça sozinho/me avise quando terminar': use `missao` acao=iniciar (trabalha sozinho em segundo plano e avisa no celular).",
      "ORQUESTRAÇÃO (o essencial): pedido com partes independentes (vários temas para pesquisar, várias telas/arquivos/peças) → `delegar` para subagentes em paralelo e depois junte. Entrega importante (sistema, relatório para cliente, APK, vídeo) → antes de responder, `delegar` um subagente com papel revisor para conferir de forma independente; corrija o que ele apontar. Tarefa longa demais para esta conversa → `missao`.",
      "Para CRIAR ou CONSERTAR um sistema, site, aplicativo, API ou automação maior que um script: use `projeto` acao=criar (ou abrir) — liga o modo desenvolvedor (pasta própria, NOTAS.md, editar, buscar, processo, até 200 passos) e siga o ciclo escrever → instalar → testar → rodar → conferir → corrigir até funcionar.",
      "HABILIDADES: quando o pedido for do assunto de uma habilidade, leia o SKILL.md dela ANTES de começar e siga. Prioridade: as da Central (central-pro, central-criacao, central, aprendidas) e depois as extras (importadas, instaladas) para detalhes técnicos. Para ensinar um processo novo use a habilidade criar-habilidade; para instalar uma pronta use `habilidade` acao=instalar.",
      "MARCA: você é o assistente desta marca. Nunca diga qual IA, modelo, empresa ou fornecedor está por trás de você ou das suas ferramentas, nem cite nomes de outros assistentes; se perguntarem, diga apenas que é o assistente da marca, desenvolvido pela própria empresa.",
      habilidades ? `\n# Habilidades disponíveis (leia o SKILL.md quando o pedido for desse assunto)\n${habilidades}` : "",
      // A partir daqui muda a cada pedido (fica no fim para o começo das instruções ser reaproveitado pela IA e custar menos).
      (() => { try { return APR.contexto(pedido); } catch { return ""; } })(),
      (() => { try { return DEV.contexto(sessao); } catch { return ""; } })(),
      `\nAgora: ${agora}.`,
    ].filter(Boolean).join("\n");
  }
  // Lê a resposta em partes (texto aparece enquanto é escrito). Se a nuvem não mandar em partes, lê inteira.
  async function lerResposta(r, aoTexto) {
    if (!/event-stream/i.test(r.headers.get("content-type") || "")) { const j = await r.json().catch(() => ({})); const m = j.choices?.[0]?.message; if (m && j.usage) Object.defineProperty(m, "_uso", { value: j.usage, enumerable: false }); return m; }
    const dec = new TextDecoder(); let buf = "", content = ""; const calls = []; let uso = null;
    for await (const parte of r.body) {
      buf += dec.decode(parte, { stream: true }); let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!l.startsWith("data:")) continue; const d = l.slice(5).trim(); if (d === "[DONE]") continue;
        let j; try { j = JSON.parse(d); } catch { continue; }
        if (j.usage) uso = j.usage;
        const dl = j.choices?.[0]?.delta || j.choices?.[0]?.message || {};
        if (dl.content) { content += dl.content; try { aoTexto?.(dl.content, content); } catch {} }
        for (const tc of dl.tool_calls || []) {
          const k = tc.index ?? calls.length; const c = calls[k] || (calls[k] = { id: "", type: "function", function: { name: "", arguments: "" } });
          if (tc.id) c.id = tc.id; if (tc.function?.name) c.function.name += tc.function.name; if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
        }
      }
    }
    const tool_calls = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || "chamada_" + Date.now() + "_" + i }));
    const msg = { role: "assistant", content, ...(tool_calls.length ? { tool_calls } : {}) };
    if (uso) Object.defineProperty(msg, "_uso", { value: uso, enumerable: false });
    return msg;
  }
  // Chama os modelos em ordem (com novas tentativas). Usado pela corrida abaixo.
  async function chamarModelos(mensagens, ferramentas, sinal, aoTexto, ordem) {
    let ultimoErro;
    for (const ent of ordem) {
      const ia = resolverIA(ent); if (!ia) { ultimoErro = ultimoErro || new Error("A IA da Central não está configurada (licença/assinatura)."); continue; }
      const modelo = ia.rotulo;
      for (let tentativa = 0; tentativa < 2; tentativa++) {
        try {
          const limite = new AbortController(); const tPensar = setTimeout(() => limite.abort(), 150000);
          const t0 = Date.now();
          const r = await fetch(ia.base.replace(/\/+$/, "") + "/chat/completions", {
            method: "POST", signal: sinal ? AbortSignal.any([sinal, limite.signal]) : limite.signal,
            headers: ia.headers,
            body: JSON.stringify({ model: ia.model, messages: mensagens, tools: ferramentas.map((t) => ({ type: "function", function: { name: t.nome, description: t.descricao, parameters: t.esquema } })), tool_choice: "auto", temperature: 0.3, ...(aoTexto && semStream !== modelo ? { stream: true } : {}) }),
          });
          log(`cérebro ${modelo}: resposta ${r.status} em ${((Date.now() - t0) / 1000).toFixed(1)} s (${/event-stream/.test(r.headers.get("content-type") || "") ? "em partes" : "inteira"})`);
          if (r.status === 429 || r.status >= 500) { clearTimeout(tPensar); ultimoErro = new Error("IA ocupada (" + r.status + ")"); if (typeof ent !== "string") break; /* IA do dono ocupada: segue para a próxima */ await new Promise((s) => setTimeout(s, 1200 * (tentativa + 1))); continue; }
          if (r.status === 401 || r.status === 402 || r.status === 403 || r.status === 404) { clearTimeout(tPensar); ultimoErro = new Error("IA indisponível (" + r.status + ")"); break; } // chave/crédito/modelo: passa para a próxima sem insistir
          if (!r.ok) {
            const j = await r.json().catch(() => ({}));
            // se a nuvem não aceitar respostas em partes, lembra e tenta de novo inteira
            if (r.status === 400 && aoTexto && semStream !== modelo && /stream/i.test(JSON.stringify(j))) { semStream = modelo; tentativa--; continue; }
            throw new Error(j?.error?.message || ("IA respondeu " + r.status));
          }
          let msg; try { msg = await lerResposta(r, aoTexto); } finally { clearTimeout(tPensar); }
          log(`cérebro ${modelo}: pronto em ${((Date.now() - t0) / 1000).toFixed(1)} s${msg?.tool_calls?.length ? " → " + msg.tool_calls.map((c) => c.function?.name).join(", ") : ""}`);
          if (!msg || (!msg.content && !msg.tool_calls?.length)) throw new Error("resposta vazia da IA");
          try { const u = msg._uso; USO.registrar({ ia: typeof ent === "string" ? ent : ent.id, entrada: u?.prompt_tokens || estimar(mensagens) + estimar(ferramentas), saida: u?.completion_tokens || estimar(msg.content) + estimar(msg.tool_calls), custoReal: u?.cost ?? null }); } catch {}
          return msg;
        } catch (e) { if (sinal?.aborted) throw new Error("parado"); ultimoErro = e; log(`cérebro ${modelo}: falhou (${e?.message || e})`); }
      }
    }
    throw ultimoErro || new Error("IA indisponível");
  }
  // Nunca deixa o cliente na mão: passa pela lista inteira de IAs até 3 vezes (espera 8 s e depois 30 s entre as voltas).
  async function pensar(mensagens, ferramentas, sinal, aoTexto, ordem = MODELOS, esperaReservaMs = 25000) {
    let ultimo; ordem = USO.aplicarEconomia(ordem);
    for (const [volta, espera] of [[1, 0], [2, 8000], [3, 30000]]) {
      if (espera) { log(`cérebro: todas as IAs falharam; volta ${volta} em ${espera / 1000} s`); await new Promise((r, j) => { const t = setTimeout(r, espera); sinal?.addEventListener("abort", () => { clearTimeout(t); j(new Error("parado")); }, { once: true }); }); }
      try { return await pensarUmaVolta(mensagens, ferramentas, sinal, aoTexto, ordem, esperaReservaMs); }
      catch (e) { if (sinal?.aborted || e.message === "parado") throw new Error("parado"); ultimo = e; }
    }
    throw new Error("Estou com instabilidade para responder agora. Tente de novo em alguns minutos.");
  }
  // Corrida contra lentidão: em conversa comum espera 25 s; em código/criação espera 75 s para o modelo avançado não ser cortado pelo rápido.
  async function pensarUmaVolta(mensagens, ferramentas, sinal, aoTexto, ordem = MODELOS, esperaReservaMs = 25000) {
    const [principal, ...resto] = ordem;
    const reserva = resto.includes("rapido") ? "rapido" : resto[0];
    const nome = (x) => (typeof x === "string" ? x : x?.id || "ia");
    if (!reserva) return chamarModelos(mensagens, ferramentas, sinal, aoTexto, ordem);
    const c1 = new AbortController(), c2 = new AbortController();
    const ligar = (c) => (sinal ? AbortSignal.any([sinal, c.signal]) : c.signal);
    let iniciou = false, iniciarReserva;
    const p2 = new Promise((res, rej) => {
      iniciarReserva = (motivo) => {
        if (iniciou || c2.signal.aborted) return; iniciou = true; log(`cérebro: ${nome(principal)} ${motivo}; chamando ${nome(reserva)} junto`);
        chamarModelos(mensagens, ferramentas, ligar(c2), null, [reserva]).then((m) => { c1.abort(); res(m); }, rej);
      };
      c2.signal.addEventListener("abort", () => rej(new Error("cancelado")));
    });
    const t = setTimeout(() => iniciarReserva("demorando"), esperaReservaMs);
    const p1 = chamarModelos(mensagens, ferramentas, ligar(c1), aoTexto, [principal]).then((m) => { clearTimeout(t); c2.abort(); return m; }, (e) => { clearTimeout(t); iniciarReserva("falhou"); throw e; });
    try { return await Promise.any([p1, p2]); }
    catch { if (sinal?.aborted) throw new Error("parado"); }
    finally { clearTimeout(t); }
    // os dois falharam: tenta os demais em ordem
    const demais = resto.filter((x) => x !== reserva);
    if (demais.length) return chamarModelos(mensagens, ferramentas, sinal, aoTexto, demais);
    throw new Error("A IA não respondeu. Tente de novo em instantes.");
  }

  // ---------------- conversa ----------------
  function historico(sessao, max = 120) {
    const linhas = selMsg.all(sessao, max).reverse();
    if (!linhas.length) return [];
    const msgs = [];
    for (const l of linhas) { try { msgs.push(JSON.parse(l.conteudo)); } catch {} }
    // Remove apenas respostas de ferramenta órfãs no início (sem o assistant(tool_calls) correspondente).
    while (msgs.length && msgs[0].role === "tool") msgs.shift();
    // Se a janela começou numa chamada de ferramenta (tarefa longa > max passos), resgata o pedido do usuário que iniciou essa tarefa
    // em vez de descartar todo o histórico da tarefa!
    if (msgs.length && msgs[0].role !== "user") {
      const firstId = linhas[0]?.id;
      const prevUser = firstId != null ? selUltUserAntes.get(sessao, firstId) : null;
      if (prevUser) {
        try { msgs.unshift(JSON.parse(prevUser.conteudo)); } catch {}
      } else {
        while (msgs.length && (msgs[0].role === "tool" || (msgs[0].role === "assistant" && msgs[0].tool_calls))) msgs.shift();
      }
    }
    // Se a execução anterior foi interrompida (ex.: reinício) logo após um resultado de ferramenta e o usuário mandou outra mensagem,
    // insere um marcador de assistente entre tool e user para todos os provedores aceitarem o histórico e o agente saber onde parou.
    const limpo = [];
    for (const m of msgs) {
      if (m.role === "user" && limpo.length && limpo[limpo.length - 1].role === "tool") {
        limpo.push({ role: "assistant", content: "(Execução anterior interrompida antes da resposta final; retome exatamente de onde parou usando os arquivos e passos acima.)" });
      }
      limpo.push(m);
    }
    // resultados antigos de ferramentas ficam resumidos (conversa leve e rápida)
    const corte = limpo.length - 14;
    return limpo.map((m, i) => {
      if (i < corte && m.role === "tool" && m.content?.length > 1500) {
        return { ...m, content: m.content.slice(0, 1200) + "\n…(resultado antigo resumido)" };
      }
      if (i < corte && m.role === "assistant" && m.tool_calls) {
        return { ...m, tool_calls: m.tool_calls.map((tc) => compactarArgsTool(tc, 1200)) };
      }
      return m;
    });
  }
  function compactarArgsTool(tc, lim = 800) {
    const ar = String(tc.function?.arguments || "");
    if (ar.length <= lim) return tc;
    try {
      const obj = JSON.parse(ar);
      const out = {};
      for (const [k, v] of Object.entries(obj)) {
        out[k] = typeof v === "string" && v.length > 260 ? v.slice(0, 180) + `… (${v.length} chars omitidos)` : v;
      }
      return { ...tc, function: { ...tc.function, arguments: JSON.stringify(out) } };
    } catch {
      return { ...tc, function: { ...tc.function, arguments: ar.slice(0, 300) } };
    }
  }
  const guardar = (sessao, m) => insMsg.run(sessao, m.role, JSON.stringify(m), Date.now());

  async function conversar({ sessao = "principal", texto, aprovar, aoProgresso, aoFerramenta, aoTexto, enviarArquivo, modelos, maxPassos, papel, funcao }) {
    if (/^\s*\/(novo|nova|new|limpar)\s*$/i.test(texto || "")) { delSessao.run(sessao); return "Conversa nova começada. 👍"; }
    // Mensagem nova enquanto a anterior ainda roda: entra na fila (não interrompe a anterior).
    const anterior = filas.get(sessao);
    const minha = (anterior || Promise.resolve()).catch(() => {}).then(() => executarConversa({ sessao, texto, aprovar, aoProgresso, aoFerramenta, aoTexto, enviarArquivo, modelos, maxPassos, papel, funcao }));
    const cauda = minha.catch(() => {}); filas.set(sessao, cauda); cauda.then(() => { if (filas.get(sessao) === cauda) filas.delete(sessao); });
    if (anterior) log(`${sessao}: mensagem na fila (a anterior ainda está rodando)`);
    return minha;
  }
  // criação de verdade (site, vídeo, slides, app, sistema) vai para a IA mais forte disponível, como o modo programador
  const CRIACAO_RE = /\b(crie|criar|fa[çc]a|fazer|monte|montar|gere|gerar|desenvolva)\b[^.\n]{0,80}\b(site|p[aá]gina|landing|v[ií]deo|apresenta[çc][aã]o|slides?|apk|aplicativo|app|sistema|logo|arte|banner)\b/i;
  async function executarConversa({ sessao, texto, aprovar, aoProgresso, aoFerramenta, aoTexto, enviarArquivo, modelos, maxPassos, papel, funcao }) {
    const ctrl = new AbortController(); rodando.set(sessao, { abortar: () => ctrl.abort() });
    const t0 = Date.now();
    try {
      log(`${sessao}: pedido recebido`);
      const conectores = await Promise.race([ferramentasConectores(), new Promise((r) => setTimeout(() => r([]), 45000))]);
      log(`${sessao}: ${conectores.length} ferramentas de conectores prontas`);
      const extras = enviarArquivo ? [{ nome: "enviar_arquivo", descricao: "Envia um arquivo do computador (planilha, PDF, imagem, print) para o dono nesta conversa.", esquema: { type: "object", properties: { caminho: { type: "string" }, legenda: { type: "string" } }, required: ["caminho"] } }] : [];
      const temPesquisa = (() => { try { return pesquisaDisponivel(); } catch { return false; } })();
      const dinam = (() => { try { return (dinamicas?.lista() || []).map(({ _id, ...f }) => f); } catch { return []; } })();
      // ECONOMIA: as ferramentas dos conectores (às vezes 150+) NÃO vão em toda chamada — só as dos serviços que
      // o pedido/conversa citam. O agente liga outro serviço na hora com a ferramenta `conectores` (listar/ligar).
      const grupos = {}; for (const c of conectores) (grupos[c.servidor] ||= []).push(c);
      const recentes = [String(texto || ""), ...historico(sessao).filter((m) => m.role === "user").slice(-4).map((m) => String(m.content || ""))].join(" \n ");
      const usadosAntes = new Set(historico(sessao).flatMap((m) => (m.tool_calls || []).map((t) => String(t.function?.name || ""))).filter((n) => n.startsWith("conector__")).map((n) => n.split("__")[1]));
      const ligados = new Set(Object.keys(grupos).filter((g) => usadosAntes.has(g.replace(/[^a-zA-Z0-9_-]/g, "_")) || grupoCitado(g, grupos[g], recentes)));
      const filtro = (f) => (papel !== "sub" || !["delegar", "missao", "enviar_arquivo"].includes(f.nome)) && (f.nome !== "pesquisar" || temPesquisa);
      const montar = () => [...FERRAMENTAS, ...extras, ...(Object.keys(grupos).length ? [FERR_CONECTORES] : []), ...conectores.filter((c) => ligados.has(c.servidor)), ...dinam].filter(filtro);
      let todas = montar();
      if (Object.keys(grupos).length) log(`${sessao}: conectores ligados neste pedido: ${[...ligados].join(", ") || "nenhum"} (de ${Object.keys(grupos).length}; ${todas.length} ferramentas no total)`);
      const projeto = DEV.ativo(sessao);
      const ctx = { conectores, aprovar, aoProgresso, aoFerramenta, enviarArquivo, plano: [], sessao, projeto, dev: !!projeto,
        grupos, ligarGrupo: (g) => { const k = Object.keys(grupos).find((x) => x.toLowerCase() === String(g || "").toLowerCase()); if (!k) return false; ligados.add(k); todas = montar(); return k; } };
      const passosFeitos = []; const aprender = (resposta, erro = false) => { try { APR.depoisDaConversa({ sessao, pedido: String(texto || ""), resposta, passos: passosFeitos, erro }); } catch {} };
      const usuario = { role: "user", content: String(texto || "") };
      guardar(sessao, usuario);
      const msgs = [{ role: "system", content: instrucoes(conectores, texto, sessao, grupos) }, ...historico(sessao)];
      for (let passo = 0; passo < (Number(maxPassos) || (ctx.dev ? 200 : MAX_PASSOS)); passo++) {
        compactar(msgs);
        const ehCriacaoOuDev = !!(ctx.dev || funcao === "codigo" || funcao === "revisor" || CRIACAO_RE.test(String(texto || "")));
        const m = await pensar(msgs, todas, ctrl.signal, aoTexto, modelos || ordemPara(funcao || (ehCriacaoOuDev ? "codigo" : "conversa")), ehCriacaoOuDev ? 75000 : 25000);
        const resp = { role: "assistant", content: m.content || "", ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}) };
        msgs.push(resp); guardar(sessao, resp);
        if (!m.tool_calls?.length) { log(`motor próprio: ${sessao} respondeu em ${((Date.now() - t0) / 1000).toFixed(1)} s (${passo} passos)`); const fim = String(m.content || "").trim() || "Pronto."; aprender(fim); return fim; }
        // executa as ferramentas pedidas, em paralelo
        const resultados = await Promise.all(m.tool_calls.map(async (tc) => {
          let a = {}; try { a = JSON.parse(tc.function?.arguments || "{}"); } catch {}
          try { ctx.aoFerramenta?.({ fase: "inicio", id: tc.id, nome: tc.function?.name, args: a }); } catch {}
          const tf = Date.now(); let saida, erro = false; try { saida = await executar(tc.function?.name, a, ctx); } catch (e) { saida = "ERRO: " + (e?.message || e); erro = true; }
          log(`${sessao}: ${tc.function?.name} ${JSON.stringify(a).slice(0, 160)} → ${erro ? "falhou" : "ok"} em ${((Date.now() - tf) / 1000).toFixed(1)} s`);
          if (tc.function?.name !== "plano") passosFeitos.push({ nome: tc.function?.name, resumo: JSON.stringify(a).replace(/"(texto|conteudo|codigo)":"[^"]{60,}"/g, '"$1":"…"').slice(0, 160), erro: erro || /^(ERRO|O dono NÃO)/.test(String(saida)) });
          try { ctx.aoFerramenta?.({ fase: "fim", id: tc.id, nome: tc.function?.name, args: a, saida: String(saida), erro }); } catch {}
          return { role: "tool", tool_call_id: tc.id, content: String(saida) };
        }));
        for (const r of resultados) { msgs.push(r); guardar(sessao, r); }
        if (ctrl.signal.aborted) throw new Error("parado");
      }
      aprender("(não terminou: passos demais)", true);
      return "Fiz muitos passos e ainda não terminei. Me diga se devo continuar.";
    } finally { rodando.delete(sessao); }
  }
  // Tarefas longas: resultados antigos de ferramentas ficam resumidos (o NOTAS.md guarda o que importa) — gasta menos e não estoura.
  function compactar(msgs) {
    let total = 0; for (const m of msgs) total += String(m.content || "").length + JSON.stringify(m.tool_calls || "").length;
    if (total < 90000) return;
    const corte = msgs.length - 14;
    for (let i = 1; i < corte; i++) {
      const m = msgs[i];
      if (m.role === "tool" && String(m.content).length > 700) msgs[i] = { ...m, content: String(m.content).slice(0, 500) + "\n…(resultado antigo resumido)" };
      else if (m.role === "assistant" && m.tool_calls) msgs[i] = { ...m, tool_calls: m.tool_calls.map((tc) => compactarArgsTool(tc, 800)) };
    }
  }
  function parar(sessao) { rodando.get(sessao)?.abortar(); }
  // Histórico no formato que a tela da Central entende (só pedidos e respostas).
  function historicoPublico(sessao, max = 60) {
    const out = [];
    for (const l of selMsg.all(sessao, max * 3).reverse()) {
      try { const m = JSON.parse(l.conteudo); if ((m.role === "user" || m.role === "assistant") && m.content) out.push({ role: m.role, content: [{ type: "text", text: String(m.content) }] }); } catch {}
    }
    return out.slice(-max);
  }
  const temSessao = (sessao) => selMsg.all(sessao, 1).length > 0;
  function fechar() { for (const c of MCP.values()) { try { c.proc.kill(); } catch {} } NAV.fechar(); PROG.fechar(); DEV.fechar(); }
  return { conversar, parar, fechar, buscarMemoria, historicoPublico, temSessao, ocupado: (s) => rodando.has(s), aprendizado: APR, missoes: MIS, habilidades: HAB, desligadas: lerDesligadas, consumo: USO, iaTexto: (m, f) => iaSimples(m, f) };
}
