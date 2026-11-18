// Central de Agentes: conserta, antes de rodar, os comandos que o modelo escreve errado no Windows.
// 1) powershell -Command "...$variavel..." → o PowerShell de fora apaga as variáveis ("O termo '=' não é reconhecido").
//    Aqui o script vai para um arquivo .ps1 em temp e roda com -File, do jeito certo.
// 2) Acentos: a saída do PowerShell 5.1 vem em cp850 e o agente lê "Aferi��o". Forçamos UTF-8.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { execFileSync, spawn } from "node:child_process";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";

// motor/plugins/central-guardas → motor
const MOTOR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const WORKSPACE = path.join(MOTOR, "casa", ".openclaw", "workspace");
const dentro = (p, base) => { const r = path.relative(base, p); return !!r && !r.startsWith("..") && !path.isAbsolute(r) || path.resolve(p) === path.resolve(base); };
const NPM = /(^|[\s;&|"'(])(npm|pnpm|yarn|npx)(\.cmd)?\s+(install|i|add|ci|uninstall|remove|rm|update|up|prune|dedupe|link)\b/i;
// Protege o motor da Central: um "npm install" sem package.json próprio sobe de pasta e reinstala o motor (já quebrou a Central).
export function protegerMotor(cmd, workdir) {
  if (typeof cmd !== "string") return null;
  const lower = cmd.toLowerCase().replace(/\//g, "\\");
  const motorL = MOTOR.toLowerCase();
  if (/(remove-item|\brm\b|\bdel\b|\brmdir\b|\brd\b|move-item|\bmv\b|robocopy)/i.test(cmd) && (lower.includes(motorL + "\\node_modules") || lower.includes(motorL + "\\plugins") || /\\motor\\node_modules|\\openclaw\\(dist|node_modules)/i.test(lower)))
    return { block: true, blockReason: "Bloqueado: esse comando mexe nos arquivos do motor da Central (motor\\node_modules). Não apague nem mova esses arquivos." };
  if (!NPM.test(cmd) || /\s(-g|--global)\b/.test(cmd) || /--prefix\b/.test(cmd)) return null;
  const dir = path.resolve(workdir || WORKSPACE);
  if (!dentro(dir, MOTOR)) return null;
  if (path.resolve(dir) === path.resolve(MOTOR) || dentro(dir, path.join(MOTOR, "node_modules")))
    return { block: true, blockReason: "Bloqueado: não instale pacotes na pasta do motor da Central. Para planilhas use ler-planilha.mjs; para outros pacotes, crie uma pasta própria em temp (ex.: temp\\projeto) e rode npm init -y nela antes." };
  // Pasta de trabalho sem package.json: cria um, para o npm instalar AQUI e não subir até o motor.
  try { if (!fs.existsSync(path.join(dir, "package.json"))) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "trabalho-agente", private: true }, null, 2)); } } catch {}
  return null;
}

const UTF8 = "try{[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)}catch{};$OutputEncoding=[Text.UTF8Encoding]::new($false);";
// powershell[.exe] [opções] -Command|-c "script"   (também pwsh)
const PS_CMD = /^\s*(?:&\s*)?(?:"[^"]*\\)?(powershell|pwsh)(?:\.exe)?"?((?:\s+-(?!c\b|command\b)[A-Za-z]+(?:\s+(?!-)[^\s"]+)?)*)\s+-(?:c|command)\s+"([\s\S]*)"\s*$/i;
const PS_MJS = /^\s*(?:&\s*)?(?:"[^"]*\\)?(?:powershell|pwsh)(?:\.exe)?"?(?:\s+-(?!File\b)[A-Za-z]+(?:\s+(?!-)[^\s"]+)?)*\s+-File\s+("[^"]+\.m?js"|[^\s"]+\.m?js)([\s\S]*)$/i;

function tempDir(api) {
  const ws = process.env.OPENCLAW_WORKSPACE || (api?.config?.agents?.defaults?.workspace) || path.join(process.env.OPENCLAW_HOME || process.env.USERPROFILE || ".", ".openclaw", "workspace");
  const d = path.join(ws, "temp");
  try { fs.mkdirSync(d, { recursive: true }); } catch {}
  return d;
}

export function consertar(cmd, dir) {
  if (typeof cmd !== "string" || process.platform !== "win32") return null;
  let fixed = cmd.replace(/([\\/])ferramentas\1ferramentas(?:[-\\/])?/gi, "$1ferramentas$1");
  const mm = PS_MJS.exec(fixed);
  if (mm) fixed = `node ${mm[1]}${mm[2] || ""}`;
  const m = PS_CMD.exec(fixed);
  if (m && /\$|\bforeach\b|\|/.test(m[3])) {
    const script = m[3].replace(/\\"/g, '"').replace(/`"/g, '"');
    const f = path.join(dir, "cmd-" + crypto.createHash("sha1").update(script).digest("hex").slice(0, 10) + ".ps1");
    fs.writeFileSync(f, "\ufeff" + UTF8 + "\r\n" + script.replace(/\r?\n/g, "\r\n"), "utf8");
    return `${UTF8} & powershell -NoProfile -ExecutionPolicy Bypass -File "${f}"`;
  }
  if (!fixed.includes("OutputEncoding")) return UTF8 + " " + fixed;
  return fixed !== cmd ? fixed : null;
}

// ---------- Confirmação antes de ações sem volta ----------
// Nível escolhido pelo dono em Configurações (motor/seguranca.json): "equilibrado" (padrão), "total" ou "cauteloso".
function nivel() { try { return JSON.parse(fs.readFileSync(path.join(MOTOR, "seguranca.json"), "utf8")).nivel || "equilibrado"; } catch { return "equilibrado"; } }
const TEMP_RE = /\\workspace\\(temp|envios)\\|\\AppData\\Local\\Temp\\|%temp%|\$env:temp/i;
const EXEC_PERIGO = [
  [/\b(remove-item|rm|del|erase|rd|rmdir)\b/i, "apagar arquivos ou pastas"],
  [/\bformat(-volume)?\b|\bdiskpart\b|\bclear-disk\b/i, "formatar ou mexer em disco"],
  [/\b(stop-computer|restart-computer|shutdown(\.exe)?\s+\/[srp])\b/i, "desligar ou reiniciar o computador"],
  [/\breg(\.exe)?\s+(delete|add)\b|\bremove-itemproperty\b|\bset-itemproperty\b.*hklm/i, "alterar o registro do Windows"],
  [/\b(winget|choco|msiexec|scoop)\b.*\b(install|uninstall|remove|\/i|\/x)\b/i, "instalar ou desinstalar programas"],
  [/\bsend-mailmessage\b|\bsmtp\b/i, "enviar e-mail"],
  [/\bgit\s+push\b/i, "publicar código (git push)"],
  [/\b(net\s+user|net\s+localgroup|new-localuser|set-executionpolicy|bcdedit|netsh)\b/i, "mudar configurações de segurança ou usuários"],
  [/\brobocopy\b.*\/mir\b/i, "espelhar pastas (pode apagar arquivos)"],
  [/\b(invoke-webrequest|invoke-restmethod|curl(\.exe)?)\b.*-(method\s+(post|put|delete)|x\s+(post|put|delete))/i, "enviar dados para um site"],
];
const CLIQUE_PERIGO = /\b(enviar|envie|send|submit|comprar|compre|pagar|pague|pagamento|finalizar( compra| pedido)?|confirmar( pedido| pagamento| compra)?|concluir compra|excluir|apagar|deletar|delete|remover|publicar|postar|transferir|transfer[eê]ncia|pix|assinar|aprovar|cancelar assinatura|fechar conta)\b/i;
// O que o dono negou (ou deixou sem resposta) fica bloqueado nesta conversa por 30 min, de QUALQUER jeito
// (comando direto, script .ps1, .js, .py…): o agente não pode contornar a decisão.
const NEGADOS = new Map(); // sessão -> Map(categoria -> até)
function negado(sessao, cat) { const m = NEGADOS.get(sessao || "-"); return !!(m && (m.get(cat) || 0) > Date.now()); }
function lembrarNegado(sessao, cat) { const k = sessao || "-"; if (!NEGADOS.has(k)) NEGADOS.set(k, new Map()); NEGADOS.get(k).set(cat, Date.now() + 30 * 60000); }
function confirmar(titulo, descricao, ctxSessao, cat) {
  // O motor recusa pedidos com título > 80 ou descrição > 512 caracteres — e aí a ação era bloqueada sem perguntar a ninguém.
  titulo = String(titulo || "Posso fazer isto?"); if (titulo.length > 80) titulo = titulo.slice(0, 79) + "…";
  descricao = String(descricao || "").replace(/[A-Za-z]:\\Users\\[^\\]+\\AppData\\Local\\Programs\\Central-de-Agentes\\motor\\casa\\\.openclaw\\workspace\\/gi, "");
  if (descricao.length > 500) descricao = descricao.slice(0, 497) + "…";
  return { requireApproval: { title: titulo, description: descricao, severity: "warning", timeoutMs: 10 * 60000, allowedDecisions: ["allow-once", "allow-always", "deny"],
    onResolution: (d) => { if (d !== "allow-once" && d !== "allow-always" && cat) lembrarNegado(ctxSessao, cat); } } };
}
const SCRIPT_PERIGO = [
  [/\b(fs\.(unlink|rm|rmdir)(sync)?|rimraf|os\.remove|os\.unlink|shutil\.rmtree|send2trash|remove-item|del\s|erase\s|rmdir\s)/i, "apagar arquivos ou pastas"],
  [/\b(smtplib|nodemailer|send-mailmessage)\b/i, "enviar e-mail"],
];
// Lê o conteúdo de scripts chamados pelo comando (.ps1 .bat .cmd .js .mjs .cjs .py) para checar o que eles fazem.
function conteudoScripts(cmd) {
  let txt = "";
  for (const m of cmd.matchAll(/["']?([A-Za-z]:\\[^"'|<>\r\n]+?\.(?:ps1|bat|cmd|js|mjs|cjs|py))["']?(?=\s|$)/gi)) {
    try { const f = m[1]; if (fs.existsSync(f) && fs.statSync(f).size < 2e6) txt += "\n" + fs.readFileSync(f, "utf8"); } catch {}
  }
  return txt;
}
export function precisaConfirmar(tool, p, sessao) {
  const nv = nivel();
  if (nv === "total") return null;
  if (tool === "exec") {
    const cmd = String(p?.command || "");
    if (!cmd || /ferramentas\\(enviar-arquivo|ler-planilha|criar-planilha|lembrar|aprender|abrir-chrome|print-tela|excel|criar-documento|indicadores|autoteste|abrir-app|powerbi)\.(ps1|mjs)/i.test(cmd) && !/[;&|]/.test(cmd.replace(/"[^"]*"/g, ""))) return null;
    const scripts = conteudoScripts(cmd);
    const tudo = cmd + scripts;
    const achados = [];
    for (const [re, oQue] of EXEC_PERIGO) if (re.test(tudo) && !(oQue === "apagar arquivos ou pastas" && TEMP_RE.test(tudo) && !/[A-Za-z]:\\Users\\[^\\]+\\(Downloads|Documents|Desktop|OneDrive|Pictures|Music|Videos)/i.test(tudo))) achados.push(oQue);
    for (const [re, oQue] of SCRIPT_PERIGO) if (scripts && re.test(scripts) && !achados.includes(oQue)) achados.push(oQue);
    for (const oQue of achados) if (negado(sessao, oQue)) return { block: true, blockReason: `O dono NEGOU "${oQue}" nesta conversa (ou não respondeu). Não faça isso de nenhum outro jeito. Diga a ele que não fez e pergunte se quer que você faça.` };
    if (achados.length) return confirmar(`Posso ${achados[0]}?`, (scripts ? "Script que vou rodar:\n" + scripts.trim().slice(0, 500) : "Comando: " + cmd.slice(0, 600)), sessao, achados[0]);
    if (nv === "cauteloso" && !/^\s*(get-|dir\b|ls\b|type\b|cat\b|select-string|test-path|node\s+.*ler-planilha)/i.test(cmd)) return confirmar("Posso rodar este comando?", cmd.slice(0, 600), sessao, "comando");
    return null;
  }
  if (tool === "browser") {
    const acao = String(p?.action || ""), tipo = String(p?.kind || p?.request?.kind || "");
    if (acao !== "act") return null;
    const texto = [p?.element, p?.text, p?.description, p?.label, p?.request?.element, p?.request?.text].filter(Boolean).join(" ");
    if (nv === "cauteloso" && /click|type|fill|select|press|submit/i.test(tipo)) return confirmar("Posso fazer isto no navegador?", `${tipo}: ${texto || p?.ref || ""}`.slice(0, 400), sessao, "navegador");
    if (/click|press|submit/i.test(tipo) && CLIQUE_PERIGO.test(texto)) { if (negado(sessao, "site:" + texto.toLowerCase().slice(0, 40))) return { block: true, blockReason: "O dono NEGOU esse clique nesta conversa. Não faça de outro jeito; avise que não fez." }; return confirmar("Posso confirmar esta ação no site?", `Vou clicar em "${texto.slice(0, 200)}". Isso pode não ter volta (envio, compra, exclusão ou publicação).`, sessao, "site:" + texto.toLowerCase().slice(0, 40)); }
    if (/press/i.test(tipo) && /enter/i.test(String(p?.key || p?.request?.key || "")) && CLIQUE_PERIGO.test(texto)) return confirmar("Posso confirmar esta ação no site?", texto.slice(0, 300));
    return null;
  }
  return null;
}


// ---------- Conectores (apps ligados por MCP: e-mail, Notion, Mercado Pago…) ----------
// Ferramentas de conector chegam como "<servidor>__<ação>". Enviar e-mail, apagar, publicar, pagar, estornar… pedem confirmação.
const MCP_PERIGO = /(^|[_-])(send|reply|forward|delete|remove|trash|archive|destroy|publish|post|share|invite|pay|payment|payments|refund|transfer|charge|cancel|void|capture|payout|invoice|enviar|responder|apagar|excluir|pagar|cobrar)([_-]|$)/i;
const MCP_LEITURA = /(^|[_-])(get|list|search|read|fetch|find|query|retrieve|view|describe|lookup|status|listar|buscar|ler|pastas)([_-]|$)/i;
export function confirmarConector(tool, p, sessao) {
  if (typeof tool !== "string" || !tool.includes("__")) return null;
  const nv = nivel();
  if (nv === "total") return null;
  const i = tool.indexOf("__"), srv = tool.slice(0, i), acao = tool.slice(i + 2);
  if (srv === "email") {
    if (!/^email_(enviar|responder)$/.test(acao)) return null;
    if (negado(sessao, "enviar e-mail")) return { block: true, blockReason: 'O dono NEGOU "enviar e-mail" nesta conversa (ou não respondeu). Não envie de nenhum outro jeito; diga que não enviou e pergunte se ele quer que envie.' };
    const anexos = Array.isArray(p?.anexos) && p.anexos.length ? "\nAnexos: " + p.anexos.map(x => String(x).split(/[\\/]/).pop()).join(", ") : "";
    return confirmar(acao === "email_responder" ? "Posso enviar esta resposta de e-mail?" : "Posso enviar este e-mail?", `${p?.para ? "Para: " + p.para + "\n" : ""}${p?.cc ? "Cc: " + p.cc + "\n" : ""}${p?.assunto ? "Assunto: " + p.assunto + "\n" : ""}\n${String(p?.corpo || "").slice(0, 600)}${anexos}`, sessao, "enviar e-mail");
  }
  if (srv === "agenda") {
    if (acao !== "agenda_criar") return null;
    if (negado(sessao, "criar compromisso")) return { block: true, blockReason: 'O dono NEGOU "criar compromisso" nesta conversa. Não crie de outro jeito; avise que não criou.' };
    return confirmar(p?.participantes ? "Posso criar esta reunião e enviar o convite?" : "Posso criar este compromisso na agenda?", `${p?.assunto || ""}\nInício: ${p?.inicio || ""}${p?.fim ? "\nFim: " + p.fim : p?.duracao_min ? "\nDuração: " + p.duracao_min + " min" : ""}${p?.local ? "\nLocal: " + p.local : ""}${p?.participantes ? "\nConvidados: " + p.participantes : ""}`, sessao, "criar compromisso");
  }
  if (MCP_PERIGO.test(acao) || (nv === "cauteloso" && !MCP_LEITURA.test(acao))) {
    const cat = "app:" + tool;
    if (negado(sessao, cat)) return { block: true, blockReason: `O dono NEGOU "${acao}" no ${srv} nesta conversa. Não faça de outro jeito; avise que não fez.` };
    return confirmar(`Posso fazer isto no ${srv}?`, `${acao.replace(/_/g, " ")}\n${JSON.stringify(p || {}).slice(0, 500)}`, sessao, cat);
  }
  return null;
}


// ---------- Navegador: abre o Chrome sozinho quando o agente precisa e ele está fechado ----------
// (a extensão da Central só trabalha com o Chrome aberto; antes o agente ficava parado sem navegador)
let ultimoChrome = 0;
function chromeAberto() {
  try { return /chrome\.exe/i.test(execFileSync("tasklist", ["/FI", "IMAGENAME eq chrome.exe", "/NH"], { encoding: "utf8", windowsHide: true, timeout: 8000 })); } catch { return true; }
}
function acharChrome() {
  const c = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter(Boolean).map((b) => path.join(b, "Google", "Chrome", "Application", "chrome.exe"));
  return c.find((f) => { try { return fs.existsSync(f); } catch { return false; } }) || "";
}
export async function garantirChrome() {
  if (process.platform !== "win32") return false;
  if (Date.now() - ultimoChrome < 20000) return false;
  ultimoChrome = Date.now();
  if (chromeAberto()) return false;
  const exe = acharChrome(); if (!exe) return false;
  try { spawn(exe, [], { detached: true, stdio: "ignore", windowsHide: false }).unref(); } catch { return false; }
  await new Promise((r) => setTimeout(r, 7000)); // tempo da extensão conectar na Central
  return true;
}


// ---------- Pedido de permissão em português (WhatsApp/Telegram) ----------
// O motor monta o pedido em inglês e com detalhes técnicos; a Central reescreve antes de enviar.
// As reações (👍 ♾️ 👎) continuam valendo: a mensagem enviada é a mesma, só o texto muda.
export function traduzirAprovacao(txt) {
  if (typeof txt !== "string" || !/approval required/i.test(txt) || !/\/approve\s/.test(txt)) return null;
  const bloco = (nome, umaLinha) => { const m = new RegExp("\\*" + nome + ":\\*[ \\t]*([\\s\\S]*?)(?=\\n\\*[A-Z][A-Za-z ]+:\\*|\\n\\s*(?:React with|Allow Once:|Allow Always:|Deny:|Reply with)|$)").exec(txt); if (!m) return ""; const v = m[1].trim(); return umaLinha ? v.split("\n")[0].trim() : v; };
  const id = (/\/approve\s+(\S+)/.exec(txt) || [])[1] || "";
  let titulo = bloco("Title"), desc = bloco("Description");
  const cmd = bloco("Command");
  if (!titulo) titulo = /exec approval/i.test(txt) ? "Posso executar este comando no computador?" : "Posso fazer isto?";
  if (!desc && cmd) desc = "Comando: " + cmd.replace(/^```|```$/g, "");
  const exp = bloco("Expires in", true);
  const tempo = exp ? exp.replace(/(\d+)\s*m\b/, "$1 minutos").replace(/(\d+)\s*h\b/, "$1 hora(s)").replace(/(\d+)\s*s\b/, "$1 segundos") : "";
  const sempre = /allow-always|Allow Always/i.test(txt);
  return [
    "🔐 *O agente pede sua permissão*",
    "",
    "*" + titulo + "*",
    desc ? desc.slice(0, 700) : "",
    "",
    "Reaja nesta mensagem:",
    "👍 Sim, só desta vez",
    ...(sempre ? ["♾️ Sim, sempre"] : []),
    "👎 Não",
    "",
    (tempo ? "⏱ Vale por " + tempo + ". " : "") + "Se não conseguir reagir, responda com:",
    "/approve " + id + " allow-once  → sim",
    "/approve " + id + " deny  → não",
  ].filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n");
}


// ---------- MODO VISÍVEL: o agente usa o computador como uma pessoa (tela, mouse, teclado, menus) ----------
// Ligado pela Central (motor/modo-visivel.json). As regras entram no "system" (fica em cache no provedor → barato).
let mvCache = { t: 0, ligado: false };
export function modoVisivel() {
  if (Date.now() - mvCache.t < 4000) return mvCache.ligado;
  let ligado = false; try { ligado = !!JSON.parse(fs.readFileSync(path.join(MOTOR, "modo-visivel.json"), "utf8")).ligado; } catch {}
  mvCache = { t: Date.now(), ligado }; return ligado;
}
export const REGRAS_MODO_VISIVEL = `MODO VISÍVEL LIGADO — o dono quer VER você usando o computador como uma pessoa.
- Faça as tarefas pela TELA com a ferramenta "computer" (target "gateway"): abrir programas (launch_app ou menu Iniciar), clicar em menus e botões, digitar, rolar, arrastar, usar atalhos (ctrl+c, alt+tab, Return…), Explorador de Arquivos (criar, renomear, mover e organizar pastas), Outlook/e-mail (abrir, procurar, ler, responder), Excel/Word, configurações do programa, qualquer coisa que uma pessoa faria.
- Sites: use o navegador (ferramenta browser) — o dono acompanha com o cursor verde. Comandos (exec) só para o que não existe na tela ou para conferir um resultado.
- ECONOMIA (obrigatório): para achar botões e campos use primeiro get_accessibility_tree / get_window_state com includeScreenshot:false e clique pelo elementRef; peça screenshot só quando precisar VER algo (imagem, layout) ou o texto não bastar. Não tire screenshot repetida sem ação no meio. Use invoke_menu e set_value quando existirem. Agrupe: digite o texto inteiro de uma vez.
- Antes do clique FINAL que envia, apaga, paga, compra, publica ou desinstala, pergunte ao dono em uma frase curta e espere o "sim".
- Se a tela estiver bloqueada (tela de senha do Windows), avise o dono: só ele pode desbloquear.
- EXCEÇÃO POWER BI, BI E PLANILHAS (obrigatório mesmo no Modo Visível): NUNCA monte gráficos clicando na tela do Power BI Desktop com computer nem escreva scripts próprios para ler Excel. Use sempre exec com node ferramentas\\ler-planilha.mjs, node ferramentas\\powerbi.mjs ... --abrir (gera o .pbit pronto e já abre no Power BI) e node ferramentas\\gerar-bi-html.mjs ... --abrir (gera e abre o painel BI interativo em HTML).
- Ao terminar, diga em 1-3 linhas o que fez e onde ficou o resultado.`;

export default definePluginEntry({
  id: "central-guardas",
  name: "Central de Agentes - guardas",
  description: "Corrige comandos do agente no Windows antes de rodar.",
  register(api) {
    api.on("before_tool_call", (event) => {
      try {
        const p = event?.params || {};
        const g = protegerMotor(p.command, p.workdir || p.cwd);
        if (g?.block) return g;
        const novo = consertar(p.command, tempDir(api));
        if (novo && novo !== p.command) return { params: { ...p, command: novo } };
      } catch {}
      return undefined;
    }, { matcher: ["exec"], priority: 90 });
    // Confirmação do dono antes de ações sem volta. Se ninguém responder em 10 min, a ação NÃO acontece e o agente avisa.
    api.on("before_tool_call", (event, ctx) => {
      try { return precisaConfirmar(event?.toolName, event?.params || {}, ctx?.sessionKey || event?.runId) || undefined; } catch { return undefined; }
    }, { matcher: ["exec", "browser"], priority: 50 });
    api.on("before_tool_call", async () => { try { await garantirChrome(); } catch {} return undefined; }, { matcher: ["browser"], priority: 95 });
    api.on("message_sending", (event) => { try { const t = traduzirAprovacao(event?.content); return t ? { content: t } : undefined; } catch { return undefined; } }, { priority: 10 });
    api.on("before_prompt_build", () => { try { return modoVisivel() ? { appendSystemContext: REGRAS_MODO_VISIVEL } : undefined; } catch { return undefined; } }, { priority: 40 });
    // Conectores (e-mail e apps): mesma regra de confirmação.
    api.on("before_tool_call", (event, ctx) => {
      try { return confirmarConector(event?.toolName, event?.params || {}, ctx?.sessionKey || event?.runId) || undefined; } catch { return undefined; }
    }, { priority: 50 });
  },
});
