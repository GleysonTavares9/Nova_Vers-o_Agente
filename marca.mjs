// Marca (logo e nome), área do dono (pagamentos, o que o cliente vê), licença e gerador de instalador.
// Edição "dono": a sua Central (com Administração). Edição "cliente": a que vai no instalador para os seus clientes.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { exec, execFile, spawnSync } from "node:child_process";
import os from "node:os";
import zlib from "node:zlib";
import { encryptTunnelToken, decryptTunnelToken } from "./remoto.mjs";

const DEFAULT_PLANS = [
  { id: "pro", name: "Pro", price: "R$ 49/mês", link: "", features: "Tudo do Grátis · Navegador ao vivo · Rotinas automáticas · Suporte por e-mail" },
  { id: "empresa", name: "Empresa", price: "R$ 199/mês", link: "", features: "Tudo do Pro · Canais oficiais (WhatsApp e Instagram) · Até 5 computadores · Suporte prioritário" },
];

// Modelos que o cliente vê no seletor, com a sua marca. A IA de verdade é escolhida no servidor (orquestração).
const DEFAULT_TIERS = [
  { id: "rapido", name: "Rápido", desc: "Respostas instantâneas para o dia a dia", plans: [] },
  { id: "padrao", name: "Padrão", desc: "Equilíbrio entre velocidade e qualidade", plans: [] },
  { id: "avancado", name: "Avançado", desc: "Agente completo: pesquisa, navega, cria arquivos e pensa mais", plans: [] },
];

export function createBrand({ dir, cfg, saveConfig, version, log = () => {}, nuvem = false, machine = "" }) {
  const FILE = path.join(dir, "marca.json");
  const LOGO_DIR = path.join(dir, "marca");
  const BUILDS = path.join(dir, "instaladores");
  let M = {};
  try { M = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch {}
  M.edition ||= "dono";
  M.appName ||= "Central de Agentes";
  M.plans ||= DEFAULT_PLANS;
  // Planos com identificador genérico ("plano2") passam a usar o nome (ex.: "pro-anual").
  for (const [i, p] of M.plans.entries()) if (p && p.name && (!p.id || /^plano\d+$/.test(p.id))) { const s2 = String(p.name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); if (s2) p.id = s2.slice(0, 30); }
  M.license ||= { required: false, server: "", publicKey: "", trialDays: 7 };
  M.hiddenSections ||= ["dev", "plugins"];
  M.contact ||= "";
  // Recursos do dia a dia do cliente: todos ligados por padrão; o dono pode desligar algum.
  const ALL_FEATS = ["habilidades", "memoria", "canais", "rotinas", "remoto", "suporte"];
  if (!Array.isArray(M.clientOff)) M.clientOff = [];
  delete M.clientFeatures;
  const feats = () => ALL_FEATS.filter(f => !M.clientOff.includes(f) && !(nuvem && f === "remoto"));
  M.tiers = DEFAULT_TIERS.map(d => ({ ...d, ...((M.tiers || []).find(t => t.id === d.id) || {}) }));
  const saveM = () => fs.writeFileSync(FILE, JSON.stringify(M, null, 2));
  // Na versão de cliente o trecho marcado é removido pelo gerador: vira "false" fixo, mesmo que alguém edite o marca.json.
  const isOwner = () => /*<ADMIN>*/ M.edition !== "cliente" || /*</ADMIN>*/ false;
  cfg.license ||= {};
  if (!cfg.license.installedAt) { cfg.license.installedAt = Date.now(); saveConfig(); }
  // Na nuvem, o "computador" do cliente é a conta dele no portal: a licença fica presa a ela.
  if (machine && /^[A-Za-z0-9]{8,64}$/.test(machine) && cfg.machineId !== machine) { cfg.machineId = machine; saveConfig(); }
  if (!cfg.machineId) { cfg.machineId = crypto.createHash("sha256").update(os.hostname() + os.userInfo().username + crypto.randomBytes(8).toString("hex")).digest("hex").slice(0, 24); saveConfig(); }

  // ---- Logo ----
  const logoPng = () => path.join(LOGO_DIR, "logo.png");
  const hasLogo = () => fs.existsSync(logoPng());
  function pngToIco(png) {
    // ICO com a imagem PNG dentro (Windows Vista em diante). 0 = 256 px.
    const h = Buffer.alloc(22);
    h.writeUInt16LE(0, 0); h.writeUInt16LE(1, 2); h.writeUInt16LE(1, 4);
    h.writeUInt8(0, 6); h.writeUInt8(0, 7); h.writeUInt8(0, 8); h.writeUInt8(0, 9);
    h.writeUInt16LE(1, 10); h.writeUInt16LE(32, 12); h.writeUInt32LE(png.length, 14); h.writeUInt32LE(22, 18);
    return Buffer.concat([h, png]);
  }
  function setBrand({ appName, logoPng: b64, removeLogo }) {
    if (!isOwner()) throw new Error("Só o dono muda a marca.");
    if (typeof appName === "string" && appName.trim()) M.appName = appName.trim().slice(0, 60);
    if (removeLogo) { fs.rmSync(LOGO_DIR, { recursive: true, force: true }); M.logoV = Date.now(); }
    if (b64) {
      const buf = Buffer.from(String(b64).replace(/^data:image\/png;base64,/, ""), "base64");
      if (buf.length > 600000 || buf.subarray(1, 4).toString() !== "PNG") throw new Error("Logo inválida (use PNG até 600 KB).");
      fs.mkdirSync(LOGO_DIR, { recursive: true });
      fs.writeFileSync(logoPng(), buf); fs.writeFileSync(path.join(LOGO_DIR, "logo.ico"), pngToIco(buf));
      M.logoV = Date.now();
    }
    saveM(); return pub();
  }

  // ---- PIN do dono (protege a Administração) ----
  const tokens = new Map();
  function checkPin(pin) {
    const a = cfg.admin?.pin; if (!a) return false;
    const h = crypto.scryptSync(String(pin), a.salt, 64); const w = Buffer.from(a.hash, "hex");
    return h.length === w.length && crypto.timingSafeEqual(h, w);
  }
  function unlock(pin) {
    if (!isOwner()) throw new Error("Esta é a versão de cliente.");
    if (!cfg.admin?.pin) {
      if (String(pin || "").length < 4) throw new Error("Crie um PIN de pelo menos 4 dígitos.");
      const salt = crypto.randomBytes(16).toString("hex");
      cfg.admin = { pin: { salt, hash: crypto.scryptSync(String(pin), salt, 64).toString("hex") } }; saveConfig();
    } else if (!checkPin(pin)) throw new Error("PIN incorreto.");
    const t = crypto.randomBytes(24).toString("base64url"); tokens.set(t, Date.now() + 30 * 60000);
    return { token: t };
  }
  function requireAdmin(token) {
    if (!isOwner()) throw new Error("Esta é a versão de cliente.");
    const exp = tokens.get(String(token || "")); if (!exp || exp < Date.now()) throw Object.assign(new Error("Digite o PIN do dono de novo."), { code: "pin" });
    tokens.set(token, Date.now() + 30 * 60000);
  }
  function setAdmin(b) {
    requireAdmin(b.token);
    const slugOf = (p, i) => { const fromName = String(p.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); const id = String(p.id || ""); return (!id || /^plano\d+$/.test(id)) && fromName ? fromName : (id || "plano" + i); };
    if (Array.isArray(b.plans)) M.plans = b.plans.slice(0, 6).map((p, i) => ({ id: slugOf(p, i).slice(0, 30), name: String(p.name || "").slice(0, 40), price: String(p.price || "").slice(0, 40), features: String(p.features || "").slice(0, 400), link: /^https:\/\/(buy\.stripe\.com|checkout\.stripe\.com|[a-z0-9.-]+)\//i.test(p.link || "") ? String(p.link) : "" }));
    if (b.license) {
      M.license.required = !!b.license.required;
      if (typeof b.license.server === "string") M.license.server = b.license.server.trim().replace(/\/+$/, "");
      if (Number.isFinite(+b.license.trialDays)) M.license.trialDays = Math.max(0, Math.min(60, +b.license.trialDays));
    }
    if (Array.isArray(b.hiddenSections)) M.hiddenSections = b.hiddenSections.map(String).slice(0, 30);
    if (typeof b.contact === "string") M.contact = b.contact.slice(0, 200);
    if (Array.isArray(b.clientFeatures)) { const on = b.clientFeatures.map(String); M.clientOff = ALL_FEATS.filter(f => !on.includes(f)); }
    if (Array.isArray(b.tiers)) M.tiers = DEFAULT_TIERS.map(d => { const t = b.tiers.find(x => x.id === d.id) || {}; return { id: d.id, name: String(t.name || d.name).slice(0, 30), desc: String(t.desc ?? d.desc).slice(0, 120), plans: Array.isArray(t.plans) ? t.plans.map(String).slice(0, 10) : [] }; });
    saveM(); return pub(true);
  }
  // Chaves da licença: a privada vai para o servidor de licenças (Cloudflare), a pública vai dentro do app do cliente.
  function genKeys(token) {
    requireAdmin(token);
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    M.license.publicKey = publicKey.export({ format: "der", type: "spki" }).toString("base64"); saveM();
    return { publicKey: M.license.publicKey, privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64") };
  }

  // ---- Licença (no app do cliente) ----
  function verifyToken(tok) {
    try {
      const [p, s] = String(tok).split("."); if (!p || !s || !M.license.publicKey) return null;
      const key = crypto.createPublicKey({ key: Buffer.from(M.license.publicKey, "base64"), format: "der", type: "spki" });
      if (!crypto.verify(null, Buffer.from(p, "base64url"), key, Buffer.from(s, "base64url"))) return null;
      const data = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
      if (data.machine && data.machine !== cfg.machineId) return null;
      return data;
    } catch { return null; }
  }
  function licenseState() {
    const L = cfg.license || {};
    const quota = L.quota || null;
    if (isOwner() || !M.license.required) return { required: false, ok: true, status: isOwner() ? "dono" : "livre", quota: isOwner() ? { owner: true, unlimited: true } : quota };
    const data = L.token ? verifyToken(L.token) : null;
    const now = Date.now();
    if (data && data.status === "active" && data.exp > now) return { required: true, ok: true, status: "ativa", plan: data.plan, email: data.email, until: data.exp, scopes: data.scopes || [], enrolled: Array.isArray(data.scopes), quota };
    // Sem internet: aceita o último token válido por mais 7 dias.
    if (data && data.status === "active" && data.exp + 7 * 864e5 > now) return { required: true, ok: true, status: "offline", plan: data.plan, email: data.email, until: data.exp, scopes: data.scopes || [], enrolled: Array.isArray(data.scopes), quota };
    const trialEnd = (L.installedAt || now) + (M.license.trialDays || 0) * 864e5;
    if (trialEnd > now) return { required: true, ok: true, status: "teste", daysLeft: Math.ceil((trialEnd - now) / 864e5), quota };
    return { required: true, ok: false, status: data ? "vencida" : "sem licença", quota };
  }
  async function activate(key) {
    if (!M.license.server) throw new Error("O servidor de licenças ainda não foi configurado pelo fornecedor.");
    const k = String(key || cfg.license.key || "").trim().toUpperCase(); if (!/^[A-Z0-9-]{8,40}$/.test(k)) throw new Error("Chave inválida.");
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
    let r, j;
    try { r = await fetch(M.license.server + "/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: k, machine: cfg.machineId, app: M.appName, version }), signal: ctl.signal }); j = await r.json().catch(() => ({})); }
    catch { throw new Error("Não consegui falar com o servidor de licenças. Verifique a internet."); } finally { clearTimeout(t); }
    if (!r.ok || !j.token) throw new Error(j.error || "Licença não aceita.");
    if (!verifyToken(j.token)) throw new Error("Resposta do servidor de licenças com assinatura inválida.");
    cfg.license.key = k; cfg.license.token = j.token; cfg.license.checkedAt = Date.now();
    if (j.quota) cfg.license.quota = j.quota;
    saveConfig();
    return licenseState();
  }
  async function enroll(qrOrToken) {
    if (isOwner() || !M.license.server) throw new Error("O enrollment remoto só está disponível na versão de cliente.");
    const raw = String(qrOrToken || "").trim();
    let token = raw;
    try { const u = new URL(raw); if (u.protocol === "cda:") token = u.searchParams.get("token") || ""; } catch {}
    if (!/^[A-Za-z0-9_-]{40,}$/.test(token)) throw new Error("QR de enrollment inválido ou incompleto.");
    const r = await fetch(M.license.server + "/enroll/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, machine: cfg.machineId }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.token) throw new Error(j.error || "Não foi possível autorizar este computador.");
    if (!verifyToken(j.token)) throw new Error("A credencial recebida não passou na validação criptográfica.");
    cfg.license.token = j.token; cfg.license.key = cfg.license.key || ""; cfg.license.checkedAt = Date.now();
    cfg.license.scopes = j.scopes || [];
    saveConfig();
    return { ...licenseState(), enrolled: true, scopes: cfg.license.scopes };
  }
  async function fetchQuota() {
    if (isOwner() || !M.license.server) return { owner: true, unlimited: true };
    const auth = `${cfg.license.key || "trial"}:${cfg.machineId}`;
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch(M.license.server + "/usage", {
        headers: { authorization: `Bearer ${auth}` },
        signal: ctl.signal
      });
      if (r.ok) {
        const j = await r.json();
        if (j && j.quota) {
          cfg.license.quota = j.quota;
          saveConfig();
          return j.quota;
        }
      }
    } catch {} finally { clearTimeout(t); }
    return cfg.license.quota || null;
  }
  function updateQuota(quota) {
    if (!quota) return;
    cfg.license.quota = { ...(cfg.license.quota || {}), ...quota };
    saveConfig();
  }
  // Pagou pelo próprio app: o servidor já sabe que a licença é deste PC; busca a chave e ativa sozinho.
  async function claim() {
    if (isOwner() || !M.license.server) return licenseState();
    if (cfg.license.key && licenseState().status === "ativa") return licenseState();
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10000);
    try {
      const r = await fetch(M.license.server + "/claim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ machine: cfg.machineId }), signal: ctl.signal });
      const j = await r.json().catch(() => ({}));
      if (j.key) return { ...(await activate(j.key)), claimed: true };
    } catch {} finally { clearTimeout(t); }
    return { ...licenseState(), pending: true };
  }
  // IA da nuvem (orquestrada no seu servidor).
  function cloud() {
    if (!M.license.server) return null;
    const hasLocal = cfg.providers && cfg.providers.some(p => p.enabled && p.key && !p.searchOnly);
    if (isOwner() && hasLocal) return null;
    return { base: M.license.server + "/v1", bearer: `${cfg.license.key || "trial"}:${cfg.machineId}` };
  }
  function tiers() {
    const L = licenseState(); const plan = isOwner() ? "*" : L.status === "teste" ? "teste" : String(L.plan || "").toLowerCase();
    return M.tiers.map(t => ({ ...t, allowed: isOwner() || !t.plans.length || t.plans.map(x => x.toLowerCase()).includes(plan) }));
  }
  // Renova sozinha a cada 12 h (o token do servidor vale poucos dias).
  setInterval(() => { if (!isOwner() && M.license.required && cfg.license.key) activate(cfg.license.key).catch(() => {}); }, 12 * 3600e3);
  setTimeout(() => { if (!isOwner() && M.license.required && cfg.license.key) activate(cfg.license.key).catch(() => {}); }, 15000);
  // Atualiza a cota de tokens periodicamente
  setTimeout(() => { if (!isOwner() && M.license.server) fetchQuota().catch(() => {}); }, 3000);
  setInterval(() => { if (!isOwner() && M.license.server) fetchQuota().catch(() => {}); }, 3 * 60e3);

  // ---- Gerador de instalador (Inno Setup, no PC do dono) ----
  const B = { state: "off", detail: "", file: "", log: "" };
  function findIscc() {
    const pf = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")].filter(Boolean);
    for (const base of pf) for (const v of ["Inno Setup 7", "Inno Setup 6", "Inno Setup 5"]) { const p = path.join(base, v, "ISCC.exe"); if (fs.existsSync(p)) return p; }
    return "";
  }
  function compileLauncherExe(outPath, icoPath) {
    if (process.platform !== "win32") return false;
    const candidates = [
      path.join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
      path.join(process.env.SystemRoot || "C:\\Windows", "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe")
    ];
    const csc = candidates.find(p => fs.existsSync(p));
    if (!csc) return false;
    const csCode = `using System;
using System.Diagnostics;
using System.IO;

class Program {
    static void Main(string[] args) {
        try {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            string vbs = Path.Combine(dir, "abrir.vbs");
            string arguments = "//nologo \\"" + vbs + "\\"";
            if (args != null && args.Length > 0) {
                arguments += " " + string.Join(" ", args);
            }
            ProcessStartInfo psi = new ProcessStartInfo("wscript.exe", arguments);
            psi.WorkingDirectory = dir;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            psi.UseShellExecute = true;
            Process.Start(psi);
        } catch { }
    }
}`;
    const tmpCs = path.join(os.tmpdir(), `cda_launcher_${Date.now()}.cs`);
    try {
      fs.writeFileSync(tmpCs, csCode, "utf8");
      const args = ["/nologo", "/target:winexe", "/optimize+", "/platform:anycpu"];
      if (icoPath && fs.existsSync(icoPath)) {
        args.push(`/win32icon:${icoPath}`);
      }
      args.push(`/out:${outPath}`, tmpCs);
      const res = spawnSync(csc, args, { encoding: "utf8", windowsHide: true });
      if (res.status === 0 && fs.existsSync(outPath)) {
        const rootExe = path.join(dir, "Central de Agentes.exe");
        if (!fs.existsSync(rootExe)) {
          try { fs.copyFileSync(outPath, rootExe); } catch {}
        }
        return true;
      }
    } catch {}
    finally {
      try { fs.rmSync(tmpCs, { force: true }); } catch {}
    }
    return false;
  }

  function findRuntimeDir() {
    const pfNode = path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs");
    if (fs.existsSync(path.join(pfNode, "node.exe"))) return pfNode;
    const localNode = path.join(process.env.LOCALAPPDATA || "", "Programs", "nodejs");
    if (fs.existsSync(path.join(localNode, "node.exe"))) return localNode;
    return path.dirname(process.execPath);
  }

  // Monta a pasta da versão de cliente e o roteiro do instalador (testável em qualquer sistema).
  function stageClient({ runtimeDir = findRuntimeDir() } = {}) {
    const APP_FILES = [ "bootstrap.mjs", "servidor.mjs", "atualizador.mjs", "motor.mjs", "canais.mjs", "remoto.mjs", "navegador.mjs", "cerebro.mjs", "marca.mjs", "xlsx.mjs", "index.html", "overlay-desktop.ps1", "Central de Agentes.exe", "suporte.mjs", "leitor-planilha.mjs", "conhecimento.mjs", "central-acesso.cs", "instalar-acesso-bloqueado.cmd", "instalar-acesso-bloqueado.ps1", "CentralAcesso.exe", "CentralAcesso.versao", "mascote.mjs", "mascote-sprites.mjs", "mascote.ps1", "whatsapp-empresa.mjs", "central-whatsapp.mjs", "whatsapp-dono.mjs", "ponte-whatsapp.mjs", "motor-central.mjs", "navegador-agente.mjs", "telegram-dono.mjs", "componentes.mjs", "conectores-remotos.mjs", "migracao-casa.mjs", "celular.mjs", "programas-windows.mjs", "bateria.mjs", "aprendizado.mjs", "desenvolvedor.mjs", "missoes.mjs", "criacao.mjs", "habilidades.mjs", "consumo.mjs", "professor.mjs", "conectores-oauth.mjs", "painel-celular.mjs"];
    // Limpa a montagem anterior. No Windows a pasta pode ter caminhos longos (motor\node_modules) ou um arquivo preso
    // por antivírus/indexador: tenta de novo, depois esvazia com robocopy e, se ainda assim não der, usa uma pasta nova.
    let stage = path.join(os.tmpdir(), "cda_montagem");
    const limpar = (d) => {
      try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }); } catch {}
      if (fs.existsSync(d) && process.platform === "win32") {
        const vazia = path.join(os.tmpdir(), "cda_vazia"); fs.mkdirSync(vazia, { recursive: true });
        try { spawnSync("robocopy", [vazia, d, "/MIR", "/R:2", "/W:1", "/NFL", "/NDL", "/NJH", "/NJS", "/NP"], { windowsHide: true }); } catch {}
        try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 400 }); } catch {}
      }
      return !fs.existsSync(d);
    };
    if (!limpar(stage)) { stage = path.join(os.tmpdir(), "cda_montagem_" + Date.now()); }
    try { for (const x of fs.readdirSync(os.tmpdir())) if (/^cda_montagem_\d+$/.test(x) && path.join(os.tmpdir(), x) !== stage) limpar(path.join(os.tmpdir(), x)); } catch {}
    const app = path.join(stage, "app");
    fs.mkdirSync(path.join(app, "marca"), { recursive: true });
    // Versão final do cliente: a área do dono é apagada do código (não fica só escondida).
    const stripAdmin = (t) => t.replace(/\/\*<ADMIN>[\s\S]*?\/\*<\/ADMIN>\*\//g, "");
    for (const f of APP_FILES) if (fs.existsSync(path.join(dir, f))) {
      if (/\.(html|mjs)$/.test(f)) fs.writeFileSync(path.join(app, f), stripAdmin(fs.readFileSync(path.join(dir, f), "utf8")));
      else fs.copyFileSync(path.join(dir, f), path.join(app, f));
    }
    // Inclui sozinho todo módulo local que o programa importa (nenhum arquivo esquecido no instalador).
    for (let added = true, guard = 0; added && guard < 10; guard++) {
      added = false;
      for (const f of fs.readdirSync(app).filter(x => x.endsWith(".mjs"))) {
        const t = fs.readFileSync(path.join(app, f), "utf8");
        for (const m of t.matchAll(/(?:from\s*|import\s*\(\s*)["']\.\/([\w.-]+\.mjs)["']/g)) {
          const dep = m[1];
          if (!fs.existsSync(path.join(app, dep)) && fs.existsSync(path.join(dir, dep))) { fs.writeFileSync(path.join(app, dep), stripAdmin(fs.readFileSync(path.join(dir, dep), "utf8"))); added = true; }
          else if (!fs.existsSync(path.join(app, dep))) throw new Error(`O arquivo ${dep} (usado por ${f}) não existe na pasta do projeto. Instalador não gerado.`);
        }
      }
    }
    // extensão do Chrome (para instalar sem a loja, se precisar): "Carregar sem compactação" nesta pasta
    const extSrc = path.join(dir, "extensao-chrome");
    if (fs.existsSync(extSrc)) fs.cpSync(extSrc, path.join(app, "extensao-chrome"), { recursive: true });
    // habilidades extras do agente (licença Apache 2.0, textos adaptados)
    const habSrc = path.join(dir, "habilidades-importadas");
    if (fs.existsSync(habSrc)) fs.cpSync(habSrc, path.join(app, "habilidades-importadas"), { recursive: true });
    if (fs.existsSync(habSrc + ".zip")) fs.copyFileSync(habSrc + ".zip", path.join(app, "habilidades-importadas.zip"));
    const motorDir = path.join(app, "motor");
    fs.mkdirSync(motorDir, { recursive: true });
    for (const mf of ["package.json", "package-lock.json"]) {
      const src = path.join(dir, "motor", mf);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(motorDir, mf));
    }
    // Componentes próprios da Central (WhatsApp, voz, QR code). O agente anterior não vai mais no pacote:
    // se algum cliente voltar para ele, a Central baixa na hora.
    const srcComp = path.join(dir, "componentes");
    if (!fs.existsSync(path.join(srcComp, "node_modules", "baileys"))) throw new Error("Faltam os componentes da Central (componentes\\node_modules). Rode preparar-motor.cmd. Instalador não gerado.");
    fs.cpSync(srcComp, path.join(app, "componentes"), { recursive: true, dereference: true });
    {
      const limpar = (p) => { try { for (const ent of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, ent.name); if (ent.isDirectory()) { if ([".github", ".git", "test", "tests", "docs", "doc", "example", "examples", "benchmark", "benchmarks", ".cache"].includes(ent.name.toLowerCase())) { try { fs.rmSync(f, { recursive: true, force: true }); } catch {} } else limpar(f); } else if (/\.(map|d\.ts|tsbuildinfo)$/.test(ent.name)) { try { fs.rmSync(f, { force: true }); } catch {} } } } catch {} };
      limpar(path.join(app, "componentes", "node_modules"));
    }
    const name = M.appName;
    const exeDest = path.join(app, `${name}.exe`);
    if (fs.existsSync(path.join(dir, "Central de Agentes.exe"))) {
      fs.copyFileSync(path.join(dir, "Central de Agentes.exe"), exeDest);
    }
    if (!fs.existsSync(exeDest)) {
      compileLauncherExe(exeDest, hasLogo() ? path.join(LOGO_DIR, "logo.ico") : null);
    }
    const lm = path.join(app, "LEIA-ME.txt");
    fs.writeFileSync(lm, `${name}\r\n\r\nPara abrir: use o atalho "${name}" no menu Iniciar ou na área de trabalho.\r\nO ${name} abre numa janela própria. Tudo que o agente cria fica na pasta "meus-arquivos".\r\n${M.contact ? `Suporte: ${M.contact}\r\n` : ""}`);
    if (hasLogo()) { fs.copyFileSync(logoPng(), path.join(app, "marca", "logo.png")); fs.copyFileSync(path.join(LOGO_DIR, "logo.ico"), path.join(app, "marca", "logo.ico")); }
    // A marca do cliente: sem PIN, sem chave privada, sem seus dados; só o que o cliente precisa.
    // Cada cliente usa o endereço da PRÓPRIA máquina: o endereço fixo do dono (e o token do túnel dele) nunca vai no
    // instalador. Com o mesmo túnel em vários PCs, a Cloudflare repartiria os acessos entre eles.
    const clientFixed = null;
    const clientM = { edition: "cliente", appName: name, logoV: M.logoV, plans: M.plans, license: { required: M.license.required, server: M.license.server, publicKey: M.license.publicKey, trialDays: M.license.trialDays }, hiddenSections: M.hiddenSections, contact: M.contact, tiers: M.tiers, clientOff: M.clientOff, fixed: clientFixed };
    fs.writeFileSync(path.join(app, "marca.json"), JSON.stringify(clientM, null, 2));
    const crlf = (t) => t.replace(/\r?\n/g, "\r\n");
    // Abre sem janela preta: o serviço roda escondido e a tela abre como aplicativo (janela própria, sem barra do navegador).
    fs.writeFileSync(path.join(app, "servico.cmd"), crlf(`@echo off
cd /d "%~dp0"
set "PATH=%~dp0runtime;%LOCALAPPDATA%\\Programs\\Ollama;%ProgramFiles%\\Ollama;%PATH%"
set NO_OPEN=1
rem Portas próprias da versão de cliente: convive com outra Central no mesmo computador.
set PORT=4178
set CDA_MOTOR_PORT=18890
set CDA_CDP_PORT=18900
set CDA_WEBHOOK_PORT=4179
type nul > "%~dp0registro.txt"
:abrir
"%~dp0runtime\\node.exe" servidor.mjs >> "%~dp0registro.txt" 2>&1
if "%errorlevel%"=="75" goto abrir
`));
    fs.writeFileSync(path.join(app, "abrir.vbs"), crlf(`' Liga o servico (escondido) se precisar e abre a janela do aplicativo.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
pasta = fso.GetParentFolderName(WScript.ScriptFullName)
url = "http://127.0.0.1:4178/"
Function Ligado()
  On Error Resume Next
  Set h = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  h.setTimeouts 250, 250, 250, 250
  h.open "GET", url, False
  h.send
  Ligado = (Err.Number = 0)
  Err.Clear
End Function
If Not Ligado() Then
  sh.Run "cmd /c """ & pasta & "\\servico.cmd""", 0, False
  For i = 1 To 40
    WScript.Sleep 200
    If Ligado() Then Exit For
  Next
End If
If WScript.Arguments.Count > 0 Then
  If WScript.Arguments(0) = "/fundo" Then WScript.Quit
End If
edge = sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\\Microsoft\\Edge\\Application\\msedge.exe"
If Not fso.FileExists(edge) Then edge = sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\\Microsoft\\Edge\\Application\\msedge.exe"
If fso.FileExists(edge) Then
  sh.Run """" & edge & """ --app=" & url & " --window-size=1280,860", 1, False
Else
  sh.Run "cmd /c start """" """ & url & """", 0, False
End If
`));
    fs.writeFileSync(path.join(app, "preparar-ollama.cmd"), crlf(`@echo off
chcp 65001 >nul
set "PATH=%LOCALAPPDATA%\\Programs\\Ollama;%ProgramFiles%\\Ollama;%PATH%"
set "OLLAMA_EXE="
if exist "%LOCALAPPDATA%\\Programs\\Ollama\\ollama.exe" set "OLLAMA_EXE=%LOCALAPPDATA%\\Programs\\Ollama\\ollama.exe"
if not defined OLLAMA_EXE if exist "%ProgramFiles%\\Ollama\\ollama.exe" set "OLLAMA_EXE=%ProgramFiles%\\Ollama\\ollama.exe"
if not defined OLLAMA_EXE (
  where ollama >nul 2>nul
  if not errorlevel 1 set "OLLAMA_EXE=ollama"
)
if not defined OLLAMA_EXE (
  winget install -e --id Ollama.Ollama --accept-source-agreements --accept-package-agreements --silent >nul 2>nul
  timeout /t 3 /nobreak >nul
  if exist "%LOCALAPPDATA%\\Programs\\Ollama\\ollama.exe" set "OLLAMA_EXE=%LOCALAPPDATA%\\Programs\\Ollama\\ollama.exe"
  if not defined OLLAMA_EXE if exist "%ProgramFiles%\\Ollama\\ollama.exe" set "OLLAMA_EXE=%ProgramFiles%\\Ollama\\ollama.exe"
)
if not defined OLLAMA_EXE (
  curl.exe -fSL --connect-timeout 20 --max-time 600 "https://ollama.com/download/OllamaSetup.exe" -o "%TEMP%\\OllamaSetup.exe"
  if exist "%TEMP%\\OllamaSetup.exe" (
    start /wait "" "%TEMP%\\OllamaSetup.exe" /VERYSILENT /NORESTART
    del /q "%TEMP%\\OllamaSetup.exe" >nul 2>nul
    timeout /t 3 /nobreak >nul
  )
  if exist "%LOCALAPPDATA%\\Programs\\Ollama\\ollama.exe" set "OLLAMA_EXE=%LOCALAPPDATA%\\Programs\\Ollama\\ollama.exe"
  if not defined OLLAMA_EXE if exist "%ProgramFiles%\\Ollama\\ollama.exe" set "OLLAMA_EXE=%ProgramFiles%\\Ollama\\ollama.exe"
)
if not defined OLLAMA_EXE (
  where ollama >nul 2>nul
  if not errorlevel 1 set "OLLAMA_EXE=ollama"
)
if not defined OLLAMA_EXE exit /b 0
tasklist /fi "imagename eq ollama.exe" 2>nul | findstr /i "ollama.exe" >nul
if errorlevel 1 (
  start "" /b "%OLLAMA_EXE%" serve
  timeout /t 3 /nobreak >nul
)
"%OLLAMA_EXE%" list 2>nul | findstr /i "llama3.2" >nul
if errorlevel 1 (
  "%OLLAMA_EXE%" pull llama3.2:1b
)
"%OLLAMA_EXE%" list 2>nul | findstr /i "nomic-embed-text" >nul
if errorlevel 1 (
  "%OLLAMA_EXE%" pull nomic-embed-text
)
exit /b 0
`));
    const contact = M.contact ? M.contact : "o fornecedor do software";
    fs.writeFileSync(path.join(stage, "REQUISITOS.txt"), crlf(`REQUISITOS DO SISTEMA E INTELIGÊNCIA ARTIFICIAL - ${name}

O ${name} possui dois modos de inteligência para melhor atender você:

1. MODO NUVEM (Recomendado):
   • Velocidade instantânea e respostas com raciocínio de ponta.
   • Funciona com excelente desempenho em QUALQUER computador com Windows 10 ou 11 (64-bit).
   • Não exige placa de vídeo nem processador avançado.

2. MODO OFFLINE / IA LOCAL:
   • O instalador pode configurar o motor de IA local (Ollama) com um modelo otimizado e leve (Llama 3.2), que funciona 100% offline.
   • REQUISITOS PARA RODAR LISO OFFLINE:
     - Processador: Intel Core i5 / AMD Ryzen 5 ou superior.
     - Memória RAM: Mínimo 8 GB (16 GB recomendado).
     - Espaço em Disco: 4 GB livres.
   • Em computadores com menos de 8 GB de RAM, prefira usar o Modo Nuvem para evitar lentidão.

3. MODELOS TURBINADOS (AVANÇADOS):
   • Na tela de configurações do aplicativo, você pode turbinar para modelos locais maiores (7B/14B) a qualquer momento com apenas 1 clique.
`));
    fs.writeFileSync(path.join(stage, "TERMOS.txt"), crlf(`TERMOS DE USO - ${name}

1. Licença. O ${name} é licenciado, não vendido. A assinatura dá direito de uso enquanto estiver ativa, no número de computadores do seu plano.
2. Período de teste. O teste grátis tem duração e limite de uso definidos pelo fornecedor. Depois dele, o uso depende de uma assinatura ativa.
3. Pagamento. As assinaturas são cobradas pelo Stripe. Cancelamentos e trocas de plano seguem as condições exibidas no momento da compra.
4. Seus dados. Tarefas, arquivos e memória ficam neste computador. Os pedidos à inteligência artificial passam pelos servidores do fornecedor e de seus parceiros de IA apenas para gerar a resposta.
5. Uso aceitável. É proibido usar o software para atividades ilegais, para enviar spam, para invadir sistemas ou para violar direitos de terceiros.
6. Agente autônomo. O agente pode abrir sites, criar arquivos e executar ações no computador conforme as permissões que você escolher. Revise o que ele faz em tarefas importantes.
7. Garantia. O software é fornecido "como está". O fornecedor não se responsabiliza por decisões tomadas apenas com base nas respostas da IA.
8. Proteção. É proibido copiar, revender, alterar ou tentar contornar a licença do software.
9. Suporte: ${contact}.

Ao aceitar, você concorda com estes termos.
`));
    const slug = name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "Central";
    const ico = hasLogo() ? path.join(app, "marca", "logo.ico") : "";
    const q = (x) => String(x).replace(/"/g, "");
    const imgs = ["grande-1.bmp", "grande-2.bmp", "pequena-1.bmp", "pequena-2.bmp"].map(f => path.join(stage, f));
    const hasImgs = () => imgs.every(f => fs.existsSync(f));
    const ver = /^\d+\.\d+\.\d+$/.test(version) ? version : "1.0.0";
    // Assinatura digital (opcional): se existir "assinar.cmd" na pasta do projeto, o instalador e o desinstalador
    // saem assinados. O certificado e a senha ficam só no assinar.cmd do dono (nunca neste código).
    const assinar = fs.existsSync(path.join(dir, "assinar.cmd")) ? path.join(dir, "assinar.cmd") : "";
    const kill = (app) => `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '${app}\\*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    const iss = () => `; Gerado pela Central de Agentes
#define Nome "${q(name)}"
[Setup]
AppId={{${crypto.createHash("md5").update(name).digest("hex").replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5").toUpperCase()}}
AppName={#Nome}
AppVersion=${ver}
AppVerName={#Nome} ${ver}
AppPublisher={#Nome}
AppCopyright=(c) ${new Date().getFullYear()} {#Nome}
VersionInfoVersion=${ver}.0
VersionInfoCompany={#Nome}
VersionInfoProductName={#Nome}
VersionInfoDescription=Instalador do {#Nome}
DefaultDirName={localappdata}\\Programs\\${slug}
DefaultGroupName={#Nome}
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
CloseApplications=no
InfoBeforeFile=${path.join(stage, "REQUISITOS.txt")}
LicenseFile=${path.join(stage, "TERMOS.txt")}
OutputDir=${BUILDS}
OutputBaseFilename=${slug}-instalador-${ver}
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
WizardSizePercent=110
UninstallDisplayName={#Nome}
${assinar ? "SignTool=assinar\nSignedUninstaller=yes" : ""}
${ico ? `SetupIconFile=${ico}\nUninstallDisplayIcon={app}\\marca\\logo.ico` : ""}
${hasImgs() ? `WizardImageFile=${imgs[0]},${imgs[1]}\nWizardSmallImageFile=${imgs[2]},${imgs[3]}\nWizardImageStretch=no` : ""}
[Languages]
Name: "pt"; MessagesFile: "compiler:Languages\\BrazilianPortuguese.isl"
[Messages]
pt.WelcomeLabel2=Este assistente vai instalar o [name] no seu computador.%n%nNão precisa configurar nada: depois de instalar, é só abrir e começar a usar.
pt.FinishedLabel=O [name] está pronto. Ele abre numa janela própria e continua trabalhando mesmo com a janela fechada.
[Tasks]
Name: "desktop"; Description: "Criar atalho na área de trabalho"
Name: "autostart"; Description: "Ligar junto com o Windows (o agente fica pronto para rotinas e mensagens)"
Name: "ollama"; Description: "Configurar IA Local Offline (Ollama + Llama 3.2 leve para rodar sem internet)"; Check: not ModoLoja
[Registry]
Root: HKCU; Subkey: "Software\\Google\\Chrome\\Extensions\\adkfapjngbpkfmmijfmjghgfcjkmjnpa"; ValueType: string; ValueName: "update_url"; ValueData: "https://clients2.google.com/service/update2/crx"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers"; ValueType: string; ValueName: "{app}\\runtime\\node.exe"; ValueData: "~ HIGHDPIAWARE"; Flags: uninsdeletevalue
[Files]
Source: "${app}\\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "${runtimeDir}\\*"; DestDir: "{app}\\runtime"; Excludes: "*.pdb,CHANGELOG.md,README.md,install_tools.bat"; Flags: recursesubdirs ignoreversion
[Icons]
Name: "{autoprograms}\\{#Nome}"; Filename: "{app}\\{#Nome}.exe"; WorkingDir: "{app}"${ico ? '; IconFilename: "{app}\\marca\\logo.ico"' : ""}
Name: "{autodesktop}\\{#Nome}"; Filename: "{app}\\{#Nome}.exe"; WorkingDir: "{app}"; Tasks: desktop${ico ? '; IconFilename: "{app}\\marca\\logo.ico"' : ""}
Name: "{userstartup}\\{#Nome}"; Filename: "{app}\\{#Nome}.exe"; Parameters: "/fundo"; WorkingDir: "{app}"; Tasks: autostart
[Run]
Filename: "{app}\\preparar-ollama.cmd"; Tasks: ollama; StatusMsg: "Configurando o motor de IA local offline (Ollama + Llama 3.2 leve)..."; Flags: runhidden
; Abre pela area de trabalho do Windows (explorer), e nao como filho do instalador: o instalador liga uma protecao
; contra atalhos de pasta que seria herdada pela Central e quebraria o plugin do WhatsApp.
Filename: "{win}\\explorer.exe"; Parameters: """{app}\\{#Nome}.exe"""; Description: "Abrir o {#Nome} agora"; Flags: postinstall nowait skipifsilent
Filename: "{win}\\explorer.exe"; Parameters: """{app}\\{#Nome}.exe"""; Flags: nowait; Check: WizardSilent and not ModoLoja
[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command ""${kill("{app}").replace(/\{ /g, "{{ ").replace(/"/g, '""')}"""; Flags: runhidden; RunOnceId: "Parar"
[UninstallDelete]
Type: filesandordirs; Name: "{app}\\motor"
Type: filesandordirs; Name: "{app}\\componentes"
Type: files; Name: "{app}\\registro.txt"
[Code]
// /LOJA: instalação feita pela Microsoft Store. Nada é baixado durante a instalação (sem o Ollama)
// e o programa não abre sozinho (a loja mostra o botão Abrir).
function ModoLoja(): Boolean;
var I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), '/LOJA') = 0 then Result := True;
end;
procedure PararApp();
var R: Integer;
begin
  Exec('powershell.exe', '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "' + 'Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like ''' + ExpandConstant('{app}') + '\\*'' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }' + '"', '', SW_HIDE, ewWaitUntilTerminated, R);
end;
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  PararApp();
  Result := '';
end;
`;
    const runtimeOk = fs.existsSync(path.join(runtimeDir, "node.exe"));
    return { stage, app, slug, ver, iss, imgs, runtimeOk, assinar, issFile: path.join(stage, "instalador.iss") };
  }
  // Telas do instalador com a sua logo e o seu nome (desenhadas pelo próprio Windows).
  function makeImages(st) {
    return new Promise((resolve) => {
      const ps = path.join(st.stage, "imagens.ps1");
      fs.writeFileSync(ps, `Add-Type -AssemblyName System.Drawing
$logo = $null
if (Test-Path $env:CDA_LOGO) { $logo = [System.Drawing.Image]::FromFile($env:CDA_LOGO) }
$name = $env:CDA_NAME
function Fazer($w, $h, $out, $grande) {
  $b = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($b)
  $g.SmoothingMode = 'AntiAlias'; $g.InterpolationMode = 'HighQualityBicubic'; $g.TextRenderingHint = 'AntiAliasGridFit'
  if ($grande) {
    $r = New-Object System.Drawing.Rectangle 0, 0, $w, $h
    $br = New-Object System.Drawing.Drawing2D.LinearGradientBrush($r, [System.Drawing.Color]::FromArgb(36, 92, 72), [System.Drawing.Color]::FromArgb(12, 34, 27), 90)
    $g.FillRectangle($br, $r)
    $s = [int]($w * 0.5)
    if ($logo) { $g.DrawImage($logo, [int](($w - $s) / 2), [int]($h * 0.24), $s, $s) }
    $f = New-Object System.Drawing.Font('Segoe UI', [single]($w * 0.083), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    $sf = New-Object System.Drawing.StringFormat; $sf.Alignment = 'Center'
    $box = New-Object System.Drawing.RectangleF 0, ([single]($h * 0.24 + $s + $h * 0.05)), $w, ([single]($h * 0.3))
    $g.DrawString($name, $f, [System.Drawing.Brushes]::White, $box, $sf)
  } else {
    $g.Clear([System.Drawing.Color]::White)
    $s = [int]($h * 0.84)
    if ($logo) { $g.DrawImage($logo, [int](($w - $s) / 2), [int](($h - $s) / 2), $s, $s) }
  }
  $b.Save($out, [System.Drawing.Imaging.ImageFormat]::Bmp)
  $g.Dispose(); $b.Dispose()
}
Fazer 164 314 $env:CDA_O1 $true
Fazer 410 797 $env:CDA_O2 $true
Fazer 55 55 $env:CDA_O3 $false
Fazer 138 140 $env:CDA_O4 $false
`);
      const logo = hasLogo() ? logoPng() : path.join(dir, "marca", "logo.png");
      execFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps], { timeout: 60000, windowsHide: true, env: { ...process.env, CDA_LOGO: logo, CDA_NAME: M.appName, CDA_O1: st.imgs[0], CDA_O2: st.imgs[1], CDA_O3: st.imgs[2], CDA_O4: st.imgs[3] } }, () => resolve());
    });
  }
  function build(token) { requireAdmin(token); return buildNow(); }
  // Gera direto (usado pelo configurar-tudo.cmd no PC do dono, sem passar pela tela).
  function buildNow() {
    if (!isOwner()) throw new Error("Esta é a versão de cliente.");
    if (process.platform !== "win32") throw new Error("O instalador do Windows é gerado num PC com Windows.");
    if (B.state === "building") return buildStatus();
    const iscc = findIscc();
    if (!iscc) {
      B.state = "installing"; B.detail = "Instalando o Inno Setup (gerador de instaladores)…";
      exec("winget install -e --id JRSoftware.InnoSetup --accept-source-agreements --accept-package-agreements", { timeout: 600000, windowsHide: true }, (err) => {
        if (err || !findIscc()) { B.state = "error"; B.detail = "Não consegui instalar o Inno Setup. Baixe em jrsoftware.org e tente de novo."; return; }
        B.state = "off"; B.detail = "Inno Setup instalado. Clique em Gerar de novo.";
      });
      return buildStatus();
    }
    B.state = "building"; B.detail = "Montando a versão de cliente…"; B.log = "";
    let st;
    try { st = stageClient(); } catch (e) { B.state = "error"; B.detail = "Não consegui montar: " + e.message; return buildStatus(); }
    if (!st.runtimeOk) { B.state = "error"; B.detail = "Não achei o Node.js deste computador para embutir no instalador."; return buildStatus(); }
    B.detail = "Desenhando as telas do instalador com a sua marca…";
    makeImages(st).then(() => {
      fs.writeFileSync(st.issFile, "﻿" + st.iss().replace(/\r?\n/g, "\r\n"));
      B.detail = "Compilando o instalador (leva 1 a 3 minutos)…";
      // Com assinar.cmd: assina os .exe do programa antes de empacotar, e o Inno assina instalador/desinstalador.
      if (st.assinar) {
        for (const f of fs.readdirSync(st.app).filter(x => /\.exe$/i.test(x))) {
          const a = spawnSync("cmd.exe", ["/c", st.assinar, path.join(st.app, f)], { windowsHide: true, timeout: 180000, encoding: "utf8" });
          if (a.status !== 0) { B.state = "error"; B.detail = "A assinatura digital de " + f + " falhou (confira o assinar.cmd)."; B.log = String(a.stdout || "") + String(a.stderr || ""); return; }
        }
      }
      const argsIscc = ["/Qp", ...(st.assinar ? [`/Sassinar=cmd.exe /c $q${st.assinar}$q $f`] : []), st.issFile];
      execFile(iscc, argsIscc, { timeout: 45 * 60000, windowsHide: true, maxBuffer: 8 * 1048576 }, (err, out, er) => {
        B.log = (String(out || "") + String(er || "")).slice(-3000);
        const file = path.join(BUILDS, `${st.slug}-instalador-${st.ver}.exe`);
        if (err || !fs.existsSync(file)) { B.state = "error"; B.detail = "A compilação falhou. Veja o registro."; log("Instalador: falhou"); return; }
        B.state = "done"; B.file = file; B.detail = `Pronto: ${path.basename(file)} (${Math.round(fs.statSync(file).size / 1048576 * 10) / 10} MB)`; log("Instalador gerado: " + file);
      });
    });
    return buildStatus();
  }
  // ---- Pacote da nuvem: app de cliente em Docker + portal de login + proxy HTTPS ----
  function buildCloud(token) { requireAdmin(token); return buildCloudNow(); }
  function buildCloudNow() {
    if (!isOwner()) throw new Error("Esta é a versão de cliente.");
    const st = stageClient();
    const out = path.join(BUILDS, "nuvem");
    fs.rmSync(out, { recursive: true, force: true });
    const appDir = path.join(out, "app"); fs.mkdirSync(appDir, { recursive: true });
    for (const f of fs.readdirSync(st.app)) if (!["abrir.vbs", "servico.cmd", "LEIA-ME.txt"].includes(f)) fs.cpSync(path.join(st.app, f), path.join(appDir, f), { recursive: true });
    const portalSrc = path.join(dir, "portal", "portal.mjs");
    if (!fs.existsSync(portalSrc)) throw new Error("Falta a pasta portal na sua Central.");
    const portalDir = path.join(out, "portal"); fs.mkdirSync(portalDir, { recursive: true });
    fs.copyFileSync(portalSrc, path.join(portalDir, "portal.mjs"));
    const logo = hasLogo() ? logoPng() : path.join(dir, "marca", "logo.png");
    if (fs.existsSync(logo)) fs.copyFileSync(logo, path.join(portalDir, "logo.png"));
    const lf = (t) => t.replace(/\r\n/g, "\n");
    const w = (rel, t, mode) => { const p = path.join(out, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, lf(t)); if (mode) fs.chmodSync(p, mode); };
    const name = M.appName.replace(/["\n\r]/g, "");
    w("app/Dockerfile", `# Computador na nuvem de cada cliente: o agente da Central, com navegador e Python.
FROM node:24-bookworm-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \\
      chromium fonts-liberation fonts-noto-color-emoji fonts-dejavu-core ca-certificates python3 python3-pip git curl \\
    && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 10001 app && mkdir -p /dados && chown app:app /dados
WORKDIR /app
COPY . /app
# componentes da Central (WhatsApp, voz, QR) para Linux
RUN cd /app/componentes && rm -rf node_modules && npm install --omit=dev --no-fund --no-audit --ignore-scripts && npm cache clean --force
ENV CDA_NUVEM=1 CDA_DATA=/dados CDA_HOST=0.0.0.0 PORT=4173 NO_OPEN=1 \\
    CDA_CHROME=/usr/bin/chromium NODE_ENV=production
USER app
VOLUME /dados
EXPOSE 4173
# 75 = a própria aplicação pediu para reiniciar
CMD ["sh", "-c", "while true; do node servidor.mjs; c=$?; [ $c -eq 75 ] || exit $c; done"]
`);
    w("app/.dockerignore", "Dockerfile\n.dockerignore\n");
    w("portal/Dockerfile", `FROM node:24-bookworm-slim
WORKDIR /portal
COPY portal.mjs logo.png* /portal/
ENV NODE_ENV=production DATA_DIR=/dados PORT=8080
VOLUME /dados
EXPOSE 8080
CMD ["node", "--disable-warning=ExperimentalWarning", "portal.mjs"]
`);
    w("docker-compose.yml", `# Sobe o portal (login) e o HTTPS automático. Os computadores dos clientes são criados pelo portal sob demanda.
services:
  portal:
    build: ./portal
    env_file: .env
    environment:
      DRIVER: docker
      NETWORK: cda
      IMAGE: cda-app:latest
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
      - portal-dados:/dados
    networks: [cda]
    restart: unless-stopped
  https:
    image: caddy:2
    env_file: .env
    ports: ["80:80", "443:443"]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-dados:/data
    networks: [cda]
    restart: unless-stopped
volumes:
  portal-dados:
  caddy-dados:
networks:
  cda:
    name: cda
`);
    w("Caddyfile", `{$DOMINIO} {
\tencode gzip
\treverse_proxy portal:8080 {
\t\tflush_interval -1
\t}
}
`);
    w(".env.exemplo", `# Copie para .env (o instalar.sh faz isso e gera os segredos sozinho)
DOMINIO=app.seudominio.com.br
APP_NAME=${name}
PORTAL_SECRET=
SESSION_SECRET=
ADMIN_TOKEN=
CADASTRO=aberto
IDLE_MIN=30
MEMORIA_MB=1536
CPUS=1
MAX_POR_SERVIDOR=6
# Mais servidores (rede privada): HOSTS=[{"nome":"s1","docker":"unix:///var/run/docker.sock","max":6},{"nome":"s2","docker":"http://10.0.0.2:2375","ip":"10.0.0.2","max":8}]
`);
    w("instalar.sh", `#!/usr/bin/env bash
# Instala a versão na nuvem num servidor Ubuntu/Debian novo (ex.: VPS da Hostinger). Pode rodar de novo sem problema.
# Uso:  sudo bash instalar.sh app.seudominio.com.br
set -euo pipefail
DOMINIO="\${1:-}"
[ -n "$DOMINIO" ] || { echo "Uso: sudo bash instalar.sh app.seudominio.com.br"; exit 1; }
[ "$(id -u)" = "0" ] || { echo "Rode com sudo."; exit 1; }
cd "$(dirname "$0")"
export DEBIAN_FRONTEND=noninteractive
echo "== 1/7 Sistema (fuso, atualizações de segurança automáticas)"
timedatectl set-timezone America/Sao_Paulo 2>/dev/null || true
apt-get update -qq && apt-get install -y -qq curl openssl ufw unattended-upgrades dnsutils >/dev/null
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true
echo "== 2/7 Memória extra (swap) para aguentar picos"
if ! swapon --show | grep -q .; then
  TAM=$(( $(free -g | awk '/Mem:/{print $2}') >= 8 ? 4 : 2 ))G
  fallocate -l "$TAM" /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
echo "== 3/7 Firewall (só SSH, HTTP e HTTPS)"
if [ -f /etc/iptables/rules.v4 ] && grep -q REJECT /etc/iptables/rules.v4; then
  # imagens da Oracle Cloud já vêm com regras próprias (iptables): só libera 80 e 443 antes do bloqueio
  for P in 80 443; do iptables -C INPUT -p tcp -m state --state NEW --dport $P -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp -m state --state NEW --dport $P -j ACCEPT; done
  command -v netfilter-persistent >/dev/null && netfilter-persistent save >/dev/null 2>&1 || iptables-save > /etc/iptables/rules.v4
  echo "   (Oracle Cloud: lembre de liberar 80 e 443 também na Security List da rede no painel da Oracle)"
else
  ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw --force enable >/dev/null
fi
echo "== 4/7 Docker"
if ! command -v docker >/dev/null; then curl -fsSL https://get.docker.com | sh >/dev/null; fi
mkdir -p /etc/docker
[ -f /etc/docker/daemon.json ] || echo '{"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"3"}}' > /etc/docker/daemon.json
systemctl enable --now docker >/dev/null 2>&1; systemctl restart docker
echo "== 5/7 Configuração (.env com segredos novos)"
if [ ! -f .env ]; then
  cp .env.exemplo .env
  sed -i "s|^PORTAL_SECRET=.*|PORTAL_SECRET=$(openssl rand -hex 32)|" .env
  sed -i "s|^SESSION_SECRET=.*|SESSION_SECRET=$(openssl rand -hex 32)|" .env
  sed -i "s|^ADMIN_TOKEN=.*|ADMIN_TOKEN=$(openssl rand -hex 16)|" .env
  # quantos clientes ao mesmo tempo cabem na memória deste servidor (~1,6 GB cada, 1 GB para o sistema)
  MEM=$(free -m | awk '/Mem:/{print $2}'); MAX=$(( (MEM - 1024) / 1600 )); [ "$MAX" -lt 1 ] && MAX=1
  sed -i "s|^MAX_POR_SERVIDOR=.*|MAX_POR_SERVIDOR=$MAX|" .env
fi
sed -i "s|^DOMINIO=.*|DOMINIO=$DOMINIO|" .env
echo "== 6/7 Conferindo se o domínio já aponta para este servidor (para o HTTPS automático)"
IP=$(curl -fsS4 https://api.ipify.org || hostname -I | awk '{print $1}')
for t in $(seq 1 30); do
  R=$(dig +short A "$DOMINIO" @1.1.1.1 | tail -n1)
  [ "$R" = "$IP" ] && { echo "   ok: $DOMINIO -> $IP"; break; }
  [ "$t" = 1 ] && echo "   $DOMINIO ainda aponta para '\${R:-nada}'. Precisa apontar para $IP (registro A). Esperando até 15 min…"
  sleep 30
done
echo "== 7/7 Montando e ligando (alguns minutos na primeira vez)"
docker build -q -t cda-app:latest ./app >/dev/null
docker compose up -d --build
for t in $(seq 1 40); do curl -fsS -o /dev/null "https://$DOMINIO" 2>/dev/null && break; sleep 6; done
echo
if curl -fsS -o /dev/null "https://$DOMINIO" 2>/dev/null; then echo "PRONTO: https://$DOMINIO"; else echo "Ligado, mas o HTTPS ainda não respondeu (confira o DNS e rode: docker compose logs https)"; fi
echo "Painel de clientes: https://$DOMINIO/portal/admin  (senha: ADMIN_TOKEN no arquivo $(pwd)/.env)"
echo "Clientes ao mesmo tempo neste servidor: $(grep ^MAX_POR_SERVIDOR .env | cut -d= -f2)"
`, 0o755);
    w("diagnostico.sh", `#!/usr/bin/env bash
# Mostra a saúde do servidor da nuvem (sem segredos).
cd "$(dirname "$0")"
echo "Domínio: $(grep ^DOMINIO .env | cut -d= -f2)"; echo "Memória:"; free -h | sed -n 1,3p; echo "Disco:"; df -h / | tail -1
echo "Contêineres:"; docker ps --format '  {{.Names}}  {{.Status}}' ; echo "Clientes ligados: $(docker ps -q --filter label=cda=1 | wc -l)"
echo "Últimas linhas do portal:"; docker compose logs --tail 15 portal 2>/dev/null | sed 's/^/  /'
`, 0o755);
    w("atualizar.sh", `#!/usr/bin/env bash
# Depois de copiar um pacote novo por cima: reconstrói e troca os computadores dos clientes (os dados ficam).
set -euo pipefail
cd "$(dirname "$0")"
docker build -t cda-app:latest ./app
docker compose up -d --build
docker ps -aq --filter label=cda=1 | xargs -r docker rm -f
echo "Atualizado. Cada cliente ganha a versão nova no próximo acesso."
`, 0o755);
    w("LEIA-ME-NUVEM.txt", `${name} NA NUVEM
==============================================

Cada cliente cria a conta no seu site, entra pelo navegador ou celular e ganha um
"computador na nuvem" só dele: o agente completo, com navegador, arquivos, habilidades e memória.
O computador liga quando ele entra e desliga sozinho depois de ${30} minutos parado (os dados ficam guardados).

O que você precisa
- Um servidor Linux (Ubuntu 22.04 ou 24.04), com pelo menos 4 GB de memória (8 GB recomendado).
  Cada cliente ativo usa cerca de 1,5 GB; um servidor de 8 GB atende uns 5 ao mesmo tempo.
- Um domínio ou subdomínio apontando para o IP do servidor (ex.: app.seudominio.com.br).

Instalar (uma vez)
1. Copie esta pasta "nuvem" para o servidor (ex.: com o WinSCP para /opt/nuvem).
2. No servidor:  cd /opt/nuvem && sudo bash instalar.sh app.seudominio.com.br
   (prepara tudo sozinho: fuso, atualizações de segurança, memória extra, firewall, Docker,
    segredos, quantos clientes cabem, espera o domínio apontar e liga com HTTPS)
3. Abra https://app.seudominio.com.br  -> tela de login com a sua marca. O HTTPS é automático.
4. Saúde do servidor a qualquer momento:  sudo bash diagnostico.sh

Oracle Cloud (grátis, servidor ARM)
- Crie a conta "Free Tier" (região São Paulo ou Vinhedo). Para não perder a máquina por "ociosidade",
  vale passar a conta para "Pay As You Go": continua grátis dentro dos limites gratuitos.
- Crie a instância: imagem Ubuntu 24.04, forma VM.Standard.A1.Flex (até 2 OCPUs e 12 GB no grátis),
  com a sua chave SSH pública. Se disser "sem capacidade", tente de novo mais tarde.
- Na rede (VCN → Security List), libere entrada TCP 80 e 443. O instalar.sh libera no servidor sozinho.

Hostinger (VPS KVM)
- Contrate um VPS (KVM 1 para uso próprio; KVM 2 ou maior para clientes), datacenter no Brasil, sistema Ubuntu 24.04.
- No painel da Hostinger, em DNS do seu domínio, crie um registro A: app -> IP do VPS.
- A hospedagem de sites comum (compartilhada) NÃO serve: precisa ser VPS.

Cobrança, licença e IAs
- Usam o mesmo servidor de licenças da Cloudflare da versão PC. Nada muda no Stripe.
- No teste grátis e na assinatura, a licença fica presa à conta do cliente (não ao computador).

Crescer (escala)
- Mais memória no mesmo servidor: aumente MAX_POR_SERVIDOR no .env.
- Mais servidores: instale o Docker no servidor novo, deixe a API do Docker acessível só pela rede
  privada (ex.: 10.0.0.2:2375) e acrescente-o em HOSTS no .env. O portal distribui os clientes
  pelo servidor com mais vaga.
- Clientes com rotinas ou canais 24 h: marque "sempre ligado" no painel /portal/admin.

Atualizar a versão
- Gere o pacote de novo na sua Central, copie por cima e rode:  sudo bash atualizar.sh

Segurança
- Cada cliente roda isolado (container sem privilégios, sem acesso ao servidor nem aos outros).
- Os computadores só aceitam conexões do portal (segredo PORTAL_SECRET); ninguém acessa direto.
- As chaves das IAs continuam só no servidor de licenças; não vão para o servidor nem para os clientes.
- Senhas guardadas com scrypt; login com limite de tentativas; HTTPS obrigatório.
`);
    return { ok: true, folder: out, detail: `Pacote da nuvem pronto em: ${out}` };
  }
  // Avisos antes de gerar: o que falta para o cliente conseguir usar.
  function buildCheck() {
    const faltas = [];
    if (!M.license.server) faltas.push("o endereço do servidor de licenças (sem ele a IA não funciona no cliente)");
    if (!M.license.publicKey) faltas.push("as chaves de assinatura");
    if (!M.plans.some(p => p.link)) faltas.push("o link do Stripe de pelo menos um plano");
    return faltas;
  }
  const buildStatus = () => ({ faltas: buildCheck(), state: B.state, detail: B.detail, file: B.file, folder: BUILDS, log: B.log, hasIscc: process.platform === "win32" ? !!findIscc() : false });
  function openBuilds(sub = "") { const D2 = sub ? path.join(BUILDS, sub) : BUILDS; fs.mkdirSync(D2, { recursive: true }); const c = process.platform === "win32" ? `explorer "${D2}"` : process.platform === "darwin" ? `open "${D2}"` : `xdg-open "${D2}"`; exec(c, () => {}); }

  function pub(admin = false) {
    return {
      edition: M.edition, owner: isOwner(), appName: M.appName, hasLogo: hasLogo(), logoV: M.logoV || 0,
      plans: M.plans.map(p => ({ ...p })), hiddenSections: [], clientHidden: M.hiddenSections, contact: M.contact,
      license: { ...licenseState(), server: !!M.license.server, ...(admin || isOwner() ? { serverUrl: M.license.server, hasPublicKey: !!M.license.publicKey, trialDays: M.license.trialDays, requiredForClients: M.license.required } : {}) },
      clientFeatures: feats(), hasPin: !!cfg.admin?.pin, machineId: cfg.machineId, tiers: tiers(), cloud: !!cloud(),
    };
  }

  return { buildNow, buildCloudNow, buildCloud, clientFeatures: () => (isOwner() ? ALL_FEATS : feats()), clientFixed: () => null, stageClient, pub, setBrand, unlock, setAdmin, genKeys, activate, enroll, claim, cloud, tiers, licenseState, fetchQuota, updateQuota, build, buildStatus, openBuilds, logoFile: () => (hasLogo() ? logoPng() : ""), appName: () => M.appName, licenseServer: () => M.license.server || "", supportBearer: () => (cfg.machineId ? `${(cfg.license && cfg.license.key) || "trial"}:${cfg.machineId}` : ""), isOwner, requireAdmin };
}
