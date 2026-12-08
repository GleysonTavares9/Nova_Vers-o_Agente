// Central de Agentes — CONECTORES POR ENDEREÇO (Notion, ClickUp, Canva, Stripe…), sem o agente anterior.
// 1) Login: OAuth com PKCE e cadastro automático do aplicativo no serviço (padrão MCP); o navegador volta para a Central.
// 2) Uso: cliente MCP por HTTP (streamable-http) e pelo modo antigo (SSE), com renovação automática do acesso.
// Os acessos ficam guardados criptografados pelo Windows (só este usuário deste PC abre).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";

const VERSAO_MCP = "2025-06-18";
const b64url = (b) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

function dpapi(modo, texto) {
  return new Promise((ok, falha) => {
    if (process.platform !== "win32") return ok(texto); // fora do Windows (testes): sem criptografia
    const ps = modo === "proteger"
      ? "Add-Type -AssemblyName System.Security;$b=[Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd());[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))"
      : "Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'))";
    const c = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true, timeout: 30000, maxBuffer: 20 * 1024 * 1024 }, (e, out) => e ? falha(e) : ok(String(out).trim()));
    c.stdin.end(texto);
  });
}

export function criarConectoresRemotos({ DATA, porta, nomeApp = () => "Central de Agentes", retornoPublico = () => "", log = () => {} }) {
  const DIR = path.join(DATA, "dados", "conectores");
  const ARQ = path.join(DIR, "acessos.dpapi");
  fs.mkdirSync(DIR, { recursive: true });
  const RETORNO = `http://127.0.0.1:${porta}/conector-retorno`;
  let acessos = null; // { [id]: { url, cliente:{client_id, client_secret}, as:{token_endpoint,...}, token:{access_token, refresh_token, expira} } }
  const logins = new Map(); // id -> { inicio, fim, ok, erro, url, state, verificador, ... }
  const sessoes = new Map(); // id -> { sessao (mcp-session-id), ferramentas, sse }

  async function carregar() {
    if (acessos) return acessos;
    try { acessos = JSON.parse(await dpapi("abrir", fs.readFileSync(ARQ, "utf8"))); } catch { acessos = {}; }
    return acessos;
  }
  async function salvar() {
    const tmp = ARQ + ".tmp"; fs.writeFileSync(tmp, await dpapi("proteger", JSON.stringify(acessos || {}))); fs.renameSync(tmp, ARQ);
  }

  async function obterJson(url, opcoes = {}) {
    const r = await fetch(url, { ...opcoes, headers: { accept: "application/json", ...(opcoes.headers || {}) }, signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => null);
    return { r, j };
  }
  // Descobre onde fazer o login (metadados do recurso protegido → servidor de autorização).
  async function descobrir(urlServidor) {
    const u = new URL(urlServidor);
    let asUrl = "";
    // 1) o próprio servidor diz, ao recusar sem acesso
    try {
      const r = await fetch(urlServidor, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: VERSAO_MCP, capabilities: {}, clientInfo: { name: "central", version: "1.0.0" } } }), signal: AbortSignal.timeout(20000) });
      const www = r.headers.get("www-authenticate") || "";
      const m = /resource_metadata="([^"]+)"/i.exec(www);
      if (m) { const { j } = await obterJson(m[1]); asUrl = j?.authorization_servers?.[0] || ""; }
    } catch {}
    // 2) endereços conhecidos dos metadados do recurso
    if (!asUrl) for (const c of [`${u.origin}/.well-known/oauth-protected-resource${u.pathname.replace(/\/$/, "")}`, `${u.origin}/.well-known/oauth-protected-resource`]) {
      try { const { r, j } = await obterJson(c); if (r.ok && j?.authorization_servers?.[0]) { asUrl = j.authorization_servers[0]; break; } } catch {}
    }
    if (!asUrl) asUrl = u.origin;
    const a = new URL(asUrl); const p = a.pathname.replace(/\/$/, "");
    const cands = p && p !== "" ? [`${a.origin}/.well-known/oauth-authorization-server${p}`, `${a.origin}/.well-known/openid-configuration${p}`, `${a.origin}${p}/.well-known/openid-configuration`, `${a.origin}/.well-known/oauth-authorization-server`] : [`${a.origin}/.well-known/oauth-authorization-server`, `${a.origin}/.well-known/openid-configuration`];
    for (const c of cands) { try { const { r, j } = await obterJson(c); if (r.ok && j?.authorization_endpoint && j?.token_endpoint) return j; } catch {} }
    // 3) último recurso: caminhos padrão
    return { authorization_endpoint: `${a.origin}/authorize`, token_endpoint: `${a.origin}/token`, registration_endpoint: `${a.origin}/register`, adivinhado: true };
  }

  // remoto = o dono está conectando pelo celular/outro lugar: o serviço devolve para o endereço público da Central.
  async function iniciarLogin(id, def, { remoto = false } = {}) {
    if (!def?.url) return { ok: false, error: "Esse conector não tem endereço." };
    const pub = (() => { try { const u = String(retornoPublico() || "").replace(/\/+$/, ""); return /^https:\/\//.test(u) ? u + "/conector-retorno" : ""; } catch { return ""; } })();
    const RET = remoto && pub ? pub : RETORNO;
    const RETORNOS = pub ? [RETORNO, pub] : [RETORNO];
    const st = { inicio: Date.now(), fim: false, ok: false, erro: "", url: "" };
    logins.set(id, st);
    try {
      const as = await descobrir(def.url);
      const ac = await carregar();
      let cliente = ac[id]?.cliente && ac[id]?.as?.token_endpoint === as.token_endpoint && (ac[id]?.retornos || [ac[id]?.retorno]).includes(RET) ? ac[id].cliente : null;
      if (!cliente) {
        if (!as.registration_endpoint) throw new Error("Esse serviço não permite conectar aplicativos automaticamente.");
        const { r, j } = await obterJson(as.registration_endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: nomeApp(), redirect_uris: RETORNOS, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }) });
        if (!r.ok || !j?.client_id) throw new Error(as.adivinhado || r.status >= 500 ? "O serviço não respondeu agora (pode estar fora do ar). Tente de novo mais tarde." : r.status === 401 || r.status === 403 || r.status === 404 ? "Esse serviço ainda não aceita conectar aplicativos novos automaticamente." : "O serviço recusou o cadastro da Central (" + r.status + ").");
        cliente = { client_id: j.client_id, ...(j.client_secret ? { client_secret: j.client_secret } : {}) };
      }
      const verificador = b64url(crypto.randomBytes(32));
      const desafio = b64url(crypto.createHash("sha256").update(verificador).digest());
      const state = b64url(crypto.randomBytes(16));
      const q = new URLSearchParams({ response_type: "code", client_id: cliente.client_id, redirect_uri: RET, code_challenge: desafio, code_challenge_method: "S256", state, resource: def.url });
      const escopos = def.escopos || "";
      if (escopos) q.set("scope", escopos);
      Object.assign(st, { retorno: RET, retornos: RETORNOS, url: as.authorization_endpoint + (as.authorization_endpoint.includes("?") ? "&" : "?") + q.toString(), state, verificador, cliente, as, def });
      // expira em 10 min sem aprovação
      setTimeout(() => { if (!st.fim) { st.fim = true; st.erro = "O tempo para aprovar acabou. Tente de novo."; } }, 10 * 60000).unref?.();
      return { ok: true, url: st.url };
    } catch (e) { st.fim = true; st.erro = e.message; return { ok: false, error: e.message }; }
  }

  async function trocarCodigo(id, st, code) {
    const corpo = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: st.retorno || RETORNO, client_id: st.cliente.client_id, code_verifier: st.verificador, resource: st.def.url });
    if (st.cliente.client_secret) corpo.set("client_secret", st.cliente.client_secret);
    const { r, j } = await obterJson(st.as.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: corpo.toString() });
    if (!r.ok || !j?.access_token) throw new Error("O serviço não liberou o acesso (" + (j?.error_description || j?.error || r.status) + ").");
    const ac = await carregar();
    ac[id] = { url: st.def.url, retorno: st.retorno || RETORNO, retornos: st.retornos || [RETORNO], cliente: st.cliente, as: { token_endpoint: st.as.token_endpoint }, token: { access_token: j.access_token, refresh_token: j.refresh_token || ac[id]?.token?.refresh_token || "", expira: j.expires_in ? Date.now() + Number(j.expires_in) * 1000 : 0 } };
    await salvar(); sessoes.delete(id);
    st.fim = true; st.ok = true; st.erro = "";
    log("conector " + id + ": conectado");
  }
  // O navegador voltou para a Central com o código.
  async function retorno(params) {
    const state = params.get("state") || ""; const code = params.get("code") || "";
    const ent = [...logins.entries()].find(([, s]) => s.state && s.state === state && !s.fim);
    if (!ent) return { ok: false, erro: "Pedido de login não encontrado ou já usado. Volte para a Central e tente de novo." };
    const [id, st] = ent;
    if (params.get("error")) { st.fim = true; st.erro = params.get("error_description") || "Acesso negado no serviço."; return { ok: false, erro: st.erro }; }
    try { await trocarCodigo(id, st, code); return { ok: true, id }; } catch (e) { st.fim = true; st.erro = e.message; return { ok: false, erro: e.message }; }
  }
  // Aprovou em outro aparelho: o dono cola o endereço final (com o código).
  async function concluirComCodigo(id, code) {
    const st = logins.get(id); if (!st?.verificador) throw new Error("Comece o login de novo pela Central.");
    await trocarCodigo(id, st, code);
  }
  async function sair(id) { const ac = await carregar(); delete ac[id]; await salvar(); sessoes.delete(id); logins.delete(id); }

  async function tokenValido(id) {
    const ac = await carregar(); const a = ac[id]; if (!a?.token?.access_token) return "";
    if (a.token.expira && Date.now() > a.token.expira - 60000 && a.token.refresh_token) {
      const corpo = new URLSearchParams({ grant_type: "refresh_token", refresh_token: a.token.refresh_token, client_id: a.cliente.client_id, resource: a.url });
      if (a.cliente.client_secret) corpo.set("client_secret", a.cliente.client_secret);
      try {
        const { r, j } = await obterJson(a.as.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: corpo.toString() });
        if (r.ok && j?.access_token) { a.token = { access_token: j.access_token, refresh_token: j.refresh_token || a.token.refresh_token, expira: j.expires_in ? Date.now() + Number(j.expires_in) * 1000 : 0 }; await salvar(); }
        else log("conector " + id + ": não consegui renovar o acesso (" + r.status + ")");
      } catch (e) { log("conector " + id + ": renovação falhou: " + e.message); }
    }
    return a.token.access_token;
  }

  // ---------- cliente MCP por HTTP ----------
  async function lerSse(r, idEsperado) {
    const dec = new TextDecoder(); let buf = "";
    for await (const parte of r.body) {
      buf += dec.decode(parte, { stream: true }).replace(/\r\n?/g, "\n"); let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const bloco = buf.slice(0, i); buf = buf.slice(i + 2);
        const dados = bloco.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
        if (!dados) continue; let m; try { m = JSON.parse(dados); } catch { continue; }
        if (m.id === idEsperado && (m.result !== undefined || m.error)) return m; // sair do laço já fecha a resposta
      }
    }
    // último bloco sem linha em branco no fim
    const dados = buf.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
    if (dados) { try { const m = JSON.parse(dados); if (m.id === idEsperado) return m; } catch {} }
    throw new Error("o serviço fechou a resposta sem responder");
  }
  let seq = 1;
  async function rpc(id, def, method, params, { notificacao = false, ms = 60000 } = {}) {
    const s = sessoes.get(id) || {};
    const tentar = async (renovado) => {
      const token = await tokenValido(id);
      const msgId = seq++;
      const corpo = notificacao ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id: msgId, method, params };
      const r = await fetch(def.url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": VERSAO_MCP, ...(token ? { authorization: "Bearer " + token } : {}), ...(s.sessao ? { "mcp-session-id": s.sessao } : {}), ...(def.headers || {}) }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(ms) });
      if (r.status === 401 && !renovado) { const ac = await carregar(); if (ac[id]?.token) ac[id].token.expira = 1; return tentar(true); }
      if (r.status === 401) throw new Error("Esse conector precisa de um novo login (Conectores → Entrar).");
      if (r.status === 404 && s.sessao && method !== "initialize") { sessoes.delete(id); throw Object.assign(new Error("sessão expirada"), { refazer: true }); }
      const sid = r.headers.get("mcp-session-id"); if (sid) { s.sessao = sid; sessoes.set(id, s); }
      if (notificacao) { try { await r.body?.cancel?.().catch(() => {}); } catch {} return null; }
      if (!r.ok) { const t = await r.text().catch(() => ""); throw new Error("o serviço respondeu " + r.status + (t ? ": " + t.slice(0, 200) : "")); }
      const m = /event-stream/i.test(r.headers.get("content-type") || "") ? await lerSse(r, msgId) : await r.json();
      if (m.error) throw new Error(m.error.message || "erro do serviço");
      return m.result;
    };
    return tentar(false);
  }
  async function abrirSessao(id, def) {
    const s = sessoes.get(id); if (s?.pronta) return s;
    sessoes.set(id, {});
    await rpc(id, def, "initialize", { protocolVersion: VERSAO_MCP, capabilities: {}, clientInfo: { name: "central-motor", version: "1.0.0" } }, { ms: 30000 });
    await rpc(id, def, "notifications/initialized", {}, { notificacao: true }).catch(() => {});
    const r = await rpc(id, def, "tools/list", {}, { ms: 30000 });
    const n = sessoes.get(id) || {}; n.pronta = true; n.ferramentas = (r?.tools || []).slice(0, 60); sessoes.set(id, n);
    return n;
  }
  async function ferramentas(id, def) {
    if (def?.transport === "sse") return (await sse(id, def)).ferramentas;
    return (await abrirSessao(id, def)).ferramentas;
  }
  async function chamar(id, def, nome, args) {
    if (def?.transport === "sse") { const s = await sse(id, def); return s.chamar("tools/call", { name: nome, arguments: args || {} }); }
    for (let i = 0; i < 2; i++) {
      await abrirSessao(id, def);
      try { return await rpc(id, def, "tools/call", { name: nome, arguments: args || {} }, { ms: 120000 }); }
      catch (e) { if (!e.refazer || i) throw e; }
    }
  }

  // ---------- modo antigo (SSE): GET mantém o canal aberto; as respostas chegam por ele ----------
  async function sse(id, def) {
    const atual = sessoes.get(id); if (atual?.sse && !atual.fechado) return atual;
    const token = await tokenValido(id);
    const ctrl = new AbortController();
    const r = await fetch(def.url, { headers: { accept: "text/event-stream", ...(token ? { authorization: "Bearer " + token } : {}) }, signal: ctrl.signal });
    if (r.status === 401) throw new Error("Esse conector precisa de um novo login (Conectores → Entrar).");
    if (!r.ok) throw new Error("o serviço respondeu " + r.status);
    const s = { sse: true, pend: new Map(), fechado: false, postUrl: "", ctrl };
    let pronto; const temEndpoint = new Promise((ok) => (pronto = ok));
    (async () => {
      const dec = new TextDecoder(); let buf = "";
      try {
        for await (const parte of r.body) {
          buf += dec.decode(parte, { stream: true }).replace(/\r\n?/g, "\n"); let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const bloco = buf.slice(0, i); buf = buf.slice(i + 2);
            const ev = (/^event:\s*(.+)$/m.exec(bloco) || [])[1]?.trim() || "message";
            const dados = bloco.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
            if (ev === "endpoint") { s.postUrl = new URL(dados, def.url).href; pronto(); continue; }
            let m; try { m = JSON.parse(dados); } catch { continue; }
            const p = s.pend.get(m.id); if (p) { s.pend.delete(m.id); m.error ? p.falha(new Error(m.error.message || "erro do serviço")) : p.ok(m.result); }
          }
        }
      } catch {}
      s.fechado = true; for (const p of s.pend.values()) p.falha(new Error("o serviço fechou a conexão")); s.pend.clear();
    })();
    await Promise.race([temEndpoint, espera(20000)]);
    if (!s.postUrl) { ctrl.abort(); throw new Error("o serviço não respondeu"); }
    s.chamar = async (method, params, notificacao = false) => {
      const msgId = seq++; const tk = await tokenValido(id);
      const prom = notificacao ? null : new Promise((ok, falha) => { s.pend.set(msgId, { ok, falha }); setTimeout(() => { if (s.pend.delete(msgId)) falha(new Error("o serviço demorou demais")); }, 120000); });
      const pr = await fetch(s.postUrl, { method: "POST", headers: { "content-type": "application/json", ...(tk ? { authorization: "Bearer " + tk } : {}) }, body: JSON.stringify(notificacao ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id: msgId, method, params }) });
      if (!pr.ok && pr.status !== 202) { s.pend.delete(msgId); throw new Error("o serviço respondeu " + pr.status); }
      return prom;
    };
    sessoes.set(id, s);
    await s.chamar("initialize", { protocolVersion: VERSAO_MCP, capabilities: {}, clientInfo: { name: "central-motor", version: "1.0.0" } });
    await s.chamar("notifications/initialized", {}, true).catch(() => {});
    s.ferramentas = ((await s.chamar("tools/list", {}))?.tools || []).slice(0, 60);
    return s;
  }

  async function status(servidores) {
    const ac = await carregar(); const out = {};
    for (const [nome, def] of Object.entries(servidores || {})) {
      if (!def?.url) continue;
      const tem = !!ac[nome]?.token?.access_token;
      out[nome] = { name: nome, authStatus: { hasTokens: tem, state: tem ? "authenticated" : "unauthenticated" } };
    }
    return out;
  }
  const temAcesso = async (id) => !!(await carregar())[id]?.token?.access_token;
  return { iniciarLogin, retorno, concluirComCodigo, sair, ferramentas, chamar, status, temAcesso, login: (id) => logins.get(id) };
}
