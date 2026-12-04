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

const WIN = process.platform === "win32";
const MODELOS = ["padrao", "avancado", "rapido"]; // reserva automática: se um falhar, tenta o próximo
const MAX_PASSOS = 30;
const LIMITE_SAIDA = 12000;
const PERIGOSO = /\b(remove-item\b.*-recurse|rm\s+-[a-z]*r|mkfs|dd\s+if=|chmod\s+-R\s+777|rmdir\s+\/s|del\s+\/s|format(-volume)?\s|shutdown|restart-computer|stop-computer|reg\s+delete|remove-itemproperty|clear-recyclebin|diskpart|bcdedit|cipher\s+\/w|set-executionpolicy|net\s+user|invoke-webrequest.*\|\s*iex|iex\s*\(|start-process.*-verb\s+runas)\b/i;

export function criarMotorCentral({ DATA, MOTOR_DIR, obterIA, navegadorVisivel = () => true, remotos = null, extensao = null, log: logFora = () => {} }) {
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
  const selMsg = db.prepare("SELECT papel, conteudo FROM mensagens WHERE sessao = ? ORDER BY id DESC LIMIT ?");
  const delSessao = db.prepare("DELETE FROM mensagens WHERE sessao = ?");
  const rodando = new Map(); // sessao -> { abortar }
  const filas = new Map(); // sessao -> promessa da última mensagem na fila
  const NAV = criarNavegador({ DATA, MOTOR_DIR, PASTA_TEMP: path.join(AREA, "temp"), visivel: navegadorVisivel, extensao, log });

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
      const t = setTimeout(() => { try { p.kill(); } catch {} resolve({ code: -1, out, err: err + "\n(tempo esgotado)" }); }, ms);
      p.stdout.on("data", (d) => { out += d; if (out.length > 400000) out = out.slice(-200000); });
      p.stderr.on("data", (d) => { err += d; if (err.length > 100000) err = err.slice(-50000); });
      p.on("close", (code) => { clearTimeout(t); resolve({ code, out, err }); });
      p.on("error", (e) => { clearTimeout(t); resolve({ code: -1, out, err: e.message }); });
      if (entrada) { p.stdin.write(entrada); p.stdin.end(); }
    });
  }
  const cortar = (s) => { s = String(s ?? ""); return s.length > LIMITE_SAIDA ? s.slice(0, LIMITE_SAIDA / 2) + "\n…(cortado)…\n" + s.slice(-LIMITE_SAIDA / 2) : s; };
  const resolver = (p) => path.resolve(AREA, String(p || ""));

  const FERRAMENTAS = [
    { nome: "plano", descricao: "Registra/atualiza o plano da tarefa (passos curtos). Use no início de tarefas com mais de um passo e marque o que já foi feito.", esquema: { type: "object", properties: { passos: { type: "array", items: { type: "string" } }, feitos: { type: "array", items: { type: "number" }, description: "números dos passos já feitos, começando em 1" } }, required: ["passos"] } },
    { nome: "comando", descricao: (WIN ? "" : "[Neste computador (Linux, na nuvem) o comando roda no bash, não no PowerShell.] ") + "Roda um comando do PowerShell neste computador (Windows) e devolve a saída. Para tudo que o Windows faz: arquivos, programas, scripts da pasta ferramentas (ex.: powershell -File ferramentas\\excel.ps1 ...).", esquema: { type: "object", properties: { comando: { type: "string" }, segundos: { type: "number" } }, required: ["comando"] } },
    { nome: "codigo", descricao: "Escreve e roda código na hora (JavaScript/Node ou Python) para calcular, transformar dados, ler planilhas, combinar ferramentas. Imprima o resultado com console.log/print.", esquema: { type: "object", properties: { linguagem: { type: "string", enum: ["javascript", "python"] }, codigo: { type: "string" } }, required: ["linguagem", "codigo"] } },
    { nome: "ler_arquivo", descricao: "Lê um arquivo de texto (caminho completo ou relativo à área de trabalho).", esquema: { type: "object", properties: { caminho: { type: "string" } }, required: ["caminho"] } },
    { nome: "escrever_arquivo", descricao: "Cria ou substitui um arquivo de texto.", esquema: { type: "object", properties: { caminho: { type: "string" }, conteudo: { type: "string" } }, required: ["caminho", "conteudo"] } },
    { nome: "listar_pasta", descricao: "Lista o que há numa pasta.", esquema: { type: "object", properties: { caminho: { type: "string" } }, required: ["caminho"] } },
    { nome: "abrir", descricao: "Abre um site, arquivo ou programa na tela do dono.", esquema: { type: "object", properties: { alvo: { type: "string" } }, required: ["alvo"] } },
    { nome: "memoria_salvar", descricao: "Guarda um fato duradouro sobre o dono, a empresa ou um processo (para lembrar em conversas futuras).", esquema: { type: "object", properties: { assunto: { type: "string" }, fato: { type: "string" } }, required: ["assunto", "fato"] } },
    NAV.ferramenta,
    { nome: "memoria_buscar", descricao: "Procura na memória fatos já guardados.", esquema: { type: "object", properties: { busca: { type: "string" } }, required: ["busca"] } },
  ];

  async function executar(nome, a, ctx) {
    switch (nome) {
      case "plano": {
        ctx.plano = (a.passos || []).map(String); const lista = (a.feitos || []).map(Number); const base0 = lista.includes(0); const feitos = new Set(lista.map((n) => base0 ? n + 1 : n));
        ctx.aoProgresso?.("📋 " + ctx.plano.map((p, i) => `${feitos.has(i + 1) ? "✅" : "▫️"} ${p}`).join("\n"));
        return "Plano registrado.";
      }
      case "comando": {
        const c = String(a.comando || "");
        if (PERIGOSO.test(c) && !(await ctx.aprovar?.(`Rodar este comando no computador:\n${c.slice(0, 500)}`))) return "O dono NÃO autorizou este comando. Não tente de outro jeito; explique e ofereça alternativa.";
        const ms = Math.min(600, Math.max(10, Number(a.segundos) || 120)) * 1000;
        const r = WIN ? await rodar("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", c], { ms }) : await rodar("bash", ["-lc", c], { ms });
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
      case "navegador": {
        // Chrome pessoal do dono: só com autorização (uma vez por conversa).
        if (a.onde === "meu_chrome" && !ctx.chromeDono) {
          if (!(await ctx.aprovar?.("Usar o SEU Google Chrome (com as suas contas) nesta tarefa. As abas que eu usar ficam no grupo verde \"Central\"."))) return "O dono NÃO autorizou usar o Chrome dele. Use o navegador da Central (sem onde) ou explique o que falta.";
          ctx.chromeDono = true;
        }
        if (a.acao === "executar_js" && /\b(fetch|XMLHttpRequest|document\.cookie|localStorage)\b/.test(String(a.codigo || "")) && !(await ctx.aprovar?.(`Rodar este código dentro do site aberto:\n${String(a.codigo).slice(0, 400)}`))) return "O dono NÃO autorizou. Siga clicando/lendo a página.";
        return await NAV.usar(a);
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
  function instrucoes(conectores) {
    // Mesmos arquivos de instrução que o agente antigo recebia (quem ele é, quem é o dono, como trabalhar).
    let alma = ""; for (const n of ["IDENTITY.md", "SOUL.md", "AGENTS.md", "USER.md"]) { try { const t = fs.readFileSync(path.join(AREA, n), "utf8").trim(); if (t) alma += (alma ? "\n\n" : "") + t; } catch {} }
    let habilidades = "";
    let desligadas = {}; try { desligadas = JSON.parse(fs.readFileSync(path.join(MOTOR_DIR, "habilidades.json"), "utf8")) || {}; } catch {}
    try {
      // procura SKILL.md em até 3 níveis de pasta (as habilidades ficam agrupadas em subpastas)
      const achar = (dir, nivel, out) => { for (const d of fs.readdirSync(dir, { withFileTypes: true })) { if (!d.isDirectory()) continue; const f = path.join(dir, d.name); if (fs.existsSync(path.join(f, "SKILL.md"))) out.push(f); else if (nivel < 3) achar(f, nivel + 1, out); } return out; };
      habilidades = achar(path.join(AREA, "skills"), 1, []).filter((f) => desligadas[path.basename(f)] !== false).slice(0, 60).map((f) => { let desc = ""; try { const t = fs.readFileSync(path.join(f, "SKILL.md"), "utf8"); desc = (t.match(/description:\s*"?([^\n"]+)/) || [])[1] || ""; } catch {} return `- ${path.basename(f)}: ${desc.slice(0, 200)} (instruções em ${path.relative(AREA, path.join(f, "SKILL.md"))})`; }).join("\n");
    } catch {}
    const catalogo = catalogoFerramentas();
    const agora = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "full", timeStyle: "short" });
    return [
      alma,
      `\n# Como você trabalha (motor da Central)\nAgora: ${agora}. Área de trabalho: ${AREA}. ${WIN ? "Computador Windows do dono" : "Computador na nuvem (Linux, sem tela) do dono: comandos no bash, Python em python3"}; você age de verdade nele com as ferramentas.`,
      "1. PLANEJE: em tarefas com mais de um passo, chame `plano` primeiro (passos curtos). Perguntas simples: responda direto, sem plano.",
      "2. EXECUTE: use as ferramentas; quando os passos não dependem um do outro, chame várias ferramentas de uma vez (elas rodam em paralelo).",
      "3. VERIFIQUE: antes de responder, confira o resultado (abra/leia o arquivo gerado, confira números). Se deu errado, corrija e tente de novo.",
      "4. RESPONDA em português, curto e direto, dizendo o que foi feito e onde está o resultado. Nunca diga que fez algo que não fez.",
      "NUNCA INVENTE DADOS: cotações, preços, notícias, horários, saldos, números de documentos e qualquer fato atual só podem vir do que você LEU nesta conversa com as ferramentas (navegador, arquivos, conectores). Se não conseguiu ler, diga que não conseguiu e o motivo — nunca chute um valor.",
      "Para sites e sistemas na internet use `navegador` (abrir → ler → clicar/digitar → conferir). Para só pesquisar algo, abra a busca e leia os resultados. Nunca use a tela/mouse do Windows para WhatsApp: use os conectores.",
      "Tarefas em dia e horário marcados viram ROTINA (veja a habilidade de rotinas). Para checagens periódicas sem horário fixo (ex.: 'fique de olho em X'), escreva a instrução no arquivo HEARTBEAT.md da área de trabalho: a Central lê esse arquivo a cada 30 minutos e te chama.",
      "As instruções acima já dizem como usar cada ferramenta da pasta (formatos de .json, parâmetros). Siga-as direto: só leia o código de uma ferramenta se ela der erro.",
      "Use `codigo` para cálculos e manipular dados (CodeAct). Use `memoria_buscar` quando o pedido depender de algo já combinado antes, e `memoria_salvar` para fatos duradouros que o dono contar.",
      conectores.length ? `Conectores ligados (e-mail, agenda, WhatsApp da empresa etc.): use as ferramentas conector__*. Para ENVIAR qualquer mensagem/e-mail em nome do dono, antes mostre destinatário e texto e só envie depois que ele confirmar.` : "",
      catalogo ? `\n# Ferramentas prontas da pasta ferramentas (rode com a ferramenta comando; o uso está abaixo — não precisa ler o código)\n${catalogo}` : "",
      habilidades ? `\n# Habilidades disponíveis (leia o SKILL.md quando o pedido for desse assunto)\n${habilidades}` : "",
    ].filter(Boolean).join("\n");
  }
  // Lê a resposta em partes (texto aparece enquanto é escrito). Se a nuvem não mandar em partes, lê inteira.
  async function lerResposta(r, aoTexto) {
    if (!/event-stream/i.test(r.headers.get("content-type") || "")) { const j = await r.json().catch(() => ({})); return j.choices?.[0]?.message; }
    const dec = new TextDecoder(); let buf = "", content = ""; const calls = [];
    for await (const parte of r.body) {
      buf += dec.decode(parte, { stream: true }); let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!l.startsWith("data:")) continue; const d = l.slice(5).trim(); if (d === "[DONE]") continue;
        let j; try { j = JSON.parse(d); } catch { continue; }
        const dl = j.choices?.[0]?.delta || j.choices?.[0]?.message || {};
        if (dl.content) { content += dl.content; try { aoTexto?.(dl.content, content); } catch {} }
        for (const tc of dl.tool_calls || []) {
          const k = tc.index ?? calls.length; const c = calls[k] || (calls[k] = { id: "", type: "function", function: { name: "", arguments: "" } });
          if (tc.id) c.id = tc.id; if (tc.function?.name) c.function.name += tc.function.name; if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
        }
      }
    }
    const tool_calls = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || "chamada_" + Date.now() + "_" + i }));
    return { role: "assistant", content, ...(tool_calls.length ? { tool_calls } : {}) };
  }
  // Chama os modelos em ordem (com novas tentativas). Usado pela corrida abaixo.
  async function chamarModelos(mensagens, ferramentas, sinal, aoTexto, ordem) {
    const ia = obterIA(); if (!ia?.base || !ia?.key) throw new Error("A IA da Central não está configurada (licença/assinatura).");
    let ultimoErro;
    for (const modelo of ordem) {
      for (let tentativa = 0; tentativa < 2; tentativa++) {
        try {
          const limite = new AbortController(); const tPensar = setTimeout(() => limite.abort(), 150000);
          const t0 = Date.now();
          const r = await fetch(ia.base.replace(/\/+$/, "") + "/chat/completions", {
            method: "POST", signal: sinal ? AbortSignal.any([sinal, limite.signal]) : limite.signal,
            headers: { "content-type": "application/json", authorization: "Bearer " + ia.key },
            body: JSON.stringify({ model: modelo, messages: mensagens, tools: ferramentas.map((t) => ({ type: "function", function: { name: t.nome, description: t.descricao, parameters: t.esquema } })), tool_choice: "auto", temperature: 0.3, ...(aoTexto && semStream !== modelo ? { stream: true } : {}) }),
          });
          log(`cérebro ${modelo}: resposta ${r.status} em ${((Date.now() - t0) / 1000).toFixed(1)} s (${/event-stream/.test(r.headers.get("content-type") || "") ? "em partes" : "inteira"})`);
          if (r.status === 429 || r.status >= 500) { clearTimeout(tPensar); ultimoErro = new Error("IA ocupada (" + r.status + ")"); await new Promise((s) => setTimeout(s, 1200 * (tentativa + 1))); continue; }
          if (!r.ok) {
            const j = await r.json().catch(() => ({}));
            // se a nuvem não aceitar respostas em partes, lembra e tenta de novo inteira
            if (r.status === 400 && aoTexto && semStream !== modelo && /stream/i.test(JSON.stringify(j))) { semStream = modelo; tentativa--; continue; }
            throw new Error(j?.error?.message || ("IA respondeu " + r.status));
          }
          let msg; try { msg = await lerResposta(r, aoTexto); } finally { clearTimeout(tPensar); }
          log(`cérebro ${modelo}: pronto em ${((Date.now() - t0) / 1000).toFixed(1)} s${msg?.tool_calls?.length ? " → " + msg.tool_calls.map((c) => c.function?.name).join(", ") : ""}`);
          if (!msg || (!msg.content && !msg.tool_calls?.length)) throw new Error("resposta vazia da IA");
          return msg;
        } catch (e) { if (sinal?.aborted) throw new Error("parado"); ultimoErro = e; log(`cérebro ${modelo}: falhou (${e?.message || e})`); }
      }
    }
    throw ultimoErro || new Error("IA indisponível");
  }
  // Corrida contra lentidão: se o 1º modelo passar de 20 s (ou falhar), o modelo rápido entra junto; vale a 1ª resposta.
  async function pensar(mensagens, ferramentas, sinal, aoTexto, ordem = MODELOS) {
    const [principal, ...resto] = ordem;
    const reserva = resto.includes("rapido") ? "rapido" : resto[0];
    if (!reserva) return chamarModelos(mensagens, ferramentas, sinal, aoTexto, ordem);
    const c1 = new AbortController(), c2 = new AbortController();
    const ligar = (c) => (sinal ? AbortSignal.any([sinal, c.signal]) : c.signal);
    let iniciou = false, iniciarReserva;
    const p2 = new Promise((res, rej) => {
      iniciarReserva = (motivo) => {
        if (iniciou || c2.signal.aborted) return; iniciou = true; log(`cérebro: ${principal} ${motivo}; chamando ${reserva} junto`);
        chamarModelos(mensagens, ferramentas, ligar(c2), null, [reserva]).then((m) => { c1.abort(); res(m); }, rej);
      };
      c2.signal.addEventListener("abort", () => rej(new Error("cancelado")));
    });
    const t = setTimeout(() => iniciarReserva("demorando"), 20000);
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
  function historico(sessao, max = 40) {
    const linhas = selMsg.all(sessao, max).reverse();
    const msgs = [];
    for (const l of linhas) { try { msgs.push(JSON.parse(l.conteudo)); } catch {} }
    // não começa no meio de uma chamada de ferramenta
    while (msgs.length && (msgs[0].role === "tool" || (msgs[0].role === "assistant" && msgs[0].tool_calls))) msgs.shift();
    // resultados antigos de ferramentas ficam resumidos (conversa leve e rápida)
    const corte = msgs.length - 12;
    return msgs.map((m, i) => (i < corte && m.role === "tool" && m.content?.length > 1500 ? { ...m, content: m.content.slice(0, 1200) + "\n…(resultado antigo resumido)" } : m));
  }
  const guardar = (sessao, m) => insMsg.run(sessao, m.role, JSON.stringify(m), Date.now());

  async function conversar({ sessao = "principal", texto, aprovar, aoProgresso, aoFerramenta, aoTexto, enviarArquivo, modelos }) {
    if (/^\s*\/(novo|nova|new|limpar)\s*$/i.test(texto || "")) { delSessao.run(sessao); return "Conversa nova começada. 👍"; }
    // Mensagem nova enquanto a anterior ainda roda: entra na fila (não interrompe a anterior).
    const anterior = filas.get(sessao);
    const minha = (anterior || Promise.resolve()).catch(() => {}).then(() => executarConversa({ sessao, texto, aprovar, aoProgresso, aoFerramenta, aoTexto, enviarArquivo, modelos }));
    const cauda = minha.catch(() => {}); filas.set(sessao, cauda); cauda.then(() => { if (filas.get(sessao) === cauda) filas.delete(sessao); });
    if (anterior) log(`${sessao}: mensagem na fila (a anterior ainda está rodando)`);
    return minha;
  }
  async function executarConversa({ sessao, texto, aprovar, aoProgresso, aoFerramenta, aoTexto, enviarArquivo, modelos }) {
    const ctrl = new AbortController(); rodando.set(sessao, { abortar: () => ctrl.abort() });
    const t0 = Date.now();
    try {
      log(`${sessao}: pedido recebido`);
      const conectores = await Promise.race([ferramentasConectores(), new Promise((r) => setTimeout(() => r([]), 45000))]);
      log(`${sessao}: ${conectores.length} ferramentas de conectores prontas`);
      const extras = enviarArquivo ? [{ nome: "enviar_arquivo", descricao: "Envia um arquivo do computador (planilha, PDF, imagem, print) para o dono nesta conversa.", esquema: { type: "object", properties: { caminho: { type: "string" }, legenda: { type: "string" } }, required: ["caminho"] } }] : [];
      const todas = [...FERRAMENTAS, ...extras, ...conectores];
      const ctx = { conectores, aprovar, aoProgresso, aoFerramenta, enviarArquivo, plano: [] };
      const usuario = { role: "user", content: String(texto || "") };
      guardar(sessao, usuario);
      const msgs = [{ role: "system", content: instrucoes(conectores) }, ...historico(sessao)];
      for (let passo = 0; passo < MAX_PASSOS; passo++) {
        const m = await pensar(msgs, todas, ctrl.signal, aoTexto, modelos || ordemModelos());
        const resp = { role: "assistant", content: m.content || "", ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}) };
        msgs.push(resp); guardar(sessao, resp);
        if (!m.tool_calls?.length) { log(`motor próprio: ${sessao} respondeu em ${((Date.now() - t0) / 1000).toFixed(1)} s (${passo} passos)`); return String(m.content || "").trim() || "Pronto."; }
        // executa as ferramentas pedidas, em paralelo
        const resultados = await Promise.all(m.tool_calls.map(async (tc) => {
          let a = {}; try { a = JSON.parse(tc.function?.arguments || "{}"); } catch {}
          try { ctx.aoFerramenta?.({ fase: "inicio", id: tc.id, nome: tc.function?.name, args: a }); } catch {}
          const tf = Date.now(); let saida, erro = false; try { saida = await executar(tc.function?.name, a, ctx); } catch (e) { saida = "ERRO: " + (e?.message || e); erro = true; }
          log(`${sessao}: ${tc.function?.name} ${JSON.stringify(a).slice(0, 160)} → ${erro ? "falhou" : "ok"} em ${((Date.now() - tf) / 1000).toFixed(1)} s`);
          try { ctx.aoFerramenta?.({ fase: "fim", id: tc.id, nome: tc.function?.name, args: a, saida: String(saida), erro }); } catch {}
          return { role: "tool", tool_call_id: tc.id, content: String(saida) };
        }));
        for (const r of resultados) { msgs.push(r); guardar(sessao, r); }
        if (ctrl.signal.aborted) throw new Error("parado");
      }
      return "Fiz muitos passos e ainda não terminei. Me diga se devo continuar.";
    } finally { rodando.delete(sessao); }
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
  function fechar() { for (const c of MCP.values()) { try { c.proc.kill(); } catch {} } NAV.fechar(); }
  return { conversar, parar, fechar, buscarMemoria, historicoPublico, temSessao, ocupado: (s) => rodando.has(s) };
}
