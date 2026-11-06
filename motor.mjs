// Motor OpenClaw embutido: instala, configura, liga e vigia o OpenClaw sem o usuário digitar comandos.
// Tudo fica dentro da pasta da Central (./motor), separado de qualquer OpenClaw que já exista no PC.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execFile } from "node:child_process";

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
  meta.computer ??= false;
  meta.useExisting ??= false;
  const saveMeta = () => { fs.mkdirSync(MOTOR, { recursive: true }); fs.writeFileSync(META, JSON.stringify(meta, null, 2)); };
  saveMeta();

  const M = { state: "checking", step: "", detail: "", progress: 0, logs: [], child: null, stopping: false, restarts: 0, version: "", busy: false };
  const push = (line) => { const s = String(line).replace(/\x1b\[[0-9;]*m/g, "").trimEnd(); if (!s) return; for (const l of s.split(/\r?\n/)) { M.logs.push(l); } if (M.logs.length > 400) M.logs.splice(0, M.logs.length - 400); };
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
  function oc(args, opts = {}) {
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
      if (!cfg.channels.whatsapp.enabled) {
        cfg.channels.whatsapp.enabled = true;
        cfg.channels.whatsapp.dmPolicy ||= "allowlist";
        cfg.channels.whatsapp.selfChatMode = true;
        changed = true;
      }
      if (cfg.channels.whatsapp.responsePrefix !== "") {
        cfg.channels.whatsapp.responsePrefix = "";
        changed = true;
      }
      cfg.messages ||= {};
      if (cfg.messages.responsePrefix !== "") {
        cfg.messages.responsePrefix = "";
        changed = true;
      }
      cfg.agents ||= {};
      cfg.agents.entries ||= {};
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

  function startGateway() {
    if (M.child) return;
    const e = entry(); if (!e) return;
    M.stopping = false;
    syncGatewayConfig();
    set("starting", "Ligando o motor…");
    const p = spawn(process.execPath, [e, "gateway", "run", "--port", String(PORT), "--bind", "loopback", "--token", meta.token], { env: env(), windowsHide: true });
    M.child = p;
    const watch = (d) => { push(d);
      const lim = String(d).match(/hit your ([^·\n]*?)limit\s*·\s*resets ([^\n"(]+)/i);
      if (lim) { M.claudeLimit = { kind: lim[1].trim(), resets: lim[2].trim(), at: Date.now() }; onChange?.(); } if (M.state !== "running" && /\[gateway\] ready\b/.test(String(d))) { M.restarts = 0; set("running", "Motor ligado"); const f = M.afterReady; M.afterReady = null; if (f) setTimeout(f, 2000); } };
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
  function stopGateway() { M.stopping = true; try { M.child?.kill(); } catch {} }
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
      if (meta.appliedBrowser !== 2) {
        const r = await oc(["config", "set", "browser", JSON.stringify({ enabled: true, headless: nuvem ? true : !meta.browserVisible, defaultProfile: "openclaw", profiles: { openclaw: { cdpPort: CDP } }, ...(chrome ? { executablePath: chrome } : {}), ...(nuvem ? { noSandbox: true } : {}) }), "--strict-json", "--merge"], { timeout: 60000 });
        if (r.ok) { meta.appliedBrowser = 2; saveMeta(); restart = true; } else push("Navegador do agente: " + r.out.slice(0, 300));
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
        if (installed() && configured()) { const r = await oc(["config", "set", "browser.headless", meta.browserVisible ? "false" : "true", "--strict-json"], { timeout: 90000 }); if (r.ok) { meta.appliedBrowser = 2; saveMeta(); if (M.child) action("restart"); } else throw new Error("Não consegui mudar o navegador: " + r.out.slice(-200)); }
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
    running: !!M.child, thinking: meta.thinking || "high", browserVisible: !!meta.browserVisible, claudeCli: meta.claudeCli || null, claudeLimit: M.claudeLimit && Date.now() - M.claudeLimit.at < 6 * 3600e3 ? M.claudeLimit : null, model: meta.model || "", modelName: meta.modelName || "", modelLocal: !!meta.modelLocal, security: meta.security, computer: meta.computer, useExisting: meta.useExisting, port: PORT, node: process.versions.node, nodeOk: nodeOk(),
  });

  return {
    ensure, action, status, approvePairing, syncModels,
    // A licença do cliente mudou (teste -> paga): grava a chave nova da nuvem e reinicia o motor para usar.
    async cloudChanged() { try { writeEnvKeys(); await syncModels(true); if (M.child) action("restart"); } catch {} }, syncKnowledge, useClaudeCli, logs: () => M.logs.slice(-200),
    cli: (args, opts) => oc(args, opts),
    stateDir: STATE,
    get useExisting() { return meta.useExisting; },
    gateway: () => ({ url: `ws://127.0.0.1:${PORT}`, token: meta.token }),
    shutdown: () => stopGateway(),
  };
}
