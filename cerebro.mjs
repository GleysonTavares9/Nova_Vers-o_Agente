// Cérebro do Agente Autônomo — Raciocínio Multimodal, Self-Healing, Skill Bank Vetorial, Sandbox e RPC
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";

export function criarDetectorAntiLoop() {
  let ultimaCoordenada = { x: 0, y: 0, caixa: null };
  let contadorRepeticoes = 0;

  return function validarDecisao(decisaoIA) {
    if (!decisaoIA || typeof decisaoIA !== "object") return decisaoIA;

    const acao = String(decisaoIA.acao || "").toLowerCase();
    if (acao === "click" || acao === "doubleclick" || acao === "rightclick" || acao === "som_click") {
      const mesmaCaixa = decisaoIA.caixa != null && ultimaCoordenada.caixa != null && Number(decisaoIA.caixa) === Number(ultimaCoordenada.caixa);
      const dx = Math.abs((Number(decisaoIA.x) || 0) - ultimaCoordenada.x);
      const dy = Math.abs((Number(decisaoIA.y) || 0) - ultimaCoordenada.y);

      if (mesmaCaixa || (dx < 5 && dy < 5 && (decisaoIA.x != null || decisaoIA.y != null))) {
        contadorRepeticoes++;
        console.warn(`⚠️ Alerta Anti-loop: Tentativa repetida (${contadorRepeticoes}ª vez) em (${decisaoIA.x ?? "?"}, ${decisaoIA.y ?? "?"}) caixa=${decisaoIA.caixa ?? "-"}.`);
      } else {
        contadorRepeticoes = 0;
      }

      if (contadorRepeticoes >= 3) {
        console.error("🛑 Interrupção de segurança ativada: Loop infinito detectado. Forçando pausa e mudança de rota.");
        decisaoIA.acao = "wait";
        decisaoIA.tempoEspera = 4000;
        decisaoIA.pensamento = "Detectei repetição de cliques no mesmo local sem progresso. Aguardando para reavaliar a tela.";
        contadorRepeticoes = 0;
      }

      ultimaCoordenada = {
        x: Number(decisaoIA.x) || 0,
        y: Number(decisaoIA.y) || 0,
        caixa: decisaoIA.caixa ?? null
      };
    } else {
      contadorRepeticoes = 0;
    }

    return decisaoIA;
  };
}

/**
 * Invoca o cérebro multimodal do agente (com suporte nativo ao Google AI Studio / Gemini ou provedor OpenAI-compatível)
 * para decidir a próxima ação a partir da visão da tela (inclusive anotada com Set-of-Mark).
 * @param {Array} historicoMensagens - Histórico acumulado da sessão
 * @param {string} printBase64 - Captura da tela em base64 (sem o prefixo data:image)
 * @param {object} opts - Opções (apiKey, geminiKey, model, baseUrl, detector, somMapa, objetivo, chatFn)
 */
export async function invocarCerebroDoAgente(historicoMensagens = [], printBase64 = "", opts = {}) {
  const geminiKey = opts.geminiKey || process.env.GEMINI_API_KEY || "";
  const apiKey = opts.apiKey || geminiKey || process.env.OPENROUTER_API_KEY || "";
  const baseUrl = (
    opts.baseUrl ||
    (geminiKey && !opts.apiKey
      ? "https://generativelanguage.googleapis.com/v1beta/openai"
      : "https://generativelanguage.googleapis.com/v1beta/openai")
  ).replace(/\/+$/, "");
  const model = opts.model || (baseUrl.includes("generativelanguage.googleapis.com") ? "gemini-2.5-flash" : "gemini-flash-lite-latest");
  const detector = opts.detector || criarDetectorAntiLoop();
  const somMapa = opts.somMapa && typeof opts.somMapa === "object" ? opts.somMapa : null;

  let contextoSom = "";
  if (somMapa) {
    const itens = Object.entries(somMapa)
      .slice(0, 80)
      .map(([id, info]) => `[${id}] ${info.type || "Elemento"}: "${info.label || ""}" (${info.x}, ${info.y})`)
      .join("\n");
    if (itens) {
      contextoSom = `\n\nMAPA SET-OF-MARK (caixas numeradas desenhadas na imagem):\n${itens}\nPara clicar em um elemento enumerado, informe "acao": "click" (ou "som_click") e "caixa": <numero>.`;
    }
  }

  const promptSistema = {
    role: "system",
    content: `Você é um Agente Desktop Autônomo de Ação Geral.
Analise o estado atual da tela do usuário e decida o próximo passo físico para alcançar o objetivo.${opts.objetivo ? `\n\nOBJETIVO ATUAL: ${opts.objetivo}` : ""}

DIRETRIZES DE EXECUÇÃO:
1. Se houver caixas numeradas [N] (Set-of-Mark) na imagem, escolha preferencialmente o número da caixa em "caixa" (ex.: "caixa": 14) além de "x" e "y" se aplicável.
2. Caso não haja caixas, calcule com precisão as coordenadas X e Y com base no posicionamento visual dos elementos.
3. Se a imagem atual for idêntica à anterior e o seu comando for o mesmo, mude a estratégia para evitar loops.
4. Responda única e exclusivamente no formato JSON especificado.${contextoSom}`
  };

  const conteudoUsuario = [
    { type: "text", text: opts.objetivo ? `Estado atual da tela. Objetivo: ${opts.objetivo}. Qual a próxima ação?` : "Aqui está o estado atual da minha área de trabalho/navegador. Qual a próxima ação?" }
  ];
  if (printBase64) {
    conteudoUsuario.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${printBase64}` } });
  }

  const novaEntradaVisao = { role: "user", content: conteudoUsuario };
  const mensagensLimpas = (Array.isArray(historicoMensagens) ? historicoMensagens : []).filter(m => m.role !== "system");
  const payloadMensagens = [promptSistema, ...mensagensLimpas, novaEntradaVisao];

  const aplicarPosProcessamento = (parsed) => {
    if (parsed && parsed.caixa != null && somMapa) {
      const box = somMapa[String(parsed.caixa)];
      if (box) {
        parsed.x = Number(box.x);
        parsed.y = Number(box.y);
      }
    }
    return detector(parsed);
  };

  if (typeof opts.chatFn === "function") {
    try {
      const r = await opts.chatFn({ messages: payloadMensagens, response_format: { type: "json_object" } });
      const raw = r?.message?.content || r?.content || "{}";
      const limpo = String(raw).replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
      return aplicarPosProcessamento(JSON.parse(limpo));
    } catch (erro) {
      console.error("⚠️ Falha via chatFn multimodal:", erro.message);
      return {
        pensamento: "Falha ao processar visão via provedor interno. Aguardando para reavaliar.",
        acao: "wait",
        tempoEspera: 3000
      };
    }
  }

  const payload = {
    model,
    messages: payloadMensagens,
    response_format: { type: "json_object" }
  };

  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), opts.timeout || 35000);

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {})
      },
      body: JSON.stringify(payload),
      signal: ctl.signal
    }).finally(() => clearTimeout(timer));

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Gateway retornou HTTP ${res.status}: ${errText.slice(0, 300)}`);
    }

    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || "{}";
    const limpo = String(content).replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const parsed = JSON.parse(limpo);

    return aplicarPosProcessamento(parsed);
  } catch (erro) {
    console.error("⚠️ Falha de comunicação com o Cérebro do Agente:", erro.message);
    return {
      pensamento: "Detectei uma falha de conexão ou oscilação na API. Aguardando alguns segundos para reavaliar a tela.",
      acao: "wait",
      tempoEspera: 4000
    };
  }
}

/* ============================================================================
 * Pilar 5: Segurança e Sandbox de Execução
 * ========================================================================== */

const DESTRUCTIVE_VERBS_RE = /\b(Remove-Item|rm|rmdir|rd|del|erase|shutil\.rmtree|os\.remove|os\.unlink|fs\.rmSync|fs\.unlinkSync|unlink|rimraf)\b/i;
const PROTECTED_TARGET_RE = /([A-Za-z]:\\(?:Windows|Program Files|Program Files \(x86\)|ProgramData|Users\\[^\\/\s"']+(?:\\(?:Desktop|Documents|Documentos|Downloads|Pictures|Imagens|AppData))?)\s*["'`]?$|["'`](?:C:\\|\/|\/home|\/etc|\/usr|\/var)["'`]|\.\.[\\/]\.\.|%USERPROFILE%|%WINDIR%|%SYSTEMROOT%|%APPDATA%|\$env:USERPROFILE|\$env:SystemRoot)/i;
const CRITICAL_SYSTEM_CMDS_RE = /\b(format\s+[a-z]:|diskpart\b|bcdedit\b|cipher\s+\/w|reg\s+delete\s+["']?(?:HKLM|HKCR|HKCU\\Software\\Microsoft\\Windows)|Stop-Computer|Restart-Computer|shutdown\s+\/[sr])/i;
const HOST_SECRET_FILE_ACCESS_RE = /(?:open|readFileSync|readFile|cat|Get-Content|type)\s*\(?\s*["'`][^"'`]*(?:\.\.[\\/].*\.(?:env|json)|config\.json|\.env\b)/i;

const SAFE_SANDBOX_ENV_KEYS = [
  "PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "WINDIR", "COMSPEC",
  "ComSpec", "OS", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE",
  "LANG", "LC_ALL", "PYTHONUTF8", "SYSTEMDRIVE", "SystemDrive"
];

/**
 * Constroi um objeto de ambiente sanitizado para o processo do Sandbox,
 * removendo todas as chaves de API, tokens e segredos do host.
 */
export function sanitizarAmbienteSandbox(runDir, hostEnv = process.env) {
  const clean = {};
  for (const key of SAFE_SANDBOX_ENV_KEYS) {
    if (hostEnv && hostEnv[key] != null) {
      clean[key] = String(hostEnv[key]);
    }
  }
  clean.TEMP = runDir;
  clean.TMP = runDir;
  clean.TMPDIR = runDir;
  clean.HOME = runDir;
  clean.USERPROFILE = runDir;
  clean.PYTHONIOENCODING = "utf-8";
  clean.CDA_SANDBOX = "1";
  clean.CDA_SANDBOX_ISOLATED = "1";
  clean.CDA_SANDBOX_DIR = runDir;
  return clean;
}

/**
 * Valida estaticamente o código antes de executar no sandbox para impedir destruição acidental de diretórios críticos
 * e impedir acesso direto a arquivos de segredo do host (.env / config.json).
 */
export function validarCodigoSeguro(codigo, linguagem = "python", allowedRoot = "") {
  const txt = String(codigo || "");
  if (!txt.trim()) return { ok: false, motivo: "Código vazio." };
  if (CRITICAL_SYSTEM_CMDS_RE.test(txt)) {
    return { ok: false, motivo: "Comando crítico de sistema bloqueado pelo Sandbox (formatação, registro ou desligamento)." };
  }
  if (HOST_SECRET_FILE_ACCESS_RE.test(txt)) {
    return { ok: false, motivo: "Acesso direto a arquivos de configuração ou .env do host bloqueado pelo Sandbox." };
  }

  const linhas = txt.split(/\r?\n/);
  for (const linha of linhas) {
    if (DESTRUCTIVE_VERBS_RE.test(linha)) {
      // Permite apagar somente se mencionar explicitamente o próprio diretório temporário/.sandbox
      const norm = linha.toLowerCase();
      const temAlvoSandbox = norm.includes(".sandbox") || (allowedRoot && norm.includes(String(allowedRoot).toLowerCase()));
      if (!temAlvoSandbox && (PROTECTED_TARGET_RE.test(linha) || /desktop|documentos|documents|centralagentes|program files|c:\\\\?["'\s]/i.test(linha) || /-recurse|-rf|\s+\/s\s+\/q/i.test(linha))) {
        return {
          ok: false,
          motivo: `Operação destrutiva bloqueada pelo Sandbox fora da área isolada: "${linha.trim().slice(0, 120)}"`
        };
      }
    }
  }
  return { ok: true };
}

function temDockerDisponivel() {
  try {
    const r = spawnSync("docker", ["info"], { stdio: "ignore", timeout: 3000, windowsHide: true });
    return r.status === 0;
  } catch {
    return false;
  }
}

function encontrarPython() {
  const candidatos = process.platform === "win32" ? ["python", "py"] : ["python3", "python"];
  for (const bin of candidatos) {
    try {
      const args = bin === "py" ? ["-3", "--version"] : ["--version"];
      const r = spawnSync(bin, args, { encoding: "utf8", timeout: 4000, windowsHide: true });
      if (r.status === 0) return { bin, preArgs: bin === "py" ? ["-3"] : [] };
    } catch {}
  }
  return null;
}

/**
 * Executa código Python, PowerShell ou Node.js dentro de um diretório isolado (.sandbox) ou contêiner Docker.
 */
export async function executarNoSandbox({ codigo, linguagem = "python", args = [], timeout = 45000, baseDir = process.cwd(), useDocker = false, hostEnv = process.env }) {
  const sandboxRoot = path.join(baseDir, "meus-arquivos", ".sandbox");
  const runDir = path.join(sandboxRoot, `run-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`);
  fs.mkdirSync(runDir, { recursive: true });

  const validacao = validarCodigoSeguro(codigo, linguagem, runDir);
  if (!validacao.ok) {
    return {
      ok: false,
      blocked: true,
      exitCode: -1,
      stdout: "",
      stderr: validacao.motivo,
      runDir
    };
  }

  const lang = String(linguagem || "python").toLowerCase();
  const ext = lang === "powershell" || lang === "ps1" ? "ps1" : (lang === "node" || lang === "js" || lang === "javascript" ? "mjs" : "py");
  const scriptName = `script.${ext}`;
  const scriptPath = path.join(runDir, scriptName);
  const content = ext === "ps1" ? "\ufeff" + String(codigo).replace(/\r?\n/g, "\r\n") : String(codigo);
  fs.writeFileSync(scriptPath, content, "utf8");

  let cmd = "";
  let cmdArgs = [];
  let modo = "sandbox-local";

  if (useDocker && ext === "py" && temDockerDisponivel()) {
    modo = "docker";
    cmd = "docker";
    cmdArgs = ["run", "--rm", "--network=none", "-v", `${runDir}:/work`, "-w", "/work", "python:3.11-slim", "python", scriptName, ...args.map(String)];
  } else if (ext === "py") {
    const py = encontrarPython();
    if (!py) {
      return { ok: false, exitCode: 127, stdout: "", stderr: "Interpretador Python não encontrado neste computador.", runDir, modo };
    }
    cmd = py.bin;
    cmdArgs = [...py.preArgs, scriptPath, ...args.map(String)];
  } else if (ext === "ps1") {
    cmd = "powershell.exe";
    cmdArgs = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, ...args.map(String)];
  } else {
    cmd = process.execPath;
    cmdArgs = [scriptPath, ...args.map(String)];
  }

  return await new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let finished = false;

    const child = spawn(cmd, cmdArgs, {
      cwd: runDir,
      windowsHide: true,
      env: sanitizarAmbienteSandbox(runDir, hostEnv)
    });

    const killTree = () => {
      if (process.platform === "win32" && child.pid) {
        try { spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }); } catch {}
      }
      try { child.kill("SIGKILL"); } catch {}
    };

    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      stderr += `\n[Sandbox Timeout] Execução excedeu o limite de ${Math.round(timeout / 1000)}s e foi encerrada.`;
      killTree();
      resolve({ ok: false, exitCode: 124, stdout: stdout.trim(), stderr: stderr.trim(), runDir, modo });
    }, timeout);

    child.stdout?.on("data", (d) => {
      if (stdout.length < 1024 * 512) stdout += String(d);
    });
    child.stderr?.on("data", (d) => {
      if (stderr.length < 1024 * 512) stderr += String(d);
    });
    child.on("error", (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ ok: false, exitCode: 1, stdout: stdout.trim(), stderr: (stderr + "\n" + err.message).trim(), runDir, modo });
    });
    child.on("close", (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        ok: code === 0,
        exitCode: typeof code === "number" ? code : 1,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        runDir,
        modo
      });
    });
  });
}

/* ============================================================================
 * Pilar 4: Banco de Habilidades Vetorial (Skill Bank Local + RAG)
 * ========================================================================== */

const VEC_DIM = 256;

function normalizarTexto(texto) {
  return String(texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hashFnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Gera um vetor de embedding local de 256 dimensões baseado em palavras-chave e trigramas.
 * Funciona instantaneamente e 100% offline sem precisar de API externa.
 */
export function gerarVetorLocal(texto) {
  const vec = new Float64Array(VEC_DIM);
  const norm = normalizarTexto(texto);
  if (!norm) return Array.from(vec);

  const tokens = norm.split(" ").filter(Boolean);
  for (const tok of tokens) {
    const idx = hashFnv1a("w:" + tok) % VEC_DIM;
    vec[idx] += 2.0;
    if (tok.length >= 3) {
      for (let i = 0; i <= tok.length - 3; i++) {
        const tri = tok.slice(i, i + 3);
        const tIdx = hashFnv1a("t:" + tri) % VEC_DIM;
        vec[tIdx] += 0.6;
      }
    }
  }

  let mag = 0;
  for (let i = 0; i < VEC_DIM; i++) mag += vec[i] * vec[i];
  mag = Math.sqrt(mag) || 1;
  const out = new Array(VEC_DIM);
  for (let i = 0; i < VEC_DIM; i++) out[i] = Number((vec[i] / mag).toFixed(6));
  return out;
}

export function similaridadeCosseno(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0, ma = 0, mb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    ma += a[i] * a[i];
    mb += b[i] * b[i];
  }
  const denom = Math.sqrt(ma) * Math.sqrt(mb);
  return denom ? dot / denom : 0;
}

export function criarSkillBank({ dir, getGeminiKey = () => "" }) {
  const BANK_DIR = path.join(dir, "dados", "skill-bank");
  const SKILLS_DIR = path.join(BANK_DIR, "skills");
  const INDEX_FILE = path.join(BANK_DIR, "index.json");
  fs.mkdirSync(SKILLS_DIR, { recursive: true });

  let index = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
    if (Array.isArray(parsed)) index = parsed;
  } catch {}

  const saveIndex = () => {
    fs.mkdirSync(BANK_DIR, { recursive: true });
    fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2), "utf8");
  };

  async function gerarVetorGemini(texto) {
    const key = typeof getGeminiKey === "function" ? getGeminiKey() : "";
    if (!key) return null;
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 5000);
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: { parts: [{ text: String(texto).slice(0, 2000) }] } }),
        signal: ctl.signal
      }).finally(() => clearTimeout(t));
      if (!r.ok) return null;
      const j = await r.json();
      return Array.isArray(j?.embedding?.values) ? j.embedding.values : null;
    } catch {
      return null;
    }
  }

  async function salvar({ task, description = "", code, linguagem = "python", params = [] }) {
    if (!task || !code) return null;
    const normTask = normalizarTexto(task);
    const existing = index.find(x => normalizarTexto(x.task) === normTask && x.linguagem === linguagem);
    const ext = linguagem === "powershell" || linguagem === "ps1" ? "ps1" : (linguagem === "node" || linguagem === "js" ? "mjs" : "py");
    let filename = existing?.file;
    if (!filename) {
      const num = String(index.length + 1).padStart(3, "0");
      const slug = normTask.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 32) || "tarefa";
      filename = `skill_${num}_${slug}.${ext}`;
    }

    const filePath = path.join(SKILLS_DIR, filename);
    fs.writeFileSync(filePath, String(code), "utf8");

    const textoBusca = `${task} ${description} ${(params || []).join(" ")}`.trim();
    const localVec = gerarVetorLocal(textoBusca);
    const remoteVec = await gerarVetorGemini(textoBusca);

    const record = {
      id: existing?.id || `skill_${Date.now().toString(36)}`,
      task: String(task).trim(),
      description: String(description || task).trim(),
      file: filename,
      linguagem,
      params: Array.isArray(params) ? params : [],
      vector: localVec,
      geminiVector: remoteVec || undefined,
      uses: (existing?.uses || 0) + 1,
      updatedAt: Date.now()
    };

    if (existing) {
      Object.assign(existing, record);
    } else {
      index.push(record);
    }
    saveIndex();
    return { ...record, filePath };
  }

  async function buscar(tarefa, topK = 3, limiar = 0.35) {
    if (!index.length || !tarefa) return [];
    const qLocal = gerarVetorLocal(tarefa);
    const hasGemini = index.some(x => Array.isArray(x.geminiVector));
    const qGemini = hasGemini ? await gerarVetorGemini(tarefa) : null;

    const scored = index.map((entry) => {
      const sLocal = similaridadeCosseno(qLocal, entry.vector);
      const sGemini = qGemini && entry.geminiVector ? similaridadeCosseno(qGemini, entry.geminiVector) : null;
      const score = sGemini !== null ? (sGemini * 0.65 + sLocal * 0.35) : sLocal;
      const filePath = path.join(SKILLS_DIR, entry.file);
      let code = "";
      try { code = fs.readFileSync(filePath, "utf8"); } catch {}
      return {
        id: entry.id,
        task: entry.task,
        description: entry.description,
        file: entry.file,
        filePath,
        linguagem: entry.linguagem,
        params: entry.params || [],
        uses: entry.uses || 1,
        score: Number(score.toFixed(4)),
        code
      };
    }).filter(x => x.score >= limiar && x.code);

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  async function construirContextoRag(tarefa) {
    const hits = await buscar(tarefa, 2, 0.42);
    if (!hits.length) return "";
    const top = hits[0];
    return [
      `SKILL BANK (RAG): Habilidade validada encontrada (${Math.round(top.score * 100)}% de compatibilidade):`,
      `- Arquivo: ${top.file} (${top.filePath})`,
      `- Tarefa: ${top.task}`,
      `Antes de criar um script do zero, reutilize/adapte esta habilidade com os novos parâmetros:`,
      "```" + (top.linguagem || "python"),
      top.code.slice(0, 4000),
      "```"
    ].join("\n");
  }

  function listar() {
    return index.map(({ id, task, description, file, linguagem, uses, updatedAt }) => ({
      id, task, description, file, linguagem, uses, updatedAt
    })).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  return { salvar, buscar, construirContextoRag, listar, dir: BANK_DIR, skillsDir: SKILLS_DIR };
}

/* ============================================================================
 * Pilar 1: Loop de Self-Healing (Auto-Correção até 3 tentativas)
 * ========================================================================== */

function extrairBlocoCodigo(texto) {
  const s = String(texto || "").trim();
  const match = s.match(/```(?:[a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/);
  if (match && match[1]) return match[1].trim();
  return s;
}

/**
 * Executa código no Sandbox com loop automático de Self-Healing.
 * Em caso de falha (exitCode !== 0), intercepta stderr, envia o prompt de correção ao LLM e reexecuta (até maxTentativas).
 * Quando concluir com exitCode === 0 e houver tarefa associada, salva automaticamente no Skill Bank.
 */
export async function executarComAutoCorrecao({
  codigo = "",
  linguagem = "python",
  tarefa = "",
  args = [],
  maxTentativas = 3,
  timeout = 45000,
  baseDir = process.cwd(),
  chatFn = null,
  skillBank = null,
  useDocker = false
}) {
  const historico = [];
  let codigoAtual = String(codigo || "").trim();
  let reutilizouSkill = null;

  // RAG prévio: se há Skill Bank e tarefa, tenta recuperar habilidade existente se código inicial estiver vazio
  if (!codigoAtual && tarefa && skillBank) {
    const encontrados = await skillBank.buscar(tarefa, 1, 0.45);
    if (encontrados.length) {
      codigoAtual = encontrados[0].code;
      reutilizouSkill = { file: encontrados[0].file, score: encontrados[0].score };
    }
  }

  if (!codigoAtual && tarefa && typeof chatFn === "function") {
    const ragCtx = skillBank ? await skillBank.construirContextoRag(tarefa) : "";
    const gen = await chatFn({
      messages: [
        { role: "system", content: `Gere APENAS o código ${linguagem} executável, completo e autônomo para resolver a tarefa solicitada. Não inclua explicações fora de blocos de código.` },
        { role: "user", content: `${ragCtx ? ragCtx + "\n\n" : ""}Tarefa: ${tarefa}` }
      ]
    });
    codigoAtual = extrairBlocoCodigo(gen?.message?.content || gen?.content || "");
  }

  for (let tentativa = 1; tentativa <= maxTentativas; tentativa++) {
    const res = await executarNoSandbox({
      codigo: codigoAtual,
      linguagem,
      args,
      timeout,
      baseDir,
      useDocker
    });

    historico.push({
      tentativa,
      exitCode: res.exitCode,
      ok: res.ok,
      blocked: !!res.blocked,
      stdout: res.stdout,
      stderr: res.stderr
    });

    if (res.ok && res.exitCode === 0) {
      let skillSaved = null;
      if (skillBank && tarefa) {
        skillSaved = await skillBank.salvar({
          task: tarefa,
          description: `Script ${linguagem} validado em ${tentativa} tentativa(s)`,
          code: codigoAtual,
          linguagem
        });
      }
      return {
        ok: true,
        tentativas: tentativa,
        stdout: res.stdout,
        stderr: res.stderr,
        codigoFinal: codigoAtual,
        reutilizouSkill,
        skillSaved,
        modo: res.modo,
        historico
      };
    }

    // Se bloqueado por segurança no sandbox, não tenta driblar, apenas devolve o erro de segurança
    if (res.blocked) {
      return {
        ok: false,
        blocked: true,
        tentativas: tentativa,
        stdout: res.stdout,
        stderr: res.stderr,
        codigoFinal: codigoAtual,
        historico
      };
    }

    // Se atingiu o limite de tentativas ou não há LLM para reescrever, encerra
    if (tentativa >= maxTentativas || typeof chatFn !== "function") {
      return {
        ok: false,
        tentativas: tentativa,
        stdout: res.stdout,
        stderr: res.stderr || "Falha na execução.",
        codigoFinal: codigoAtual,
        historico
      };
    }

    // Prompt de fallback automático do Self-Healing (sem pedir permissão humana)
    const stderrReal = res.stderr || res.stdout || `Exit code ${res.exitCode}`;
    const promptCorrecao = `Ocorreu o erro:\n${stderrReal}\n\nReescreva a função contornando este problema e execute novamente. Não peça permissão, apenas resolva.\nRetorne APENAS o código ${linguagem} corrigido e completo, sem explicações adicionais.\n\nCódigo atual:\n\`\`\`${linguagem}\n${codigoAtual}\n\`\`\``;

    try {
      const resposta = await chatFn({
        messages: [
          { role: "system", content: "Você é um engenheiro de automação autônomo em loop de auto-correção. Reescreva o script corrigindo o erro de stderr imediatamente." },
          { role: "user", content: promptCorrecao }
        ]
      });
      const novoCodigo = extrairBlocoCodigo(resposta?.message?.content || resposta?.content || "");
      if (novoCodigo) {
        codigoAtual = novoCodigo;
      } else {
        break;
      }
    } catch (e) {
      historico[historico.length - 1].erroCorrecao = e.message;
      break;
    }
  }

  const ultimo = historico[historico.length - 1] || {};
  return {
    ok: false,
    tentativas: historico.length,
    stdout: ultimo.stdout || "",
    stderr: ultimo.stderr || "Limite de tentativas atingido.",
    codigoFinal: codigoAtual,
    historico
  };
}

/* ============================================================================
 * Validador da Ponte RPC de Atuação Física (Mouse / Teclado / SoM)
 * ========================================================================== */

const RPC_ALLOWED_ACTIONS = new Set(["click", "doubleclick", "rightclick", "move", "type", "keypress", "scroll", "som_click", "focus"]);

export function validarComandoRpcAtuador(cmd, detector = null) {
  if (!cmd || typeof cmd !== "object") {
    return { ok: false, motivo: "Payload RPC inválido." };
  }
  const acao = String(cmd.acao || "").toLowerCase().trim();
  if (!RPC_ALLOWED_ACTIONS.has(acao)) {
    return { ok: false, motivo: `Ação RPC não permitida: ${acao}` };
  }

  const limpo = {
    acao,
    caixa: cmd.caixa != null ? Math.max(1, Math.min(9999, Math.trunc(Number(cmd.caixa)))) : null,
    x: cmd.x != null ? Math.max(0, Math.min(10000, Math.round(Number(cmd.x)))) : null,
    y: cmd.y != null ? Math.max(0, Math.min(10000, Math.round(Number(cmd.y)))) : null,
    texto: cmd.texto != null ? String(cmd.texto).slice(0, 2000) : "",
    janela: cmd.janela != null ? String(cmd.janela).slice(0, 120) : "",
    delta: cmd.delta != null ? Math.max(-2000, Math.min(2000, Math.round(Number(cmd.delta)))) : 0
  };

  if ((acao === "click" || acao === "doubleclick" || acao === "rightclick" || acao === "move") && limpo.caixa == null && (limpo.x == null || limpo.y == null || Number.isNaN(limpo.x) || Number.isNaN(limpo.y))) {
    return { ok: false, motivo: "Informe caixa (Set-of-Mark) ou coordenadas X e Y válidas." };
  }
  if (acao === "som_click" && limpo.caixa == null) {
    return { ok: false, motivo: "Ação som_click exige o número da caixa." };
  }

  if (typeof detector === "function") {
    const verificado = detector({ ...limpo });
    if (verificado.acao === "wait") {
      return {
        ok: false,
        loopDetected: true,
        motivo: verificado.pensamento || "Loop de cliques repetidos bloqueado pela ponte RPC."
      };
    }
  }

  return { ok: true, comando: limpo };
}

/* ============================================================================
 * Phase 1: Variáveis de Ambiente (.env) & Matriz de Roteamento Multi-Modelo
 * ========================================================================== */

export function carregarVariaveisAmbiente(envFilePath = path.join(process.cwd(), ".env"), targetEnv = process.env) {
  try {
    if (!fs.existsSync(envFilePath)) return { loaded: false, count: 0 };
    const raw = fs.readFileSync(envFilePath, "utf8");
    let count = 0;
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (targetEnv[key] === undefined) {
        targetEnv[key] = val;
        count++;
      }
    }
    return { loaded: true, count };
  } catch {
    return { loaded: false, count: 0 };
  }
}

export const MODEL_ROUTING_MATRIX = Object.freeze({
  orchestrator: Object.freeze({
    role: "Orchestrator / Planner",
    primary: "claude-fable-5.2",
    fallback: "gemini-3.8-pro",
    timeoutMs: 45000,
    costPer1kInput: 0.008,
    costPer1kOutput: 0.024
  }),
  code_engineer: Object.freeze({
    role: "Code & Sandbox Engineer",
    primary: "claude-opus-5.5",
    fallback: "deepseek-v4.1-flash",
    timeoutMs: 90000,
    costPer1kInput: 0.015,
    costPer1kOutput: 0.075
  }),
  web_computer_use: Object.freeze({
    role: "Web & Computer Use",
    primary: "gpt-6-astra",
    fallback: "claude-sonnet-5.5",
    timeoutMs: 60000,
    costPer1kInput: 0.005,
    costPer1kOutput: 0.015
  }),
  search: Object.freeze({
    role: "Real-Time Search Tool",
    primary: "Perplexity Search API",
    fallback: "Tavily / DuckDuckGo",
    timeoutMs: 15000,
    costPer1kInput: 0.001,
    costPer1kOutput: 0.001
  }),
  multimodal: Object.freeze({
    role: "Multimodal & Long Context",
    primary: "gemini-3.8-flash",
    fallback: "gpt-6-astra",
    timeoutMs: 60000,
    costPer1kInput: 0.0005,
    costPer1kOutput: 0.002
  })
});

export function classificarEspecialistaSubtarefa(descricao = "") {
  const txt = String(descricao || "").toLowerCase();
  if (/(pesquis|busca|not[ií]cia|selic|ipca|cota[cç][aã]o|search|perplexity|tavily|tempo real|web\s*search)/.test(txt)) {
    return "search";
  }
  if (/(imagem|gerar imagem|foto|print|ocr|pdf|documento longo|áudio|vídeo|video|multimodal|analisar tela)/.test(txt)) {
    return "multimodal";
  }
  if (/(c[oó]digo|script|python|node|html|p[aá]gina|site|planilha|excel|xlsx|sandbox|api|sql|automação)/.test(txt)) {
    return "code_engineer";
  }
  if (/(e-?mail|whatsapp|navegar|clicar|mouse|teclado|janela|formul[aá]rio|browser|computador|pagamento|transfer[eê]ncia)/.test(txt)) {
    return "web_computer_use";
  }
  return "orchestrator";
}

export function resolverGatewayUnificado(env = process.env) {
  if (env.LITELLM_BASE_URL) {
    return {
      gateway: "litellm",
      baseUrl: String(env.LITELLM_BASE_URL).replace(/\/+$/, ""),
      apiKey: String(env.LITELLM_API_KEY || "")
    };
  }
  if (env.OPENROUTER_API_KEY) {
    return {
      gateway: "openrouter",
      baseUrl: String(env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/+$/, ""),
      apiKey: String(env.OPENROUTER_API_KEY)
    };
  }
  return {
    gateway: "direct-env",
    baseUrl: String(env.GEMINI_API_KEY ? "https://generativelanguage.googleapis.com/v1beta/openai" : "").replace(/\/+$/, ""),
    apiKey: String(env.GEMINI_API_KEY || env.ANTHROPIC_API_KEY || env.OPENAI_API_KEY || env.DEEPSEEK_API_KEY || "")
  };
}

export function rotearModeloPorFuncao(funcao = "orchestrator", { preferFallback = false, env = process.env } = {}) {
  const key = MODEL_ROUTING_MATRIX[funcao] ? funcao : classificarEspecialistaSubtarefa(funcao);
  const spec = MODEL_ROUTING_MATRIX[key] || MODEL_ROUTING_MATRIX.orchestrator;
  const gw = resolverGatewayUnificado(env);
  return {
    funcao: key,
    role: spec.role,
    model: preferFallback ? spec.fallback : spec.primary,
    primaryModel: spec.primary,
    fallbackModel: spec.fallback,
    timeoutMs: spec.timeoutMs,
    gateway: gw.gateway,
    baseUrl: gw.baseUrl,
    hasApiKey: !!gw.apiKey
  };
}

export async function invocarModeloRoteado({
  funcao = "orchestrator",
  messages = [],
  env = process.env,
  fetchFn = fetch,
  invokerFn = null,
  monitorCusto = null
}) {
  const spec = MODEL_ROUTING_MATRIX[funcao] || MODEL_ROUTING_MATRIX.orchestrator;
  const gw = resolverGatewayUnificado(env);
  const tentativas = [spec.primary, spec.fallback];
  let lastErr = null;

  for (let i = 0; i < tentativas.length; i++) {
    const model = tentativas[i];
    const started = Date.now();
    try {
      let out;
      if (typeof invokerFn === "function") {
        out = await invokerFn({ funcao, model, timeoutMs: spec.timeoutMs, gateway: gw.gateway, messages });
      } else {
        if (!gw.baseUrl || !gw.apiKey) {
          throw new Error(`Gateway ${gw.gateway} sem credenciais configuradas no ambiente para ${model}.`);
        }
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), spec.timeoutMs);
        const res = await fetchFn(`${gw.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${gw.apiKey}`
          },
          body: JSON.stringify({ model, messages }),
          signal: ctl.signal
        }).finally(() => clearTimeout(timer));
        if (!res.ok) throw new Error(`HTTP ${res.status} ao invocar ${model}`);
        const data = await res.json();
        out = {
          content: data?.choices?.[0]?.message?.content || "",
          usage: data?.usage || {}
        };
      }

      const usage = out?.usage || {};
      const promptTokens = Number(usage.prompt_tokens || Math.ceil(JSON.stringify(messages).length / 4));
      const completionTokens = Number(usage.completion_tokens || Math.ceil(String(out?.content || "").length / 4));
      if (monitorCusto) {
        monitorCusto.registrarUso({
          funcao,
          model,
          promptTokens,
          completionTokens,
          costPer1kInput: spec.costPer1kInput,
          costPer1kOutput: spec.costPer1kOutput
        });
      }

      return {
        ok: true,
        funcao,
        modelUsed: model,
        usedFallback: i > 0,
        gateway: gw.gateway,
        timeoutMs: spec.timeoutMs,
        latencyMs: Date.now() - started,
        usage: { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens },
        content: out?.content ?? ""
      };
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr || new Error(`Falha ao rotear função ${funcao}`);
}

/* ============================================================================
 * Phase 1.1: Plug-and-Play Web Search Adapter (Perplexity -> Tavily -> DuckDuckGo)
 * ========================================================================== */

function stripHtmlTags(s) {
  return String(s || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizarResultadosBusca(providerUsed, rawItems = []) {
  const validProviders = new Set(["perplexity", "tavily", "duckduckgo"]);
  const provider_used = validProviders.has(providerUsed) ? providerUsed : "duckduckgo";
  const results = (Array.isArray(rawItems) ? rawItems : [])
    .filter(Boolean)
    .map((item) => {
      const rawDate = item.published_date ?? item.date ?? item.publishedDate ?? null;
      const dateMatch = rawDate ? String(rawDate).match(/\d{4}-\d{2}-\d{2}/) : null;
      return {
        title: stripHtmlTags(item.title || item.name || item.url || "Sem título").slice(0, 220),
        url: String(item.url || item.link || "").trim(),
        snippet: stripHtmlTags(item.snippet || item.content || item.text || item.description || "").slice(0, 600),
        published_date: dateMatch ? dateMatch[0] : null
      };
    })
    .filter((r) => r.url);

  return { provider_used, results };
}

export async function executarWebSearchAdapter({
  query = "",
  search_recency_filter = "month",
  limit = 5,
  env = process.env,
  fetchFn = fetch,
  onWarn = null,
  timeoutMs = MODEL_ROUTING_MATRIX.search.timeoutMs
} = {}) {
  const q = String(query || "").trim();
  if (!q) throw new Error("Parâmetro 'query' é obrigatório para web_search.");

  const recency = ["day", "week", "month", "year"].includes(search_recency_filter)
    ? search_recency_filter
    : "month";

  const pplxKey = String(env?.PERPLEXITY_API_KEY || "").trim();
  const tavilyKey = String(env?.TAVILY_API_KEY || "").trim();

  // Modo Produção: PERPLEXITY_API_KEY presente e != "mock"
  if (pplxKey && pplxKey.toLowerCase() !== "mock") {
    const endpoint = String(env?.PERPLEXITY_SEARCH_URL || "https://api.perplexity.ai/search");
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${pplxKey}`
      },
      body: JSON.stringify({
        query: q,
        search_recency_filter: recency,
        max_results: Math.max(1, Math.min(10, Number(limit) || 5))
      }),
      signal: ctl.signal
    }).finally(() => clearTimeout(timer));

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      const err = new Error(`Perplexity Search API retornou HTTP ${res.status}: ${errBody.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }

    const data = await res.json();
    const rawList = data?.results || data?.web_results || data?.citations || [];
    return normalizarResultadosBusca("perplexity", rawList);
  }

  // Modo Fallback / Dev: emite warning explícito e roteia para Tavily ou DuckDuckGo
  const warnMsg = "WARNING: PERPLEXITY_API_KEY not found, using fallback search provider";
  console.warn(warnMsg);
  if (typeof onWarn === "function") onWarn(warnMsg);

  if (tavilyKey && tavilyKey.toLowerCase() !== "mock") {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await fetchFn("https://api.tavily.com/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        api_key: tavilyKey,
        query: q,
        max_results: Math.max(1, Math.min(10, Number(limit) || 5)),
        search_depth: "basic"
      }),
      signal: ctl.signal
    }).finally(() => clearTimeout(timer));

    if (!res.ok) {
      const err = new Error(`Tavily retornou HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    return normalizarResultadosBusca("tavily", data?.results || []);
  }

  // Scraper leve DuckDuckGo HTML / JSON fallback
  const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  const res = await fetchFn(ddgUrl, {
    method: "GET",
    headers: { "user-agent": "Mozilla/5.0 (compatible; CentralAgentesBot/4.2)" },
    signal: ctl.signal
  }).finally(() => clearTimeout(timer));

  if (!res.ok) {
    const err = new Error(`DuckDuckGo retornou HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const contentType = String(res.headers?.get?.("content-type") || "");
  if (contentType.includes("application/json")) {
    const data = await res.json();
    return normalizarResultadosBusca("duckduckgo", data?.results || []);
  }

  const html = await res.text();
  const parsed = [];
  const blockRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>)?/gi;
  let m;
  while ((m = blockRe.exec(html)) && parsed.length < (Number(limit) || 5)) {
    let url = m[1] || "";
    const uddg = url.match(/[?&]uddg=([^&]+)/);
    if (uddg) url = decodeURIComponent(uddg[1]);
    if (url.startsWith("//")) url = "https:" + url;
    parsed.push({
      title: stripHtmlTags(m[2]),
      url,
      snippet: stripHtmlTags(m[3] || m[2]),
      published_date: null
    });
  }
  return normalizarResultadosBusca("duckduckgo", parsed);
}

/* ============================================================================
 * Phase 2: Guardrails (Circuit Breaker, Cost Ceiling, HITL, Context Hygiene)
 * ========================================================================== */

export function salvarMemoriaEpisodica({ dataDir = path.join(process.cwd(), "dados"), entry }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const episodicPath = path.join(dataDir, "episodic-memory.json");
  let list = [];
  try {
    if (fs.existsSync(episodicPath)) {
      const parsed = JSON.parse(fs.readFileSync(episodicPath, "utf8"));
      if (Array.isArray(parsed)) list = parsed;
    }
  } catch {}
  const record = {
    id: `ep_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`,
    timestamp: new Date().toISOString(),
    ...entry
  };
  list.push(record);
  fs.writeFileSync(episodicPath, JSON.stringify(list.slice(-200), null, 2), "utf8");
  return record;
}

export function criarCircuitBreaker({ maxFailures = 3, dataDir = path.join(process.cwd(), "dados"), episodicStore = null } = {}) {
  const failuresByTask = new Map();
  const trippedByTask = new Map();

  async function executarComProtecao(taskKey, fn) {
    const key = String(taskKey || "default");
    if (trippedByTask.has(key)) {
      return trippedByTask.get(key);
    }

    let attempts = failuresByTask.get(key) || 0;
    while (attempts < maxFailures) {
      attempts++;
      failuresByTask.set(key, attempts);
      try {
        const result = await fn(attempts);
        failuresByTask.set(key, 0);
        return { ok: true, attempts, circuitBreakerTripped: false, result };
      } catch (err) {
        const msg = err?.message || String(err);
        if (attempts >= maxFailures) {
          const entry = {
            type: "circuit_breaker_tripped",
            taskKey: key,
            attempts,
            error: msg,
            fallbackRoute: "abort_or_alternative_route"
          };
          const episodicMemoryEntry = Array.isArray(episodicStore)
            ? (episodicStore.push({ timestamp: new Date().toISOString(), ...entry }), episodicStore[episodicStore.length - 1])
            : salvarMemoriaEpisodica({ dataDir, entry });

          const trippedResult = {
            ok: false,
            aborted: true,
            circuitBreakerTripped: true,
            attempts,
            error: msg,
            fallbackRoute: "alternative_route_or_controlled_abort",
            episodicMemoryEntry
          };
          trippedByTask.set(key, trippedResult);
          return trippedResult;
        }
      }
    }
    return trippedByTask.get(key);
  }

  return {
    executarComProtecao,
    getFailures: (k) => failuresByTask.get(String(k || "default")) || 0,
    isTripped: (k) => trippedByTask.has(String(k || "default"))
  };
}

export function criarMonitorDeCusto({ limitUsd = Number(process.env.AGENT_COST_CEILING_USD || 1.50) } = {}) {
  let promptTokens = 0;
  let completionTokens = 0;
  let totalCostUsd = 0;
  const ledger = [];

  function registrarUso({
    funcao = "orchestrator",
    model = "claude-fable-5.2",
    promptTokens: pt = 0,
    completionTokens: ct = 0,
    costPer1kInput = 0.008,
    costPer1kOutput = 0.024,
    explicitCostUsd = null
  }) {
    const cost = explicitCostUsd != null
      ? Number(explicitCostUsd)
      : ((Number(pt) / 1000) * Number(costPer1kInput)) + ((Number(ct) / 1000) * Number(costPer1kOutput));
    promptTokens += Number(pt) || 0;
    completionTokens += Number(ct) || 0;
    totalCostUsd = Number((totalCostUsd + cost).toFixed(6));
    ledger.push({ funcao, model, promptTokens: Number(pt) || 0, completionTokens: Number(ct) || 0, costUsd: cost });
    return resumo();
  }

  function resumo() {
    return {
      limitUsd,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      totalCostUsd,
      exceeded: totalCostUsd > limitUsd,
      ledger: [...ledger]
    };
  }

  return { registrarUso, resumo, isExceeded: () => totalCostUsd > limitUsd };
}

const HITL_RULES = [
  {
    category: "financial_payment",
    re: /\b(pay|payment|transfer|pix|boleto|credit[\s_-]?card|checkout|pagamento|pagar|transferir|transfer[eê]ncia|cart[aã]o\s+de\s+cr[eé]dito|dados\s+banc[aá]rios)\b/i
  },
  {
    category: "external_communication",
    re: /\b(send[\s_-]?email|enviar\s+e-?mail|mandar\s+e-?mail|responder\s+e-?mail|whatsapp[\s_-]?send|enviar\s+whatsapp|slack[\s_-]?post|social[\s_-]?post|publicar\s+post|enviar\s+mensagem\s+real)\b/i
  },
  {
    category: "destructive_command",
    re: /(rm\s+-rf|\bDROP\s+(?:TABLE|DATABASE|SCHEMA)\b|\bDELETE\s+FROM\b|\bTRUNCATE\s+TABLE\b|Remove-Item[^\n]*-Recurse)/i
  }
];

export function verificarInterrupcaoHITL({ actionName = "", instruction = "", args = {}, approved = false } = {}) {
  const combined = [
    String(actionName || ""),
    String(instruction || ""),
    typeof args === "string" ? args : JSON.stringify(args || {})
  ].join(" ");

  const matched = HITL_RULES.find((r) => r.re.test(combined));
  if (!matched) {
    return { requiresApproval: false, category: null, interrupted: false };
  }
  if (approved === true) {
    return { requiresApproval: true, category: matched.category, interrupted: false, approved: true };
  }
  return {
    requiresApproval: true,
    category: matched.category,
    interrupted: true,
    status: "PAUSED_FOR_HUMAN_APPROVAL",
    reason: `Ação sensível (${matched.category}) requer confirmação humana antes da execução.`
  };
}

export function criarGerenciadorHITL() {
  const pending = new Map();

  function solicitarAprovacao(payload) {
    const check = verificarInterrupcaoHITL(payload);
    if (!check.interrupted) return check;
    const approvalId = `hitl_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const record = {
      approvalId,
      ...check,
      actionName: payload.actionName || "",
      instruction: payload.instruction || "",
      args: payload.args || {},
      createdAt: new Date().toISOString(),
      decision: "pending"
    };
    pending.set(approvalId, record);
    return record;
  }

  function resolverAprovacao(approvalId, approved = true) {
    const rec = pending.get(approvalId);
    if (!rec) return null;
    rec.decision = approved ? "approved" : "rejected";
    rec.resolvedAt = new Date().toISOString();
    rec.interrupted = false;
    return rec;
  }

  return {
    solicitarAprovacao,
    resolverAprovacao,
    listarPendentes: () => [...pending.values()].filter((x) => x.decision === "pending"),
    obter: (id) => pending.get(id) || null
  };
}

export function higienizarContextoSubagente({ role = "subagent", task = "", status = "ok", rawOutput = "", maxChars = 1500 } = {}) {
  let cleanText = typeof rawOutput === "string" ? rawOutput : JSON.stringify(rawOutput ?? "");
  cleanText = cleanText
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleanText.length > maxChars) {
    cleanText = cleanText.slice(0, maxChars) + "… [truncated]";
  }

  return {
    role,
    task: String(task || "").slice(0, 200),
    status,
    summary: cleanText
  };
}

/* ============================================================================
 * Phase 4: Observabilidade & Exportação de Traces (Langfuse / LangSmith / OTEL)
 * ========================================================================== */

export function criarExportadorTelemetria({ dataDir = path.join(process.cwd(), "dados"), env = process.env, fetchFn = fetch } = {}) {
  const spans = [];

  function registrarSpan({
    traceId = `tr_${Date.now()}`,
    node = "unknown",
    role = "orchestrator",
    model = "",
    latencyMs = 0,
    promptTokens = 0,
    completionTokens = 0,
    costUsd = 0,
    ok = true,
    error = null
  }) {
    const span = {
      traceId,
      timestamp: new Date().toISOString(),
      node,
      role,
      model,
      latency_ms: Math.max(0, Math.round(Number(latencyMs) || 0)),
      prompt_tokens: Number(promptTokens) || 0,
      completion_tokens: Number(completionTokens) || 0,
      total_tokens: (Number(promptTokens) || 0) + (Number(completionTokens) || 0),
      cost_usd: Number(costUsd) || 0,
      ok: !!ok,
      error: error ? String(error) : null
    };
    spans.push(span);

    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.appendFileSync(path.join(dataDir, "telemetry-traces.jsonl"), JSON.stringify(span) + "\n", "utf8");
    } catch {}

    return span;
  }

  async function exportarRemoto(traceSummary) {
    const targets = [];
    if (env.LANGFUSE_PUBLIC_KEY && env.LANGFUSE_SECRET_KEY) {
      const host = String(env.LANGFUSE_HOST || "https://cloud.langfuse.com").replace(/\/+$/, "");
      const auth = Buffer.from(`${env.LANGFUSE_PUBLIC_KEY}:${env.LANGFUSE_SECRET_KEY}`).toString("base64");
      targets.push(
        fetchFn(`${host}/api/public/ingestion`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Basic ${auth}` },
          body: JSON.stringify({ batch: [{ id: traceSummary.traceId, type: "trace-create", body: traceSummary }] })
        }).then(() => ({ target: "langfuse", ok: true })).catch((e) => ({ target: "langfuse", ok: false, error: e.message }))
      );
    }
    if (env.LANGSMITH_API_KEY) {
      targets.push(
        fetchFn("https://api.smith.langchain.com/runs", {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": env.LANGSMITH_API_KEY },
          body: JSON.stringify({
            name: "central-de-agentes-orchestrator",
            run_type: "chain",
            project_name: env.LANGSMITH_PROJECT || "central-de-agentes",
            extra: traceSummary
          })
        }).then(() => ({ target: "langsmith", ok: true })).catch((e) => ({ target: "langsmith", ok: false, error: e.message }))
      );
    }
    if (env.OTEL_EXPORTER_OTLP_ENDPOINT) {
      const otelUrl = String(env.OTEL_EXPORTER_OTLP_ENDPOINT).replace(/\/+$/, "");
      targets.push(
        fetchFn(`${otelUrl}/v1/traces`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ resourceSpans: [{ scopeSpans: [{ spans: traceSummary.spans || [] }] }] })
        }).then(() => ({ target: "opentelemetry", ok: true })).catch((e) => ({ target: "opentelemetry", ok: false, error: e.message }))
      );
    }
    if (!targets.length) return [{ target: "local-jsonl", ok: true }];
    return Promise.all(targets);
  }

  function resumo() {
    const toolCalls = spans.length;
    const toolErrors = spans.filter((s) => !s.ok).length;
    return {
      toolCalls,
      toolErrors,
      toolErrorRate: toolCalls ? Number((toolErrors / toolCalls).toFixed(4)) : 0,
      totalTokens: spans.reduce((n, s) => n + s.total_tokens, 0),
      totalCostUsd: Number(spans.reduce((n, s) => n + s.cost_usd, 0).toFixed(6)),
      avgLatencyMs: toolCalls ? Math.round(spans.reduce((n, s) => n + s.latency_ms, 0) / toolCalls) : 0,
      spans: [...spans]
    };
  }

  return { registrarSpan, exportarRemoto, resumo };
}

/* ============================================================================
 * Orquestrador Paralelo Multi-Especialista com Guardrails Integrados
 * ========================================================================== */

export function criarOrquestradorParalelo({
  dataDir = path.join(process.cwd(), "dados"),
  baseDir = process.cwd(),
  env = process.env,
  fetchFn = fetch,
  costCeilingUsd = Number(env?.AGENT_COST_CEILING_USD || 1.50),
  maxFailures = 3,
  hitlManager = criarGerenciadorHITL(),
  episodicStore = null
} = {}) {
  async function executarPlanoParalelo({ subtasks = [], consolidateFileName = "", onWarn = null } = {}) {
    const traceId = `tr_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
    const startedAt = Date.now();
    const circuitBreaker = criarCircuitBreaker({ maxFailures, dataDir, episodicStore });
    const costMonitor = criarMonitorDeCusto({ limitUsd: costCeilingUsd });
    const telemetria = criarExportadorTelemetria({ dataDir, env, fetchFn });

    const partialReport = [];
    let haltedByCost = null;
    let pausedByHitl = null;

    // Verificação prévia de HITL e execução paralela de subtarefas seguras
    const resultados = await Promise.all(
      (Array.isArray(subtasks) ? subtasks : []).map(async (sub, idx) => {
        const subId = sub.id || `sub_${idx + 1}`;
        const t0 = Date.now();

        if (costMonitor.isExceeded()) {
          haltedByCost = costMonitor.resumo();
          return { id: subId, ok: false, skipped: true, reason: "COST_CEILING_EXCEEDED" };
        }

        const hitlCheck = hitlManager.solicitarAprovacao({
          actionName: sub.actionName || sub.type || "",
          instruction: sub.instruction || sub.query || sub.task || "",
          args: sub.args || {},
          approved: sub.approved === true
        });
        if (hitlCheck.interrupted) {
          pausedByHitl = hitlCheck;
          telemetria.registrarSpan({
            traceId,
            node: subId,
            role: "hitl_guard",
            model: "guardrail",
            latencyMs: Date.now() - t0,
            ok: true
          });
          return {
            id: subId,
            ok: false,
            interrupted: true,
            toolExecuted: false,
            status: "PAUSED_FOR_HUMAN_APPROVAL",
            hitl: hitlCheck
          };
        }

        const funcao = sub.role || classificarEspecialistaSubtarefa(sub.instruction || sub.query || sub.type || "");
        const rota = rotearModeloPorFuncao(funcao, { env });

        const cbRes = await circuitBreaker.executarComProtecao(subId, async () => {
          if (typeof sub.handler === "function") {
            const out = await sub.handler({ rota, costMonitor });
            if (sub.simulatedCostUsd != null || out?.costUsd != null) {
              costMonitor.registrarUso({
                funcao,
                model: rota.model,
                promptTokens: out?.promptTokens || 200,
                completionTokens: out?.completionTokens || 300,
                explicitCostUsd: sub.simulatedCostUsd ?? out?.costUsd
              });
            }
            return out;
          }

          if (sub.type === "search" || funcao === "search") {
            const searchOut = await executarWebSearchAdapter({
              query: sub.query || sub.instruction || "",
              search_recency_filter: sub.recency || "month",
              limit: sub.limit || 5,
              env: sub.env || env,
              fetchFn: sub.fetchFn || fetchFn,
              onWarn
            });
            costMonitor.registrarUso({
              funcao: "search",
              model: searchOut.provider_used,
              promptTokens: 80,
              completionTokens: 120,
              explicitCostUsd: sub.simulatedCostUsd ?? 0.001
            });
            return searchOut;
          }

          return await invocarModeloRoteado({
            funcao,
            messages: [{ role: "user", content: String(sub.instruction || "") }],
            env,
            fetchFn,
            invokerFn: sub.invokerFn,
            monitorCusto: costMonitor
          });
        });

        const cleanSummary = higienizarContextoSubagente({
          role: rota.role,
          task: sub.instruction || sub.query || subId,
          status: cbRes.ok ? "ok" : "error",
          rawOutput: cbRes.ok ? cbRes.result : cbRes.error
        });

        const snapCusto = costMonitor.resumo();
        if (snapCusto.exceeded) haltedByCost = snapCusto;

        telemetria.registrarSpan({
          traceId,
          node: subId,
          role: rota.role,
          model: rota.model,
          latencyMs: Date.now() - t0,
          promptTokens: snapCusto.promptTokens,
          completionTokens: snapCusto.completionTokens,
          costUsd: snapCusto.totalCostUsd,
          ok: cbRes.ok,
          error: cbRes.ok ? null : cbRes.error
        });

        const item = {
          id: subId,
          role: rota.role,
          model: rota.model,
          ok: cbRes.ok,
          attempts: cbRes.attempts,
          circuitBreakerTripped: !!cbRes.circuitBreakerTripped,
          episodicMemoryEntry: cbRes.episodicMemoryEntry || null,
          summary: cleanSummary,
          data: cbRes.ok ? cbRes.result : null,
          error: cbRes.ok ? null : cbRes.error
        };
        if (cbRes.ok) partialReport.push(cleanSummary);
        return item;
      })
    );

    if (pausedByHitl) {
      return {
        ok: false,
        status: "PAUSED_FOR_HUMAN_APPROVAL",
        hitlInterrupted: true,
        toolExecuted: false,
        hitl: pausedByHitl,
        results: resultados,
        cost: costMonitor.resumo(),
        telemetry: telemetria.resumo(),
        elapsedMs: Date.now() - startedAt
      };
    }

    if (haltedByCost || costMonitor.isExceeded()) {
      return {
        ok: false,
        status: "COST_CEILING_EXCEEDED",
        interrupted: true,
        cost: costMonitor.resumo(),
        partialReport,
        results: resultados,
        telemetry: telemetria.resumo(),
        elapsedMs: Date.now() - startedAt
      };
    }

    let consolidatedSandbox = null;
    if (consolidateFileName) {
      const safeName = path.basename(consolidateFileName).replace(/[^a-zA-Z0-9._-]/g, "_");
      const payloadJson = JSON.stringify(resultados.map((r) => ({ id: r.id, ok: r.ok, summary: r.summary, data: r.data })), null, 2);
      const pyCode = [
        "import json, pathlib",
        `data = ${JSON.stringify(payloadJson)}`,
        `pathlib.Path(${JSON.stringify(safeName)}).write_text(data, encoding="utf-8")`,
        `print("CONSOLIDATED_OK:" + ${JSON.stringify(safeName)} + ":" + str(len(data)))`
      ].join("\n");
      consolidatedSandbox = await executarNoSandbox({
        codigo: pyCode,
        linguagem: "python",
        baseDir
      });
    }

    const traceSummary = { traceId, ...telemetria.resumo() };
    await telemetria.exportarRemoto(traceSummary);

    return {
      ok: resultados.every((r) => r.ok),
      status: resultados.some((r) => r.circuitBreakerTripped)
        ? "CIRCUIT_BREAKER_ABORTED"
        : (resultados.every((r) => r.ok) ? "COMPLETED" : "PARTIAL_ERROR"),
      results: resultados,
      consolidatedSandbox,
      cost: costMonitor.resumo(),
      telemetry: traceSummary,
      elapsedMs: Date.now() - startedAt
    };
  }

  return {
    executarPlanoParalelo,
    hitlManager
  };
}

