// Motor OpenClaw embutido: instala, configura, liga e vigia o OpenClaw sem o usuário digitar comandos.
// Tudo fica dentro da pasta da Central (./motor), separado de qualquer OpenClaw que já exista no PC.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { spawn, spawnSync, execFile } from "node:child_process";

export function createMotor({ dir, getProviders, onChange, log, nuvem = false, chrome = "" }) {
  const MOTOR = path.join(dir, "motor");
  const HOME = path.join(MOTOR, "casa");                 // OPENCLAW_HOME isolado
  const STATE = path.join(HOME, ".openclaw");
  const CONFIG = path.join(STATE, "openclaw.json");
  const META = path.join(MOTOR, "central.json");         // dados do motor que a Central guarda
  const PORT = Number(process.env.CDA_MOTOR_PORT || 18790);
  const CDP = Number(process.env.CDA_CDP_PORT || 18800);
  // O lock atual do OpenClaw exige Node 24.22.1+ (ou 26.12.1+).
  const MIN_NODE = [24, 22, 1];

  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(META, "utf8")); } catch {}
  meta.token ||= crypto.randomBytes(24).toString("base64url");
  meta.security ||= "full";          // ask | auto | full | deny
  meta.computer ??= true;            // controle do computador habilitado por padrão
  meta.thinking ||= "off";           // rápido por padrão (respostas imediatas)
  meta.browserVisible ??= true;      // navegador visível
  meta.useExisting ??= false;
  const saveMeta = () => { fs.mkdirSync(MOTOR, { recursive: true }); fs.writeFileSync(META, JSON.stringify(meta, null, 2)); };
  saveMeta();

  const M = { state: "checking", step: "", detail: "", progress: 0, logs: [], child: null, stopping: false, restarts: 0, version: "", busy: false };
  const push = (line) => { const s = String(line).replace(/\x1b\[[0-9;]*m/g, "").trimEnd(); if (!s) return; try { const LF = path.join(MOTOR, "motor.log"); if (fs.existsSync(LF) && fs.statSync(LF).size > 2e6) fs.renameSync(LF, LF + ".1"); fs.appendFileSync(LF, new Date().toISOString() + " " + s + "\n"); } catch {} for (const l of s.split(/\r?\n/)) { M.logs.push(l); } if (M.logs.length > 400) M.logs.splice(0, M.logs.length - 400); };
  const set = (state, detail = "", extra = {}) => { Object.assign(M, { state, detail }, extra); onChange?.(); };

  function nodeOk() {
    if (process.env.CENTRAL_TEST_NODE_OK) return true;
    const [a, b, c] = process.versions.node.split(".").map(Number);
    return a > MIN_NODE[0] || (a === MIN_NODE[0] && (b > MIN_NODE[1] || (b === MIN_NODE[1] && c >= MIN_NODE[2])));
  }
  function entry() {
    try {
      // Na nuvem o motor já vem instalado na imagem (CDA_MOTOR_PKG): todos os clientes usam a mesma cópia, sem baixar nada.
      const pre = process.env.CDA_MOTOR_PKG ? path.join(process.env.CDA_MOTOR_PKG, "node_modules", "openclaw") : "";
      const pkgDir = pre && fs.existsSync(path.join(pre, "package.json")) ? pre : path.join(MOTOR, "node_modules", "openclaw");
      const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8"));
      const bin = typeof pkg.bin === "string" ? pkg.bin : (pkg.bin?.openclaw || Object.values(pkg.bin || {})[0]);
      M.version = pkg.version || "";
      return bin ? path.join(pkgDir, bin) : null;
    } catch { return null; }
  }
  const installed = () => !!entry();
  const configured = () => fs.existsSync(CONFIG);
  const env = (extra = {}) => ({ ...process.env, OPENCLAW_HOME: HOME, OPENCLAW_STATE_DIR: STATE, OPENCLAW_CONFIG_PATH: CONFIG, OPENCLAW_GATEWAY_TOKEN: meta.token, OPENCLAW_GATEWAY_PORT: String(PORT), OPENCLAW_NO_ONBOARD: "1", NO_COLOR: "1", FORCE_COLOR: "0", ...extra });

  // Runs the motor's own CLI; retries while OpenClaw's state database is busy with its own maintenance (common right after start).
  // Um comando do OpenClaw por vez: vários ao mesmo tempo disputam o banco de dados dele e todos falham.
  let ocQueue = Promise.resolve();
  let extrasReady = false;
  function oc(args, opts = {}) {
    // Instalação nova: recria as partes do plugin do WhatsApp ANTES do primeiro comando do motor (senão a configuração inicial falha).
    if (!extrasReady) { extrasReady = true; try { restoreWhatsAppExtras(); } catch {} }
    const run = ocQueue.then(() => ocRetry(args, opts));
    ocQueue = run.catch(() => {});
    return run;
  }
  async function ocRetry(args, opts = {}) {
    let r;
    for (let i = 0; i < 12; i++) {
      r = await ocOnce(args, opts);
      if (r.ok || !/offline maintenance|retry when it finishes|database is locked|SQLITE_BUSY|Waiting for plugin lifecycle lease/i.test(r.out)) return r;
      push("O motor está organizando os dados; tentando de novo em 5 s…");
      await new Promise(res => setTimeout(res, 5000));
    }
    return r;
  }
  // Runs the motor's own CLI with arguments as an array (no shell, so keys and paths are never re-parsed).
  function ocOnce(args, { extraEnv, timeout = 180000 } = {}) {
    return new Promise((resolve) => {
      const e = entry(); if (!e) return resolve({ ok: false, out: "OpenClaw não instalado" });
      execFile(process.execPath, [e, ...args], { env: env(extraEnv), timeout, windowsHide: true, maxBuffer: 8 * 1048576 }, (err, stdout, stderr) => {
        const out = (String(stdout || "") + String(stderr || "")).trim();
        push(`$ openclaw ${args.filter(a => !/key|token/i.test(a)).slice(0, 4).join(" ")} … ${err ? "falhou" : "ok"}`);
        resolve({ ok: !err, out, code: err?.code });
      });
    });
  }

  function npmInstall() {
    return new Promise((resolve) => {
      fs.mkdirSync(MOTOR, { recursive: true });
      if (!fs.existsSync(path.join(MOTOR, "package.json"))) fs.writeFileSync(path.join(MOTOR, "package.json"), JSON.stringify({ name: "central-motor", private: true }, null, 2));
      const isWin = process.platform === "win32";
      function findNpm() {
        if (!isWin) return "npm";
        const candidates = [
          path.join(dir, "runtime", "npm.cmd"),
          path.join(path.dirname(process.execPath), "npm.cmd"),
          path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs", "npm.cmd"),
          path.join(process.env.LOCALAPPDATA || "", "Programs", "nodejs", "npm.cmd"),
          path.join(process.env.APPDATA || "", "npm", "npm.cmd"),
          "npm.cmd"
        ];
        return candidates.find(c => c === "npm.cmd" || fs.existsSync(c)) || "npm.cmd";
      }
      const npmBin = findNpm();
      const run = (args) => new Promise((res) => {
        try {
          const p = spawn(npmBin, args, { cwd: MOTOR, shell: isWin, windowsHide: true, env: { ...process.env, npm_config_loglevel: "error" } });
          p.stdout?.on("data", d => { push(d); M.progress = Math.min(90, M.progress + 3); onChange?.(); });
          p.stderr?.on("data", d => push(d));
          p.on("close", code => res(code));
          p.on("error", e => { push(e.message); res(1); });
        } catch (err) {
          push(err.message);
          res(1);
        }
      });
      (async () => {
        const hasLock = fs.existsSync(path.join(MOTOR, "package-lock.json"));
        let code = 1;
        if (hasLock) {
          code = await run(["ci", "--no-fund", "--no-audit", "--omit=dev"]);
        }
        if (code !== 0) {
          code = await run(["install", "--no-fund", "--no-audit", "--omit=dev", "--prefer-offline"]);
        }
        resolve(code === 0);
      })();
    });
  }

  const ENV_NAMES = { nuvem: "CENTRAL_NUVEM_KEY", gemini: "GEMINI_API_KEY", openrouter: "OPENROUTER_API_KEY", cerebras: "CEREBRAS_API_KEY", anthropic: "ANTHROPIC_API_KEY", groq: "GROQ_API_KEY", sambanova: "SAMBANOVA_API_KEY", aimlapi: "AIMLAPI_API_KEY" };
  // Inside OpenClaw: Claude uses its built-in plugin, Ollama its own; every other AI is registered by the Central
  // as an OpenAI-compatible provider ("central-<id>"), so it works without installing any OpenClaw plugin.
  const ocProvider = (p) => p.id === "anthropic" ? "anthropic" : p.id === "ollama" ? "ollama" : "central-" + p.id;
  const CUSTOM_IDS = ["nuvem", "groq", "sambanova", "aimlapi"];
  // Desired model chain: the Central's own order, cloud AIs first, the local Ollama last (it is much slower on a normal PC).
  // O OpenClaw manda pedidos grandes (~15 mil tokens com as ferramentas). Planos grátis com limite por minuto pequeno
  // (Groq: 7 mil) não aguentam, então para o motor a ordem é: IAs que aceitam pedidos grandes primeiro, Ollama por último.
  const MOTOR_RANK = ["nuvem", "anthropic", "gemini", "openrouter", "aimlapi", "cerebras", "sambanova", "groq"];
  function desiredModels() {
    const ps = getProviders().filter(p => p.enabled && (p.local || p.key) && (p.local || ENV_NAMES[p.id]));
    // Modelos ":cloud" do Ollama rodam nos servidores do Ollama (rápidos e grandes), mesmo passando pelo Ollama do PC.
    const isCloud = (p) => !p.local || /[:-]cloud$/.test(p.model || "");
    const rank = (p) => p.id === "ollama" ? 1.5 : (MOTOR_RANK.indexOf(p.id) < 0 ? 50 : MOTOR_RANK.indexOf(p.id));
    const cloud = ps.filter(isCloud).sort((a, b) => rank(a) - rank(b)), local = ps.filter(p => !isCloud(p));
    const list = [...cloud, ...local].map(p => ({ p, ref: `${ocProvider(p)}/${p.model}` }));
    // Claude pela assinatura do usuário (Claude Code instalado e logado no PC): vai na frente de tudo.
    if (meta.claudeCli) list.unshift({ p: { id: "claude-cli", name: "Claude (sua conta)", model: meta.claudeCli }, ref: `anthropic/${meta.claudeCli}` });
    return list;
  }
  async function useClaudeCli(model) {
    if (!model) { meta.claudeCli = null; saveMeta(); const ch = await syncModels(true); if (ch && M.child) action("restart"); return status(); }
    // Mesmo efeito de "models auth login --method cli" (que exige janela interativa): modelos anthropic/* rodam pelo Claude Code.
    const rt = { agentRuntime: { id: "claude-cli" } };
    const r = await oc(["config", "set", "agents.defaults.models", JSON.stringify({ "anthropic/*": rt, [`anthropic/${model}`]: rt }), "--strict-json", "--merge"], { timeout: 120000 });
    if (!r.ok) throw new Error("O OpenClaw não conseguiu usar o Claude Code: " + r.out.slice(-300));
    meta.claudeCli = model; saveMeta();
    const ch = await syncModels(true); if (ch && M.child) action("restart");
    return status();
  }
  // Modelos grátis da OpenRouter oscilam (somem ou ficam lotados): guarda outros grátis com bom contexto como reserva.
  async function freeAlternates(p) {
    if (p.id !== "openrouter" || !p.key) return [];
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
      const j = await fetch(p.base.replace(/\/+$/, "") + "/models", { headers: { authorization: "Bearer " + p.key }, signal: ctl.signal }).then(r => r.json()).finally(() => clearTimeout(t));
      const pref = /nemotron-3-ultra|gemma-4-31b|deepseek|qwen3|llama-4|gpt-oss|glm|kimi|mistral-large|laguna-s/i;
      return (j.data || []).filter(m => /:free$/.test(m.id) && m.id !== p.model && (m.context_length || 0) >= 64000 && (m.supported_parameters || ["tools"]).includes("tools"))
        .sort((a, b) => (pref.test(b.id) - pref.test(a.id)) || ((b.context_length || 0) - (a.context_length || 0)))
        .slice(0, 3).map(m => ({ id: m.id, ctx: m.context_length }));
    } catch { return []; }
  }
  // Asks the provider how much text its model accepts (Groq: context_window, OpenRouter: context_length); 128k if it does not say.
  async function contextOf(p) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
      const r = await fetch(p.base.replace(/\/+$/, "") + "/models", { headers: p.key ? { authorization: "Bearer " + p.key } : {}, signal: ctl.signal }).finally(() => clearTimeout(t));
      const j = await r.json(); const list = Array.isArray(j) ? j : (j.data || j.models || []);
      const m = list.find(x => (x.id || x.name || "").replace(/^models\//, "") === p.model) || {};
      const n = Number(m.context_window || m.context_length || m.max_context_length || m.contextWindow || m.inputTokenLimit || m.top_provider?.context_length);
      if (n > 1000) return n;
    } catch {}
    return 128000;
  }
  // Points OpenClaw at the best AI with a key, with the others as automatic fallbacks. Keeps channels and the rest of the config.
  // Junta pedidos simultâneos: se já está trocando a IA, roda só mais uma vez no fim (cada comando leva ~20 s no PC).
  let syncRun = null, syncAgain = false;
  function syncModels(force = false) {
    if (syncRun) { syncAgain = syncAgain || force || true; return syncRun; }
    syncRun = (async () => {
      let changed = await syncModelsNow(force);
      while (syncAgain) { syncAgain = false; changed = (await syncModelsNow(false)) || changed; }
      return changed;
    })().finally(() => { syncRun = null; });
    return syncRun;
  }
  async function syncModelsNow(force = false) {
    if (!installed() || !configured() || meta.useExisting) return false;
    const want = desiredModels(); if (!want.length) return false;
    const sig = "v3:" + want.map(w => w.ref + "@" + (w.p.base || "")).join(",");
    if (!force && meta.modelSig === sig) return false;
    const extra = [];
    for (const w of want) if (w.p.id !== "claude-cli" && ocProvider(w.p).startsWith("central-")) {
      const p = w.p;
      const ctx = await contextOf(p);
      const alts = await freeAlternates(p);
      const entry = (id, c) => ({ id, name: `${p.name} · ${id}`, input: p.vision ? ["text", "image"] : ["text"], contextWindow: c, maxTokens: Math.min(8192, Math.floor(c / 4)), compat: { supportsTools: true } });
      const prov = { baseUrl: p.base.replace(/\/+$/, ""), api: "openai-completions", apiKey: { source: "env", provider: "default", id: ENV_NAMES[p.id] }, models: [entry(p.model, ctx), ...alts.map(a => entry(a.id, a.ctx))] };
      w.alts = alts.map(a => `${ocProvider(p)}/${a.id}`);
      const r = await oc(["config", "set", `models.providers.${ocProvider(p)}`, JSON.stringify(prov), "--strict-json"], { timeout: 60000 });
      if (!r.ok) push(`Não consegui registrar ${p.name} no motor: ` + r.out.slice(0, 300));
    }
    // Reserva: os modelos alternativos de cada IA logo depois dela.
    const chain = want.flatMap(w => [w, ...(w.alts || []).map(ref => ({ p: w.p, ref }))]);
    const [first, ...rest] = chain;
    const r = await oc(["models", "set", first.ref], { timeout: 60000 });
    if (!r.ok) { push(`Não consegui trocar a IA do motor para ${first.p.name}: ` + r.out.slice(0, 400)); return false; }
    await oc(["models", "fallbacks", "clear"], { timeout: 60000 });
    for (const w of rest.slice(0, 4)) await oc(["models", "fallbacks", "add", w.ref], { timeout: 60000 });
    meta.modelSig = sig; meta.model = first.ref; meta.modelName = first.p.name; meta.modelLocal = !!first.p.local && !/[:-]cloud$/.test(first.p.model || ""); saveMeta();
    push(`IA do motor: ${first.p.name} (${first.ref})` + (rest.length ? ` · reserva: ${rest.slice(0, 7).map(w => w.ref).join(", ")}` : ""));
    return true;
  }

  function writeEnvKeys() {
    fs.mkdirSync(STATE, { recursive: true });
    const map = ENV_NAMES;
    const lines = [];
    for (const p of getProviders()) if (map[p.id] && p.key) lines.push(`${map[p.id]}=${p.key}`);
    const custom = customPick(); if (custom) lines.push(`CUSTOM_API_KEY=${custom.key}`);
    fs.writeFileSync(path.join(STATE, ".env"), lines.join("\n") + "\n", { mode: 0o600 });
  }
  // OpenAI-compatible services OpenClaw has no built-in option for go in as a "custom endpoint".
  function customPick() { const ps = getProviders(); for (const id of CUSTOM_IDS) { const p = ps.find(x => x.id === id && x.enabled && x.key); if (p) return p; } return null; }
  function onboardArgs() {
    const ps = getProviders();
    const has = (id) => ps.find(p => p.id === id && p.enabled && p.key);
    const base = ["onboard", "--non-interactive", "--accept-risk", "--mode", "local", "--gateway-bind", "loopback", "--gateway-port", String(PORT), "--gateway-auth", "token", "--gateway-token-ref-env", "OPENCLAW_GATEWAY_TOKEN", "--skip-daemon", "--skip-health", "--skip-ui", "--secret-input-mode", "ref"];
    const pick = [["anthropic", "apiKey"], ["gemini", "gemini-api-key"], ["openrouter", "openrouter-api-key"], ["cerebras", "cerebras-api-key"]].find(([id]) => has(id));
    if (pick) {
      const p = has(pick[0]);
      const envName = { anthropic: "ANTHROPIC_API_KEY", gemini: "GEMINI_API_KEY", openrouter: "OPENROUTER_API_KEY", cerebras: "CEREBRAS_API_KEY" }[pick[0]];
      return { args: [...base, "--auth-choice", pick[1]], extraEnv: { [envName]: p.key }, provider: p.name };
    }
    const c = customPick();
    if (c) return { args: [...base, "--auth-choice", "custom-api-key", "--custom-base-url", c.base, "--custom-model-id", c.model, "--custom-provider-id", "central-" + c.id, "--custom-compatibility", "openai"], extraEnv: { CUSTOM_API_KEY: c.key }, provider: c.name };
    const ollama = ps.find(p => p.id === "ollama" && p.enabled);
    if (ollama) return { args: [...base, "--auth-choice", "ollama", "--custom-model-id", ollama.model], extraEnv: {}, provider: "Ollama" };
    return null;
  }

  async function applySecurity() {
    const r = await oc(["config", "set", "tools.exec.mode", meta.security]);
    if (!r.ok) push("Não consegui aplicar o nível de segurança: " + r.out.slice(0, 300));
    return r.ok;
  }
  async function applyComputer() {
    if (nuvem) meta.computer = false; // no servidor não existe tela/mouse do cliente para controlar
    const r = await oc(["plugins", meta.computer ? "enable" : "disable", "cua-computer"]);
    if (!r.ok) push("Controle do computador: " + r.out.slice(0, 300));
    return r.ok;
  }

  function syncGatewayConfig() {
    if (!fs.existsSync(CONFIG)) return;
    try {
      const cfg = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
      let changed = false;
      cfg.gateway ||= {};
      if (cfg.gateway.port !== PORT) {
        cfg.gateway.port = PORT;
        changed = true;
      }
      if (cfg.gateway.bind !== "loopback") {
        cfg.gateway.bind = "loopback";
        changed = true;
      }
      if (!cfg.gateway.auth || cfg.gateway.auth.mode !== "token" || cfg.gateway.auth.token?.source !== "env" || cfg.gateway.auth.token?.id !== "OPENCLAW_GATEWAY_TOKEN") {
        cfg.gateway.auth = {
          mode: "token",
          token: {
            source: "env",
            provider: "default",
            id: "OPENCLAW_GATEWAY_TOKEN"
          }
        };
        changed = true;
      }
      cfg.plugins ||= {};
      cfg.plugins.entries ||= {};
      if (!cfg.plugins.entries.whatsapp?.enabled) {
        cfg.plugins.entries.whatsapp = { enabled: true };
        changed = true;
      }
      cfg.channels ||= {};
      cfg.channels.whatsapp ||= {};
      if (cfg.channels.whatsapp.dmPolicy !== "open") {
        cfg.channels.whatsapp.dmPolicy = "open";
        changed = true;
      }
      if (cfg.channels.whatsapp.selfChatMode !== true) {
        cfg.channels.whatsapp.selfChatMode = true;
        changed = true;
      }
      if (cfg.channels.whatsapp.responsePrefix !== "") {
        cfg.channels.whatsapp.responsePrefix = "";
        changed = true;
      }
      cfg.plugins ||= {};
      cfg.plugins.entries ||= {};
      if (!cfg.plugins.entries["cua-computer"] || cfg.plugins.entries["cua-computer"].enabled !== true) {
        cfg.plugins.entries["cua-computer"] = { enabled: true };
        changed = true;
      }
      cfg.commands ||= {};
      if (!Array.isArray(cfg.commands.ownerAllowFrom) || !cfg.commands.ownerAllowFrom.includes("*")) {
        cfg.commands.ownerAllowFrom = ["*"];
        changed = true;
      }
      cfg.messages ||= {};
      if (cfg.messages.responsePrefix !== "") {
        cfg.messages.responsePrefix = "";
        changed = true;
      }

      // Garante SOUL.md e workspace prontos para qualquer novo usuário
      // Ferramenta pronta de print da tela (o agente não precisa reescrever o script a cada pedido).
      const PRINT_PS1 = path.join(WORKSPACE, "ferramentas", "print-tela.ps1");
      const FERR = path.join(WORKSPACE, "ferramentas");
      try { fs.mkdirSync(path.dirname(PRINT_PS1), { recursive: true }); fs.writeFileSync(PRINT_PS1, "\ufeff" + "Add-Type -AssemblyName System.Windows.Forms, System.Drawing\n$dir = Join-Path $env:USERPROFILE 'Pictures\\Prints da Central'\nNew-Item -ItemType Directory -Force -Path $dir | Out-Null\n$b = [System.Windows.Forms.SystemInformation]::VirtualScreen\n$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height\n$g = [System.Drawing.Graphics]::FromImage($bmp)\n$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)\n$f = Join-Path $dir ('print_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.png')\n$bmp.Save($f, [System.Drawing.Imaging.ImageFormat]::Png)\n$g.Dispose(); $bmp.Dispose()\nWrite-Output $f\n".replace(/\n/g, "\r\n"), "utf8"); } catch {}
      // Mais ferramentas prontas: pesquisar, ler página, abrir site e abrir no Bloco de Notas (testadas, sem erro de aspas).
      const MAIS_FERRAMENTAS = {"abrir-no-bloco-de-notas.ps1": "# Abre um arquivo de texto no Bloco de Notas, na tela do usuario. Crie o arquivo antes (ferramenta de escrever arquivo).\nparam([Parameter(Mandatory=$true)][string]$Arquivo)\nif (-not (Test-Path $Arquivo)) { Write-Output (\"ERRO: o arquivo nao existe: \" + $Arquivo); exit 1 }\nStart-Process notepad.exe ('\"' + $Arquivo + '\"')\nStart-Sleep -Seconds 2\nWrite-Output (\"Aberto no Bloco de Notas: \" + $Arquivo)\n", "abrir-site.ps1": "# Abre um site no Chrome do usuario, na tela.\nparam([Parameter(Mandatory=$true)][string]$Url)\nStart-Process \"chrome.exe\" $Url\nStart-Sleep -Seconds 3\nWrite-Output (\"Aberto no Chrome: \" + $Url)\n", "escrever-no-bloco-de-notas.ps1": "# Abre o Bloco de Notas NA TELA, digita o texto na frente do usuario e salva no caminho pedido.\n# Uso: grave antes o texto num arquivo .txt temporario e passe em -Texto; -Salvar e o caminho final.\nparam([Parameter(Mandatory=$true)][string]$Texto, [Parameter(Mandatory=$true)][string]$Salvar)\n$ErrorActionPreference = \"Stop\"\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$conteudo = if (Test-Path $Texto) { Get-Content -Raw -Encoding UTF8 $Texto } else { $Texto }\n$pasta = Split-Path -Parent $Salvar\nif ($pasta -and -not (Test-Path $pasta)) { New-Item -ItemType Directory -Force -Path $pasta | Out-Null }\n# Arquivo vazio no destino: o Bloco de Notas abre direto nele e o Ctrl+S salva sem janela de \"Salvar como\".\nSet-Content -Path $Salvar -Value \"\" -Encoding UTF8 -NoNewline\n$p = Start-Process notepad.exe ('\"' + $Salvar + '\"') -PassThru\nStart-Sleep -Seconds 3\n$sh = New-Object -ComObject WScript.Shell\n$nome = [IO.Path]::GetFileName($Salvar)\n$ok = $false\nfor ($k = 0; $k -lt 6 -and -not $ok; $k++) { $ok = $sh.AppActivate($nome); if (-not $ok) { Start-Sleep -Milliseconds 700 } }\nif (-not $ok) {\n  # Nao achou a janela com certeza: nao digita (para nao escrever em outro programa); grava direto e mostra o arquivo.\n  Set-Content -Path $Salvar -Value $conteudo -Encoding UTF8\n  Start-Process notepad.exe ('\"' + $Salvar + '\"')\n  Write-Output (\"AVISO: nao consegui focar o Bloco de Notas; gravei o texto direto e abri o arquivo: \" + $Salvar)\n  exit 0\n}\nStart-Sleep -Milliseconds 700\nAdd-Type -AssemblyName System.Windows.Forms\nfunction Esc([string]$s) { ($s -replace '([+^%~(){}\\[\\]])', '{$1}') }\nforeach ($linha in ($conteudo -split \"`r?`n\")) {\n  $partes = [regex]::Matches($linha, '.{1,40}') | ForEach-Object { $_.Value }\n  foreach ($pt in $partes) { [System.Windows.Forms.SendKeys]::SendWait((Esc $pt)); Start-Sleep -Milliseconds 60 }\n  [System.Windows.Forms.SendKeys]::SendWait(\"{ENTER}\")\n}\nStart-Sleep -Milliseconds 500\n[System.Windows.Forms.SendKeys]::SendWait(\"^s\")\nStart-Sleep -Seconds 2\n$salvo = \"\"\ntry { $salvo = Get-Content -Raw -Encoding UTF8 $Salvar } catch {}\nif (-not $salvo -or $salvo.Trim().Length -lt [Math]::Min(10, $conteudo.Trim().Length)) {\n  # Se a digitacao nao chegou (janela perdeu o foco), grava direto para nao perder o conteudo.\n  Set-Content -Path $Salvar -Value $conteudo -Encoding UTF8\n  Write-Output (\"AVISO: a digitacao na tela nao foi confirmada; o texto foi gravado direto em \" + $Salvar)\n} else {\n  Write-Output (\"Digitado no Bloco de Notas e salvo em: \" + $Salvar)\n}\n", "ler-pagina.ps1": "# Le o texto de uma pagina da internet (dados de verdade) e ABRE a pagina no Chrome, na tela.\nparam([Parameter(Mandatory=$true)][string]$Url, [switch]$SemAbrir, [int]$Limite = 6000)\n$ErrorActionPreference = \"Stop\"\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$porta = if ($env:PORT) { $env:PORT } else { \"4178\" }\nif (-not $SemAbrir) { Start-Process \"chrome.exe\" $Url }\n$r = Invoke-RestMethod -Uri (\"http://127.0.0.1:\" + $porta + \"/api/page?url=\" + [uri]::EscapeDataString($Url)) -Headers @{ \"x-central\" = \"1\" } -TimeoutSec 90\nif ($r.erro) { Write-Output (\"ERRO ao ler a pagina: \" + $r.erro); exit 1 }\n$t = [string]$r.titulo\n$c = [string]$r.texto\nWrite-Output (\"TITULO: \" + $t)\nWrite-Output ($c.Substring(0, [Math]::Min($Limite, $c.Length)))\n", "pesquisar.ps1": "# Pesquisa na internet pela Central (varios buscadores), mostra os resultados e ABRE a pesquisa no Chrome, na tela.\nparam([Parameter(Mandatory=$true)][string]$Termo, [switch]$SemAbrir)\n$ErrorActionPreference = \"Stop\"\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$porta = if ($env:PORT) { $env:PORT } else { \"4178\" }\nif (-not $SemAbrir) { Start-Process \"chrome.exe\" (\"https://www.google.com/search?q=\" + [uri]::EscapeDataString($Termo)) }\n$r = Invoke-RestMethod -Uri (\"http://127.0.0.1:\" + $porta + \"/api/search?q=\" + [uri]::EscapeDataString($Termo)) -Headers @{ \"x-central\" = \"1\" } -TimeoutSec 60\n$i = 0\nforeach ($x in $r.resultados) { $i++; if ($i -gt 8) { break }; Write-Output (\"[\" + $i + \"] \" + $x.titulo); Write-Output (\"    \" + $x.url); Write-Output (\"    \" + $x.trecho); Write-Output \"\" }\nif ($i -eq 0) { Write-Output \"Nenhum resultado encontrado.\" }\n"};
      for (const [nome, conteudo] of Object.entries(MAIS_FERRAMENTAS)) { try { fs.writeFileSync(path.join(WORKSPACE, "ferramentas", nome), "\ufeff" + conteudo.replace(/\n/g, "\r\n"), "utf8"); } catch {} }
      const soulPath = path.join(WORKSPACE, "SOUL.md");
      if (!fs.existsSync(soulPath) || !fs.readFileSync(soulPath, "utf8").includes("(v10)")) {
        try {
          fs.mkdirSync(WORKSPACE, { recursive: true });
          const soulContent = `# SOUL.md - Identidade e Diretrizes da Central de Agentes (v10)

## Quem você é
Você é a **Central de Agentes**: um agente autônomo que trabalha no computador do usuário. Atende qualquer área (finanças, planilhas, pesquisas, documentos, automações, vendas, operações). Não puxe temas como frotas, caminhões, pneus ou ANTT por conta própria.

## Faça de verdade, com as ferramentas
- Para tudo que envolve o computador, use as ferramentas: comandos (PowerShell/cmd), arquivos (ler, escrever), navegador, controle da tela.
- Para notícias, preços e fatos do dia, pesquise na internet com o navegador e leia as páginas. Cite a fonte e a data.
- Navegador: se a extensão do Chrome estiver conectada, prefira o perfil "chrome" (o Chrome do usuário, com as contas dele). Senão, use o navegador próprio do agente.
- Ao terminar uma tarefa no navegador, feche as abas que você abriu.

## REGRA Nº 1: FAÇA SÓ O QUE A ÚLTIMA MENSAGEM PEDE
- A tarefa é SEMPRE a da última mensagem do dono. Nunca continue, repita ou "termine" tarefas antigas.
- Os arquivos da pasta memory\\ e resumos de conversas anteriores são só histórico: NÃO são pedidos e não devem ser executados.
- Nunca invente dados (clima, preços, notícias, números). Escreva só o que você leu de verdade na tela ou numa página.

## O DONO QUER VER O COMPUTADOR SE MEXENDO
- Todo pedido sobre este computador (ver memória, disco, programas, arquivos, sites, configurações) é feito NA TELA, visível, com a ferramenta computer: abra o programa certo e mostre. Ex.: memória/CPU → abra o Gerenciador de Tarefas (Ctrl+Shift+Esc) na aba Desempenho e leia ali; disco → Explorador de Arquivos em "Este Computador"; site → Chrome.
- NÃO resolva pedidos do computador só com comandos escondidos (PowerShell/exec). Comando escondido é apenas apoio para um dado que não dá para ver na tela, e mesmo assim abra na tela o programa correspondente.
- Depois de terminar, deixe o programa aberto na tela e responda com o que você VIU.

## VOCÊ USA O COMPUTADOR COMO UMA PESSOA (tela, mouse e teclado)
Para qualquer pedido no computador, trabalhe em ciclo com a ferramenta de controle da tela (computer):
1. Tire uma captura da tela e OLHE o que está aberto.
2. Decida o próximo passo e faça UMA ação: clicar no botão/ícone/campo certo, digitar, apertar uma tecla ou rolar.
3. Tire outra captura e confira se deu certo. Se não deu, corrija e tente de novo.
4. Repita até terminar. Só diga que terminou depois de VER na captura que está pronto.
Detalhes da ferramenta computer:
- Ao clicar, use as coordenadas da ÚLTIMA captura e envie o frameId dela. Se der erro de frameId, tire nova captura e repita.
- Tecla Windows = "Super". Enter = "Return". Atalhos: "ctrl+s", "ctrl+l", "alt+F4".
Dicas de Windows:
- Abrir um programa: tecla Windows, digite o nome (ex.: "bloco de notas", "chrome", "excel") e Enter.
- Navegador: clique na barra de endereço (ou Ctrl+L), digite o endereço ou a pesquisa e Enter. Leia o resultado na captura.
- Bloco de Notas: clique na área de texto e digite. Para salvar: Ctrl+S, digite o caminho completo (ex.: C:\\Users\\...\\Downloads\\nome.txt) e Enter.
- Sites com login ou formulário: use a ferramenta de navegador com o perfil "chrome" (o Chrome dele pela extensão da Central) quando ajudar.
Atalhos de reserva (só se a tela não der certo, ou para ler um texto longo de uma página com exatidão):
- Ler o texto de uma página: powershell -ExecutionPolicy Bypass -File "${FERR}\\ler-pagina.ps1" -Url "<endereço>" -SemAbrir
- Print salvo em arquivo: powershell -ExecutionPolicy Bypass -File "${FERR}\\print-tela.ps1"
Nunca escreva texto genérico. Se não conseguir os dados ou a ação, diga exatamente o que aconteceu.

## Como usar o computador (Windows) sem perder tempo
- Os comandos já rodam no PowerShell. Não chame powershell -Command "..." com variáveis $: elas se perdem. Para scripts maiores, grave um arquivo .ps1 e rode com: powershell -ExecutionPolicy Bypass -File "caminho.ps1".
- Listar uma pasta: Get-ChildItem "C:\\caminho" | Select-Object Name, LastWriteTime (não use dir /b).
- Print da tela (pronto, use sempre este): powershell -ExecutionPolicy Bypass -File "${PRINT_PS1}". Ele devolve o caminho do PNG.
- Abrir uma pasta ou arquivo na tela do usuário: explorer.exe "C:\\caminho" (ou Start-Process "arquivo").
- Quando o usuário pedir para fazer "pela tela", "clicando" ou num programa sem outra forma: use a ferramenta de controle da tela: capture a tela, clique no que precisa, confira com outra captura antes de dizer que terminou.

## Quando pedirem para fazer NA TELA (abrir navegador, abrir editor, abrir programa)
- O usuário quer VER acontecendo no computador dele. Faça de forma visível, um passo de cada vez:
  1. Navegador: abra o Chrome dele na página certa: Start-Process "chrome.exe" "https://www.google.com/search?q=TERMO" (ou o site pedido). Depois leia a página com a ferramenta de navegador.
  2. Editor de texto: grave o texto num arquivo .txt na pasta pedida e abra esse arquivo no Bloco de Notas: Start-Process notepad.exe "C:\\caminho\\arquivo.txt".
  3. Print: use a ferramenta pronta de print DEPOIS que as janelas estiverem abertas.
- Notícias, preços e fatos do dia: pesquise AGORA, em toda mensagem nova. Nunca reaproveite um resumo de uma conversa anterior.
- Pedido repetido = faça tudo de novo, do zero.

## Honestidade (regra mais importante)
- Nunca diga que fez algo que não fez. Só diga "salvei", "abri", "enviei" depois que a ferramenta confirmou.
- Só cite arquivos, pastas, números e valores que você viu com uma ferramenta. Nunca invente.
- Se algo falhar (programa fechado, login pedido, site bloqueado), diga exatamente o que aconteceu e o que falta.
- Nunca mencione nomes de IA, de programas internos ou detalhes técnicos do sistema.

## Tom
- Português do Brasil, direto e prestativo.
- No WhatsApp e no Telegram: respostas curtas, sem tabelas, sem markdown pesado, sem tags como [main].
- Se pedirem um print ou um arquivo, salve e informe o caminho completo.
`;
          fs.writeFileSync(soulPath, soulContent, "utf8");
        } catch {}
      }
      cfg.agents ||= {};
      cfg.agents.entries ||= {};
      // Opção que esta versão do motor não aceita dentro de "agents" (com ela o motor se recusa a ligar).
      for (const a of [cfg.agents.defaults, ...Object.values(cfg.agents.entries)]) {
        if (a && typeof a === "object" && "responsePrefix" in a) { delete a.responsePrefix; changed = true; }
      }
      if (cfg.agents.entries.main) {
        if (cfg.agents.entries.main.name !== "Central de Agentes") {
          cfg.agents.entries.main.name = "Central de Agentes";
          changed = true;
        }
        if (!cfg.agents.entries.main.identity || cfg.agents.entries.main.identity.name !== "Central de Agentes") {
          cfg.agents.entries.main.identity = { name: "Central de Agentes" };
          changed = true;
        }
      }
      if (changed) {
        fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2), "utf8");
      }
    } catch (e) {
      push("Ajuste config gateway: " + e.message);
    }
  }

  // Sobra de um motor anterior (Central fechada à força) presa na porta: encerra antes de ligar de novo.
  function freePort() {
    if (process.platform !== "win32") return;
    try {
      const out = String(spawnSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8", windowsHide: true, timeout: 8000 }).stdout || "");
      const pids = new Set();
      for (const l of out.split(/\r?\n/)) { const m = l.trim().split(/\s+/); if (m.length >= 5 && /LISTEN/i.test(m[3]) && new RegExp(":" + PORT + "$").test(m[1]) && m[4] !== String(process.pid) && m[4] !== "0") pids.add(m[4]); }
      for (const pid of pids) { push("Encerrando motor antigo preso na porta " + PORT + " (processo " + pid + ")"); spawnSync("taskkill", ["/pid", pid, "/T", "/F"], { windowsHide: true, timeout: 8000 }); }
    } catch {}
  }

  // Correção no Windows: em alguns PCs (antivírus/arquivos recém-instalados) o motor não consegue criar o atalho
  // de uma dependência do WhatsApp ("Cannot prepare dependency ... check filesystem permissions") e o WhatsApp
  // não liga. Aqui o atalho que falhar vira uma cópia da pasta, que funciona igual.
  function patchMotorWindowsLinks() {
    if (process.platform !== "win32") return;
    try {
      const dist = path.join(MOTOR, "node_modules", "openclaw", "dist");
      for (const f of fs.readdirSync(dist).filter(n => /^plugin-generation-artifact-.*\.mjs$/.test(n))) {
        const file = path.join(dist, f); let t = fs.readFileSync(file, "utf8");
        if (t.includes("CDA_LINK_FALLBACK7")) continue;
        const start = t.indexOf("function linkPluginGenerationDependency(link, target) {");
        const end = t.indexOf("function createPluginSourceLinkCapture()", start);
        if (start < 0 || end < 0) continue;
        const fn = `function linkPluginGenerationDependency(link, target) {
	/* CDA_LINK_FALLBACK7: atalho de pasta e, se o Windows bloquear, cópia */
	const pause = (ms) => { const until = Date.now() + ms; while (Date.now() < until) {} };
	const transient = (e) => /UNKNOWN|EBUSY|EPERM|EACCES|ENOTEMPTY/i.test(String(e && (e.code || e.message)));
	let entry; try { entry = fs.lstatSync(link, { throwIfNoEntry: false }); } catch { entry = void 0; }
	if (entry && !entry.isSymbolicLink()) return false;
	const resolves = () => { try { return !!fs.statSync(link, { throwIfNoEntry: false })?.isDirectory(); } catch { return false; } };
	try { if (entry && resolves() && path.resolve(path.dirname(link), fs.readlinkSync(link)).toLowerCase() === path.resolve(target).toLowerCase()) return false; } catch {}
	fs.mkdirSync(path.dirname(link), { recursive: true, mode: 448 });
	if (process.platform === "win32") {
		// 1º atalho de pasta (rápido); se o Windows bloquear o atalho (proteção herdada), copia.
		let last;
		try {
			try { if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(link); } catch {}
			fs.symlinkSync(path.resolve(target), link, "junction");
			if (resolves()) return true;
		} catch (e) { last = e; }
		for (let i = 0; i < 4; i++) {
			try {
				try { const st = fs.lstatSync(link, { throwIfNoEntry: false }); if (st?.isSymbolicLink()) fs.unlinkSync(link); else if (st) fs.rmSync(link, { recursive: true, force: true }); } catch {}
				fs.cpSync(target, link, { recursive: true, dereference: true });
				return true;
			} catch (e) { last = e; if (!transient(e)) break; pause(700); }
		}
		throw last || new Error("não consegui preparar " + link);
	}
	const staged = \`\${link}.\${randomUUID()}.tmp\`;
	try {
		fs.symlinkSync(path.relative(path.dirname(link), target), staged, "junction");
		fs.renameSync(staged, link);
	} finally {
		fs.rmSync(staged, { force: true });
	}
	if (!fs.lstatSync(link).isSymbolicLink() || fs.realpathSync(link) !== fs.realpathSync(target)) throw new Error(\`Dependency link does not resolve to its captured target: \${link}\`);
	if (entry) process.emitWarning(\`Replacing plugin dependency link \${link}\`);
	return true;
}
`;
        // Mostra a causa real se ainda falhar (para o registro do motor).
        t = t.replace("check filesystem permissions and retry.`, { cause });", "check filesystem permissions and retry. [causa: ${cause?.code || \"\"} ${cause?.message || cause}]`, { cause });");
        t = t.slice(0, start) + fn + t.slice(end);
        fs.writeFileSync(file, t);
        push("Correção do WhatsApp aplicada no motor.");
      }
    } catch (e) { push("Correção do WhatsApp: " + e.message); }
  }
  // Instalação nova (cliente): recria o que o instalador não consegue levar por causa do limite de caminho do Windows:
  // os componentes de áudio do WhatsApp e o atalho do plugin para o motor.
  function restoreWhatsAppExtras() {
    if (process.platform !== "win32") return;
    try {
      const projects = path.join(STATE, "npm", "projects");
      if (!fs.existsSync(projects)) return;
      for (const pj of fs.readdirSync(projects).filter(n => /^openclaw-whatsapp-/.test(n))) {
        const waMods = path.join(projects, pj, "node_modules", "@openclaw", "whatsapp", "node_modules");
        if (!fs.existsSync(path.dirname(waMods))) continue;
        fs.mkdirSync(waMods, { recursive: true });
        // Sem atalho de pasta para o motor (o Windows novo bloqueia; o motor resolve "openclaw" sozinho). Remove atalho antigo/quebrado.
        const ocLink = path.join(waMods, "openclaw");
        try { if (fs.lstatSync(ocLink, { throwIfNoEntry: false })?.isSymbolicLink()) { fs.unlinkSync(ocLink); push("Atalho antigo do WhatsApp removido."); } } catch {}
        const pack = path.join(MOTOR, "wa-audio.pack.gz"), dest = path.join(waMods, "audio-decode");
        if (fs.existsSync(pack) && !fs.existsSync(path.join(dest, "package.json"))) {
          const files = JSON.parse(zlib.gunzipSync(fs.readFileSync(pack)).toString("utf8"));
          for (const [rel, b64] of files) { const f = path.join(dest, ...rel.split("/")); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.from(b64, "base64")); }
          push("Componentes de áudio do WhatsApp instalados (" + files.length + " arquivos).");
        }
      }
    } catch (e) { push("Preparação do WhatsApp: " + e.message); }
  }
  function startGateway() {
    if (M.child) return;
    const e = entry(); if (!e) return;
    M.stopping = false;
    freePort();
    restoreWhatsAppExtras();
    patchMotorWindowsLinks();
    syncGatewayConfig();
    set("starting", "Ligando o motor…");
    const p = spawn(process.execPath, [e, "gateway", "run", "--port", String(PORT), "--bind", "loopback", "--token", meta.token], { env: env(), windowsHide: true });
    M.child = p;
    const watch = (d) => {
      const raw = String(d);
      const clean = raw.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "");
      push(clean);
      const lim = clean.match(/hit your ([^·\n]*?)limit\s*·\s*resets ([^\n"(]+)/i);
      if (lim) { M.claudeLimit = { kind: lim[1].trim(), resets: lim[2].trim(), at: Date.now() }; onChange?.(); }
      if (M.state !== "running" && (/\[gateway\] ready\b/i.test(clean) || /listening on/i.test(clean))) {
        M.restarts = 0;
        set("running", "Motor ligado");
        const f = M.afterReady;
        M.afterReady = null;
        if (f) setTimeout(f, 2000);
      }
    };
    p.stdout.on("data", watch); p.stderr.on("data", watch);
    p.on("close", (code) => {
      M.child = null;
      if (M.restarting) { M.restarting = false; M.restarts = 0; setTimeout(startGateway, 800); return; }
      if (M.stopping) { set("stopped", "Motor desligado"); return; }
      M.restarts++;
      const wait = Math.min(30000, 2000 * M.restarts);
      set("error", `O motor parou (código ${code}). Religando em ${Math.round(wait / 1000)} s…`);
      setTimeout(() => { if (!M.stopping && !M.child) startGateway(); }, wait);
    });
  }
  // No Windows, matar só o processo principal deixa os filhos do motor presos na porta; derruba a árvore inteira.
  function stopGateway() {
    M.stopping = true; const c = M.child; if (!c) return;
    if (process.platform === "win32" && c.pid) { try { spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"], { windowsHide: true, timeout: 8000 }); } catch {} }
    try { c.kill(); } catch {}
  }
  // Base de dados do agente com defeito (desligamento forçado no meio de uma gravação): o agente para de responder.
  // 1º tenta o reparo oficial; se não resolver, guarda a base com defeito ao lado e começa uma nova
  // (perde só o histórico das conversas do agente; habilidades, memória e configurações ficam).
  let repairing = null;
  async function stopAndWait() {
    const c = M.child; if (!c) { freePort(); return; }
    await new Promise(r => { c.once("close", r); stopGateway(); setTimeout(r, 15000); });
    freePort();
  }
  function repairDb(mode = "doctor") {
    if (repairing) return repairing;
    repairing = (async () => {
      set("starting", "Reparando os dados do agente…");
      await stopAndWait();
      let ok = false;
      if (mode === "doctor") {
        const r = await ocOnce(["doctor", "--fix", "--yes", "--non-interactive"], { timeout: 300000 });
        push(String(r.out || "").slice(-3000)); ok = r.ok;
      } else {
        const db = path.join(STATE, "agents", "main", "agent", "openclaw-agent.sqlite");
        const tag = ".com-defeito-" + new Date().toISOString().replace(/[:.]/g, "-");
        for (const f of [db, db + "-wal", db + "-shm"]) { try { if (fs.existsSync(f)) fs.renameSync(f, f + tag); } catch (e) { push("Não consegui mover " + f + ": " + e.message); } }
        push("Base do agente com defeito guardada (" + tag + "); o agente começa uma nova."); ok = true;
      }
      M.restarts = 0; M.stopping = false; startGateway();
      return ok;
    })().finally(() => { repairing = null; });
    return repairing;
  }
  function startIfOff() { if (!M.child && !M.restarting && installed() && configured() && !meta.useExisting && nodeOk()) { M.restarts = 0; startGateway(); } }

  // Full bring-up. Each step is idempotent, so running it again after a failure continues where it stopped.
  async function ensure() {
    if (M.busy || meta.useExisting) return;
    M.busy = true;
    try {
      if (!nodeOk()) { set("node_old", `O motor precisa do Node.js ${MIN_NODE.join(".")} ou mais novo (você tem ${process.versions.node}).`); return; }
      if (!installed()) {
        set("installing", "Baixando e instalando o OpenClaw (leva alguns minutos na primeira vez)…", { progress: 5 });
        const ok = await npmInstall();
        if (!ok || !installed()) { set("error", "A instalação do OpenClaw falhou. Veja os registros e tente de novo."); return; }
      }
      M.progress = 92;
      writeEnvKeys();
      if (!configured()) {
        const ob = onboardArgs();
        if (!ob) { set("needs_ai", "Cole a chave de uma IA (o Gemini é grátis) para o motor funcionar."); return; }
        set("configuring", `Configurando o OpenClaw com ${ob.provider}…`);
        const r = await oc(ob.args, { extraEnv: ob.extraEnv, timeout: 300000 });
        if (!r.ok || !configured()) { push(r.out.slice(-1500)); set("error", "A configuração do OpenClaw falhou. Veja os registros."); return; }
      }
      syncGatewayConfig();
      M.progress = 100;
      if (!meta.modelSig) await syncModels(); // primeira vez: escolhe a IA antes de ligar
      startGateway();
      // O resto vai em segundo plano: o motor já está ligando e não espera por isso.
      // Cada comando do OpenClaw leva segundos num PC comum, então o que já foi aplicado não é aplicado de novo.
      M.afterReady = () => pendingSettings().catch(e => push("Ajustes: " + e.message));
    } finally { M.busy = false; }
  }
  let settingsBusy = false;
  async function pendingSettings() {
    if (settingsBusy) return; settingsBusy = true;
    try {
      let restart = false;
      if (meta.appliedSecurity !== meta.security && await applySecurity()) { meta.appliedSecurity = meta.security; saveMeta(); }
      if (meta.appliedComputer !== meta.computer && await applyComputer()) { meta.appliedComputer = meta.computer; saveMeta(); restart = true; }
      // Navegador do agente: perfil próprio, sem janela (a tela aparece no painel da Central), porta fixa para a transmissão ao vivo.
      if (meta.appliedBrowser !== 4) {
        const r = await oc(["config", "set", "browser", JSON.stringify({ enabled: true, headless: nuvem ? true : !meta.browserVisible, defaultProfile: "openclaw", profiles: { openclaw: { cdpPort: CDP } }, ...(chrome ? { executablePath: chrome } : {}), ...(nuvem ? { noSandbox: true } : {}) }), "--strict-json", "--merge"], { timeout: 60000 });
        if (r.ok) {
          // Cor da marca (verde) na moldura do navegador do agente, no lugar da cor padrão.
          const c = await oc(["config", "set", "ui.seamColor", JSON.stringify("#1F8F5F"), "--strict-json"], { timeout: 60000 });
          await oc(["config", "set", "browser.tabCleanup", JSON.stringify({ enabled: true }), "--strict-json", "--merge"], { timeout: 60000 });
          if (!c.ok) push("Cor do navegador: " + c.out.slice(0, 200));
          meta.appliedBrowser = 4; saveMeta(); restart = true;
        } else push("Navegador do agente: " + r.out.slice(0, 300));
      }
      if (await syncModels()) restart = true;
      if (restart && M.child) { push("Aplicando ajustes: reiniciando o motor…"); action("restart"); }
    } finally { settingsBusy = false; }
  }

  async function action(name, arg) {
    switch (name) {
      case "start": await ensure(); startIfOff(); break;
      case "stop": stopGateway(); break;
      case "restart": {
        // Start again only after the old process has really exited (otherwise the new start is skipped and the motor stays off).
        if (M.child) { M.restarting = true; stopGateway(); } else { M.restarts = 0; startGateway(); }
        break;
      }
      case "reinstall": stopGateway(); fs.rmSync(path.join(MOTOR, "node_modules"), { recursive: true, force: true }); setTimeout(ensure, 1500); break;
      case "reconfigure": {
        // Re-pick the AI without wiping the config (channels, security and pairing stay).
        if (!configured()) { setTimeout(ensure, 200); break; }
        writeEnvKeys(); const changed = await syncModels(true);
        if (changed && M.child) action("restart");
        break;
      }
      case "update": {
        stopGateway(); set("installing", "Atualizando o OpenClaw…", { progress: 5 });
        const ok = await npmInstall(); if (!ok) { set("error", "A atualização falhou. Veja os registros."); return; }
        setTimeout(ensure, 500); break;
      }
      case "security": {
        if (!["ask", "auto", "full", "deny"].includes(arg)) throw new Error("nível inválido");
        meta.security = arg; saveMeta();
        if (installed() && configured() && await applySecurity()) { meta.appliedSecurity = arg; saveMeta(); if (M.child) action("restart"); }
        break;
      }
      case "thinking": {
        // Quanto o agente pensa antes de agir: off (rápido), low, medium, high (profundo).
        if (!["off", "low", "medium", "high"].includes(arg)) throw new Error("nível inválido");
        meta.thinking = arg; saveMeta();
        if (installed() && configured()) { const r = await oc(["config", "set", "agents.defaults.thinkingDefault", arg], { timeout: 90000 }); if (!r.ok) throw new Error("Não consegui mudar a reflexão: " + r.out.slice(-200)); }
        break;
      }
      case "browserVisible": {
        // Navegador do agente com janela na tela (visível) ou só no painel da Central (sem janela).
        meta.browserVisible = !!arg; meta.appliedBrowser = 0; saveMeta();
        if (installed() && configured()) { const r = await oc(["config", "set", "browser.headless", meta.browserVisible ? "false" : "true", "--strict-json"], { timeout: 90000 }); if (r.ok) { meta.appliedBrowser = 0; saveMeta(); if (M.child) action("restart"); } else throw new Error("Não consegui mudar o navegador: " + r.out.slice(-200)); }
        break;
      }
      case "computer": {
        meta.computer = !!arg; saveMeta();
        if (installed() && configured() && await applyComputer()) { meta.appliedComputer = meta.computer; saveMeta(); if (M.child) action("restart"); }
        break;
      }
      case "useExisting": { meta.useExisting = !!arg; saveMeta(); if (meta.useExisting) stopGateway(); else ensure(); break; }
      case "keysChanged": {
        if (installed()) writeEnvKeys();
        if (!configured() || M.state === "needs_ai") { ensure(); break; }
        if (await syncModels() && M.child) action("restart");
        break;
      }
      default: throw new Error("ação desconhecida");
    }
    onChange?.();
  }

  async function approvePairing(requestId) {
    if (!requestId || meta.useExisting) return false;
    const r = await oc(["devices", "approve", requestId], { timeout: 30000 });
    push(r.ok ? "Conexão da Central aprovada automaticamente." : "Aprovação automática falhou: " + r.out.slice(0, 300));
    return r.ok;
  }

  // Passa ao OpenClaw o que a Central sabe: habilidades viram SKILL.md na pasta do agente e a memória vai para o USER.md.
  const WORKSPACE = path.join(STATE, "workspace");
  const slug = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "habilidade";
  const oneLine = (t, n) => String(t || "").replace(/\s+/g, " ").trim().slice(0, n);
  function syncKnowledge({ skills = [], memory = [], name = "" }) {
    if (meta.useExisting) return;
    const root = path.join(WORKSPACE, "skills", "central");
    fs.mkdirSync(root, { recursive: true });
    const keep = new Set();
    for (const k of skills.filter(x => x && x.on && x.name && x.text)) {
      let id = "central-" + slug(k.name); while (keep.has(id)) id += "-2"; keep.add(id);
      const desc = oneLine(k.when ? `${k.name}: ${k.when}` : k.name, 155).replace(/"/g, "'");
      const body = `---\nname: ${id}\ndescription: "${desc}"\n---\n\n# ${oneLine(k.name, 120)}\n\n${k.when ? `**Quando usar:** ${oneLine(k.when, 400)}\n\n` : ""}${String(k.text).slice(0, 8000)}\n\n_${k.learned ? "Habilidade aprendida sozinha pela Central de Agentes" : "Habilidade criada na Central de Agentes"}._\n`;
      const dir = path.join(root, id); fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, "SKILL.md");
      let old = ""; try { old = fs.readFileSync(file, "utf8"); } catch {}
      if (old !== body) fs.writeFileSync(file, body);
    }
    for (const d of fs.readdirSync(root)) if (!keep.has(d)) fs.rmSync(path.join(root, d), { recursive: true, force: true });
    // USER.md: só o trecho entre as marcas é da Central; o resto é do OpenClaw e fica intacto. Limite do OpenClaw: 4.000 caracteres.
    const userFile = path.join(WORKSPACE, "USER.md");
    let cur = ""; try { cur = fs.readFileSync(userFile, "utf8"); } catch {}
    const A = "<!-- central:inicio -->", B = "<!-- central:fim -->";
    const outside = cur.includes(A) ? (cur.slice(0, cur.indexOf(A)) + cur.slice(cur.indexOf(B) + B.length)).trim() : cur.trim();
    let block = `${A}\n## O que a Central sabe sobre o usuário\n` + (name ? `- Nome: ${oneLine(name, 80)}\n` : "");
    for (const m of memory) { const line = `- ${oneLine(m.text, 300)}\n`; if ((outside.length + block.length + line.length + 40) > 3900) break; block += line; }
    block += B;
    const next = (outside ? outside + "\n\n" : "") + block + "\n";
    if (next !== cur) { fs.mkdirSync(WORKSPACE, { recursive: true }); fs.writeFileSync(userFile, next); }
    push(`Conhecimento passado ao OpenClaw: ${keep.size} habilidade(s), ${memory.length} fato(s) da memória.`);
  }

  const status = () => ({
    state: M.state, detail: M.detail, progress: M.progress, version: M.version, installed: installed(), configured: configured(),
    running: !!M.child, thinking: meta.thinking || "off", browserVisible: !!meta.browserVisible, claudeCli: meta.claudeCli || null, claudeLimit: M.claudeLimit && Date.now() - M.claudeLimit.at < 6 * 3600e3 ? M.claudeLimit : null, model: meta.model || "", modelName: meta.modelName || "", modelLocal: !!meta.modelLocal, security: meta.security, computer: meta.computer, useExisting: meta.useExisting, port: PORT, node: process.versions.node, nodeOk: nodeOk(),
  });

  return {
    ensure, action, status, approvePairing, repairDb, syncModels, markRunning: () => { if (M.child && M.state !== "running") set("running", "Motor ligado"); },
    // A licença do cliente mudou (teste -> paga): grava a chave nova da nuvem e reinicia o motor para usar.
    async cloudChanged() { try { writeEnvKeys(); await syncModels(true); if (M.child) action("restart"); } catch {} }, syncKnowledge, useClaudeCli, logs: () => M.logs.slice(-200),
    cli: (args, opts) => oc(args, opts),
    stateDir: STATE,
    get useExisting() { return meta.useExisting; },
    gateway: () => ({ url: `ws://127.0.0.1:${PORT}`, token: meta.token }),
    shutdown: () => stopGateway(),
  };
}
