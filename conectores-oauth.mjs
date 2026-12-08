// Central de Agentes — CONECTORES NATIVOS COM LOGIN (OAuth): Google, Microsoft, Meta e GitHub.
// • O dono aprova no próprio serviço; o navegador volta para a Central (/conector-retorno) com um código;
//   a Central troca o código pelo acesso (com PKCE) e guarda criptografado.
// • O agente usa a API oficial de cada serviço pela ferramenta do conector (ler à vontade; escrever, enviar,
//   publicar ou apagar sempre com o SIM do dono). O acesso é renovado sozinho.
// • Credenciais do aplicativo de login (client id/secret) ficam na configuração do dono (dados/conectores/apps.cripto),
//   nunca no código. Sem elas o conector aparece como "ativar" e explica o que falta.
// • Versão de cliente: sem chaves no PC; o login passa pelo servidor da marca (porteiro), que guarda as chaves.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";

const b64url = (b) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const META_V = "v23.0";

export const PROVEDORES = {
  google: {
    nome: "Google", cat: "Google",
    auth: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token",
    extra: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
    base: "https://www.googleapis.com", hosts: ["www.googleapis.com", "gmail.googleapis.com", "sheets.googleapis.com", "docs.googleapis.com", "people.googleapis.com", "tasks.googleapis.com", "youtube.googleapis.com", "slides.googleapis.com", "forms.googleapis.com"],
    sempre: ["openid", "email", "profile"],
    grupos: {
      gmail: { nome: "Gmail", escopos: ["https://www.googleapis.com/auth/gmail.modify"] },
      agenda: { nome: "Agenda", escopos: ["https://www.googleapis.com/auth/calendar"] },
      drive: { nome: "Drive", escopos: ["https://www.googleapis.com/auth/drive"] },
      planilhas: { nome: "Planilhas e Documentos", escopos: ["https://www.googleapis.com/auth/spreadsheets", "https://www.googleapis.com/auth/documents", "https://www.googleapis.com/auth/presentations"] },
      contatos: { nome: "Contatos", escopos: ["https://www.googleapis.com/auth/contacts.readonly"] },
      tarefas: { nome: "Tarefas", escopos: ["https://www.googleapis.com/auth/tasks"] },
      youtube: { nome: "YouTube", escopos: ["https://www.googleapis.com/auth/youtube.readonly"] },
    },
    quem: async (t) => { const j = await (await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: "Bearer " + t } })).json(); return j.email || j.name || ""; },
    dicas: "Gmail: GET gmail/v1/users/me/messages?q=is:unread newer_than:2d · GET gmail/v1/users/me/messages/{id}?format=full · enviar com email={para,assunto,texto}. Agenda: GET calendar/v3/calendars/primary/events?timeMin=…&singleEvents=true&orderBy=startTime · POST calendar/v3/calendars/primary/events. Drive: GET drive/v3/files?q=name contains 'x'&fields=files(id,name,mimeType,modifiedTime) · baixar GET drive/v3/files/{id}?alt=media com salvar_em · planilha Google → GET drive/v3/files/{id}/export?mimeType=text/csv. Planilhas: GET https://sheets.googleapis.com/v4/spreadsheets/{id}/values/A1:Z100 · POST …/values/A1:append?valueInputOption=USER_ENTERED. Documentos: GET https://docs.googleapis.com/v1/documents/{id}. Contatos: GET https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers. Tarefas: GET https://tasks.googleapis.com/tasks/v1/users/@me/lists.",
  },
  microsoft: {
    nome: "Microsoft 365", cat: "Microsoft",
    auth: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    extra: { prompt: "select_account" }, retornoLocal: "http://localhost",
    base: "https://graph.microsoft.com/v1.0", hosts: ["graph.microsoft.com"],
    sempre: ["offline_access", "openid", "email", "profile", "User.Read"],
    grupos: {
      email: { nome: "Outlook (e-mail)", escopos: ["Mail.ReadWrite", "Mail.Send"] },
      agenda: { nome: "Calendário", escopos: ["Calendars.ReadWrite"] },
      arquivos: { nome: "OneDrive / Excel / Word", escopos: ["Files.ReadWrite.All"] },
      contatos: { nome: "Contatos", escopos: ["Contacts.Read"] },
      tarefas: { nome: "To Do", escopos: ["Tasks.ReadWrite"] },
      teams: { nome: "Teams (conversas)", escopos: ["Chat.ReadWrite"] },
    },
    quem: async (t) => { const j = await (await fetch("https://graph.microsoft.com/v1.0/me", { headers: { authorization: "Bearer " + t } })).json(); return j.mail || j.userPrincipalName || j.displayName || ""; },
    dicas: "E-mail: GET me/messages?$top=20&$select=subject,from,receivedDateTime,bodyPreview&$filter=isRead eq false · POST me/sendMail {message:{subject,body:{contentType:'Text',content},toRecipients:[{emailAddress:{address}}]}}. Agenda: GET me/calendarView?startDateTime=…&endDateTime=… · POST me/events. Arquivos: GET me/drive/root/search(q='nome') · baixar GET me/drive/items/{id}/content com salvar_em · enviar PUT me/drive/root:/pasta/arquivo.xlsx:/content com enviar_arquivo. Excel online: GET me/drive/items/{id}/workbook/worksheets/{nome}/usedRange. To Do: GET me/todo/lists. Teams: GET me/chats · POST chats/{id}/messages.",
  },
  meta: {
    nome: "Facebook e Instagram", cat: "Meta",
    auth: `https://www.facebook.com/${META_V}/dialog/oauth`, token: `https://graph.facebook.com/${META_V}/oauth/access_token`,
    extra: {}, precisaSegredo: true, retornoHttps: true, semPkce: true,
    base: `https://graph.facebook.com/${META_V}`, hosts: ["graph.facebook.com"],
    sempre: ["public_profile"],
    grupos: {
      paginas: { nome: "Páginas do Facebook", escopos: ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "pages_read_user_content", "pages_manage_engagement"] },
      instagram: { nome: "Instagram profissional", escopos: ["instagram_basic", "instagram_content_publish", "instagram_manage_comments", "instagram_manage_insights"] },
      anuncios: { nome: "Anúncios (leitura)", escopos: ["ads_read", "business_management"] },
    },
    quem: async (t) => { const j = await (await fetch(`https://graph.facebook.com/${META_V}/me?fields=name`, { headers: { authorization: "Bearer " + t } })).json(); return j.name || ""; },
    dicas: "Páginas: GET me/accounts (traz o token de cada página: para publicar na página use o token dela em pagina_token). Publicar: POST {page-id}/feed {message}. Instagram: GET {page-id}?fields=instagram_business_account → GET {ig-id}/media?fields=caption,like_count,comments_count,timestamp · publicar: POST {ig-id}/media {image_url,caption} → POST {ig-id}/media_publish {creation_id}. Métricas: GET {ig-id}/insights?metric=reach,views&period=day.",
  },
  github: {
    nome: "GitHub", cat: "Código",
    auth: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token",
    extra: { allow_signup: "false" }, precisaSegredo: true,
    base: "https://api.github.com", hosts: ["api.github.com"],
    sempre: ["read:user", "user:email"],
    grupos: { repositorios: { nome: "Repositórios, issues e PRs", escopos: ["repo", "workflow"] } },
    quem: async (t) => { const j = await (await fetch("https://api.github.com/user", { headers: { authorization: "Bearer " + t, "user-agent": "central" } })).json(); return j.login || ""; },
    dicas: "GET user/repos?sort=updated · GET repos/{dono}/{repo}/issues?state=open · POST repos/{dono}/{repo}/issues {title,body} · GET repos/{dono}/{repo}/pulls · GET repos/{dono}/{repo}/contents/{caminho} · GET repos/{dono}/{repo}/actions/runs?per_page=5. Para clonar/enviar código use o comando git no projeto.",
  },
};

// ---------- guarda criptografada (Windows: DPAPI do usuário; Linux/VM: AES-256-GCM com chave local) ----------
function dpapi(modo, texto) {
  return new Promise((ok, falha) => {
    const ps = modo === "proteger"
      ? "Add-Type -AssemblyName System.Security;$b=[Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd());[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'))"
      : "Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim());[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'))";
    const c = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true, timeout: 30000, maxBuffer: 20 * 1024 * 1024 }, (e, out) => e ? falha(e) : ok(String(out).trim()));
    c.stdin.end(texto);
  });
}
function cofre(DIR) {
  const chaveArq = path.join(DIR, ".chave");
  const chave = () => { if (!fs.existsSync(chaveArq)) { fs.writeFileSync(chaveArq, crypto.randomBytes(32).toString("hex"), { mode: 0o600 }); } return Buffer.from(fs.readFileSync(chaveArq, "utf8").trim(), "hex"); };
  return {
    async fechar(txt) {
      if (process.platform === "win32") return "D:" + await dpapi("proteger", txt);
      const iv = crypto.randomBytes(12); const c = crypto.createCipheriv("aes-256-gcm", chave(), iv); const d = Buffer.concat([c.update(txt, "utf8"), c.final()]);
      return "A:" + Buffer.concat([iv, c.getAuthTag(), d]).toString("base64");
    },
    async abrir(txt) {
      if (txt.startsWith("D:")) return dpapi("abrir", txt.slice(2));
      if (txt.startsWith("A:")) { const b = Buffer.from(txt.slice(2), "base64"); const dc = crypto.createDecipheriv("aes-256-gcm", chave(), b.subarray(0, 12)); dc.setAuthTag(b.subarray(12, 28)); return Buffer.concat([dc.update(b.subarray(28)), dc.final()]).toString("utf8"); }
      return txt;
    },
  };
}

export function criarConectoresOAuth({ DATA, porta, retornoPublico = () => "", ponte = () => null, log = () => {} }) {
  const DIR = path.join(DATA, "dados", "conectores"); fs.mkdirSync(DIR, { recursive: true });
  const C = cofre(DIR);
  const ARQ = path.join(DIR, "nativos.cripto"), ARQ_APPS = path.join(DIR, "apps.cripto");
  let acessos = null, apps = null; const pendentes = new Map();
  async function ler(arq) { try { return JSON.parse(await C.abrir(fs.readFileSync(arq, "utf8"))); } catch { return {}; } }
  async function gravar(arq, obj) { const t = arq + ".tmp"; fs.writeFileSync(t, await C.fechar(JSON.stringify(obj || {})), { mode: 0o600 }); fs.renameSync(t, arq); }
  const carregar = async () => { if (!acessos) acessos = await ler(ARQ); if (!apps) apps = await ler(ARQ_APPS); };

  // ---------- PORTEIRO (servidor da marca): versão de cliente conecta sem chaves no PC ----------
  // As chaves dos aplicativos de login ficam no servidor; aqui só chegam os acessos da conta do próprio cliente.
  const appLocal = (id) => !!(apps?.[id]?.clientId && (!PROVEDORES[id].precisaSegredo || apps?.[id]?.clientSecret));
  let provPonte = { t: 0, lista: [] }; const aguardando = new Map(), ultimoErro = {};
  const P_ = () => { try { const x = ponte(); return x?.base && x?.bearer ? { base: String(x.base).replace(/\/+$/, ""), bearer: x.bearer } : null; } catch { return null; } };
  async function pedirPonte(caminho, corpo) {
    const x = P_(); if (!x) throw new Error("Servidor da Central não configurado.");
    const r = await fetch(x.base + caminho, { method: "POST", headers: { authorization: "Bearer " + x.bearer, "content-type": "application/json" }, body: JSON.stringify(corpo || {}), signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || `servidor respondeu ${r.status}`); e.status = r.status; throw e; }
    return j;
  }
  async function provedoresPonte() {
    const x = P_(); if (!x) return [];
    if (Date.now() - provPonte.t < 10 * 60000) return provPonte.lista;
    try { const j = await (await fetch(x.base + "/oauth/provedores", { signal: AbortSignal.timeout(5000) })).json(); provPonte = { t: Date.now(), lista: Array.isArray(j.provedores) ? j.provedores : [] }; }
    catch { provPonte.t = Date.now() - 9 * 60000; } // tenta de novo em 1 min
    return provPonte.lista;
  }
  const usaPonte = async (id) => !appLocal(id) && (await provedoresPonte()).includes(id);
  async function aguardarPonte(id, sessao) {
    const P = PROVEDORES[id]; aguardando.set(id, sessao); delete ultimoErro[id];
    const fim = Date.now() + 15 * 60000;
    try {
      while (Date.now() < fim && aguardando.get(id) === sessao) {
        await new Promise((r) => setTimeout(r, 2500));
        let j; try { j = await pedirPonte("/oauth/resultado", { sessao }); } catch (e) { if (e.status === 401 || e.status === 402 || e.status === 403) { ultimoErro[id] = e.message; return; } continue; }
        if (!j.pronto) { if (j.expirou) return; continue; }
        if (!j.ok) { ultimoErro[id] = j.erro || "O serviço recusou o acesso."; return; }
        let conta = ""; try { conta = await P.quem(j.access); } catch {}
        acessos[id] = { access: j.access, refresh: j.refresh || "", expira: j.expires_in ? Date.now() + (Number(j.expires_in) - 60) * 1000 : 0, grupos: j.grupos || [], conta, desde: Date.now(), via: "ponte" };
        await gravar(ARQ, acessos); log(`conectores: ${P.nome} conectado (${conta || "conta"})`);
        return;
      }
    } finally { if (aguardando.get(id) === sessao) aguardando.delete(id); }
  }

  const RET_LOCAL = `http://127.0.0.1:${porta}/conector-retorno`;
  function retornoPara(P, remoto) {
    const pub = (() => { try { const u = String(retornoPublico() || "").replace(/\/+$/, ""); return /^https:\/\//.test(u) ? u + "/conector-retorno" : ""; } catch { return ""; } })();
    if (P.retornoHttps || remoto) { if (pub) return pub; if (P.retornoHttps) return ""; }
    if (P.retornoLocal) return `${P.retornoLocal}:${porta}/conector-retorno`;
    return RET_LOCAL;
  }

  // credenciais do aplicativo de login (o dono cadastra; nunca vão para o código)
  async function salvarApp(id, { clientId, clientSecret } = {}) {
    await carregar(); if (!PROVEDORES[id]) throw new Error("conector desconhecido");
    if (!clientId) { delete apps[id]; } else apps[id] = { clientId: String(clientId).trim(), ...(clientSecret ? { clientSecret: String(clientSecret).trim() } : apps[id]?.clientSecret ? { clientSecret: apps[id].clientSecret } : {}) };
    await gravar(ARQ_APPS, apps); return true;
  }

  async function iniciar(id, { grupos = null, remoto = false } = {}) {
    await carregar(); const P = PROVEDORES[id]; if (!P) return { ok: false, error: "Conector desconhecido." };
    if (await usaPonte(id)) {
      try {
        const j = await pedirPonte("/oauth/iniciar", { p: id, grupos: grupos?.length ? grupos : null });
        void aguardarPonte(id, j.sessao);
        return { ok: true, url: j.url, ponte: true };
      } catch (e) { return { ok: false, error: e.status === 402 ? "A assinatura está inativa. Regularize em Configurações → Cobrança para conectar." : `Não consegui iniciar a conexão: ${e.message}` }; }
    }
    const app = apps[id];
    if (!app?.clientId || (P.precisaSegredo && !app.clientSecret)) return { ok: false, precisaAtivar: true, error: `O conector ${P.nome} ainda não foi ativado pelo administrador da Central.` };
    const retorno = retornoPara(P, remoto); if (!retorno) return { ok: false, error: `O ${P.nome} só aceita voltar por um endereço seguro (https). Ligue o acesso de outro lugar da Central (endereço fixo) e tente de novo.` };
    const gs = (grupos?.length ? grupos : Object.keys(P.grupos)).filter((g) => P.grupos[g]);
    const escopos = [...new Set([...P.sempre, ...gs.flatMap((g) => P.grupos[g].escopos)])];
    const state = "n." + b64url(crypto.randomBytes(18)); const verificador = b64url(crypto.randomBytes(32));
    pendentes.set(state, { id, retorno, verificador, grupos: gs, t: Date.now() });
    for (const [k, v] of pendentes) if (Date.now() - v.t > 15 * 60000) pendentes.delete(k);
    const q = new URLSearchParams({ client_id: app.clientId, redirect_uri: retorno, response_type: "code", scope: escopos.join(id === "github" ? " " : id === "meta" ? "," : " "), state, ...P.extra });
    if (!P.semPkce) { q.set("code_challenge", b64url(crypto.createHash("sha256").update(verificador).digest())); q.set("code_challenge_method", "S256"); }
    return { ok: true, url: P.auth + "?" + q.toString() };
  }
  const ehNosso = (state) => String(state || "").startsWith("n.") && pendentes.has(String(state));

  async function retorno(params) {
    await carregar();
    const state = params.get("state"); const p = pendentes.get(state); if (!p) return { ok: false, erro: "Pedido de conexão expirado. Tente conectar de novo." };
    pendentes.delete(state);
    if (params.get("error")) return { ok: false, erro: params.get("error_description") || params.get("error") };
    const P = PROVEDORES[p.id]; const app = apps[p.id];
    const corpo = new URLSearchParams({ grant_type: "authorization_code", code: params.get("code") || "", redirect_uri: p.retorno, client_id: app.clientId, ...(app.clientSecret ? { client_secret: app.clientSecret } : {}), ...(P.semPkce ? {} : { code_verifier: p.verificador }) });
    const r = await fetch(P.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: corpo });
    let j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) return { ok: false, erro: j.error_description || j.error?.message || j.error || "O serviço recusou o acesso." };
    if (p.id === "meta") { // troca por acesso de longa duração (~60 dias)
      const q = new URLSearchParams({ grant_type: "fb_exchange_token", client_id: app.clientId, client_secret: app.clientSecret, fb_exchange_token: j.access_token });
      const r2 = await fetch(P.token + "?" + q); const j2 = await r2.json().catch(() => ({})); if (j2.access_token) j = { ...j, ...j2 };
    }
    let conta = ""; try { conta = await P.quem(j.access_token); } catch {}
    acessos[p.id] = { access: j.access_token, refresh: j.refresh_token || acessos[p.id]?.refresh || "", expira: j.expires_in ? Date.now() + (Number(j.expires_in) - 60) * 1000 : 0, grupos: p.grupos, conta, desde: Date.now() };
    await gravar(ARQ, acessos); log(`conectores: ${P.nome} conectado (${conta || "conta"})`);
    return { ok: true, nome: P.nome, conta };
  }

  async function acesso(id) {
    await carregar(); const a = acessos[id]; if (!a) throw new Error(`${PROVEDORES[id].nome} não está conectado. Peça ao dono para conectar em Conexões.`);
    if (a.expira && Date.now() > a.expira) {
      if (!a.refresh) throw new Error(`O acesso ao ${PROVEDORES[id].nome} venceu. Peça ao dono para conectar de novo em Conexões.`);
      const app = apps[id]; const P = PROVEDORES[id];
      if (a.via === "ponte") {
        let j; try { j = await pedirPonte("/oauth/renovar", { p: id, refresh: a.refresh }); }
        catch (e) { throw new Error(e.status === 402 ? `A assinatura está inativa: o acesso ao ${P.nome} foi pausado até regularizar a cobrança.` : `Não consegui renovar o acesso ao ${P.nome} (${e.message}). Peça ao dono para conectar de novo.`); }
        Object.assign(a, { access: j.access, refresh: j.refresh || a.refresh, expira: j.expires_in ? Date.now() + (Number(j.expires_in) - 60) * 1000 : 0 });
        await gravar(ARQ, acessos); return a.access;
      }
      const r = await fetch(P.token, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: a.refresh, client_id: app.clientId, ...(app.clientSecret ? { client_secret: app.clientSecret } : {}) }) });
      const j = await r.json().catch(() => ({}));
      if (!j.access_token) { throw new Error(`Não consegui renovar o acesso ao ${P.nome} (${j.error || r.status}). Peça ao dono para conectar de novo.`); }
      Object.assign(a, { access: j.access_token, refresh: j.refresh_token || a.refresh, expira: j.expires_in ? Date.now() + (Number(j.expires_in) - 60) * 1000 : 0 });
      await gravar(ARQ, acessos);
    }
    return a.access;
  }

  async function sair(id) { await carregar(); aguardando.delete(id); delete acessos[id]; await gravar(ARQ, acessos); return true; }
  async function status() {
    await carregar();
    const pontes = await provedoresPonte();
    return Object.entries(PROVEDORES).map(([id, P]) => ({ id, nome: P.nome, cat: P.cat, ativado: appLocal(id) || pontes.includes(id), entrando: aguardando.has(id), erro: ultimoErro[id] || "", conectado: !!acessos[id], conta: acessos[id]?.conta || "", grupos: Object.entries(P.grupos).map(([g, x]) => ({ id: g, nome: x.nome, ligado: !!acessos[id]?.grupos?.includes(g) })), desc: Object.values(P.grupos).map((x) => x.nome).join(", ") }));
  }

  // ---------- chamadas à API ----------
  function montarEmail({ para, assunto, texto, cc, html }) {
    const linhas = [`To: ${para}`, cc ? `Cc: ${cc}` : "", `Subject: =?UTF-8?B?${Buffer.from(String(assunto || "")).toString("base64")}?=`, "MIME-Version: 1.0", `Content-Type: text/${html ? "html" : "plain"}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", Buffer.from(String(texto || "")).toString("base64")].filter((l, i) => l !== "" || i > 3);
    return b64url(linhas.join("\r\n"));
  }
  async function chamar(id, a = {}, ctx = {}) {
    const P = PROVEDORES[id];
    let metodo = String(a.metodo || "GET").toUpperCase(); let caminho = String(a.caminho || "").trim(); let corpo = a.corpo;
    if (id === "google" && a.email) { metodo = "POST"; caminho = "gmail/v1/users/me/messages/send"; corpo = { raw: montarEmail(a.email) }; }
    if (!caminho) return "Diga o caminho da API. Exemplos: " + P.dicas;
    const url = new URL(/^https:\/\//.test(caminho) ? caminho : P.base.replace(/\/+$/, "") + "/" + caminho.replace(/^\/+/, ""));
    if (!P.hosts.includes(url.hostname)) return `Endereço fora do ${P.nome}: ${url.hostname}`;
    for (const [k, v] of Object.entries(a.consulta || {})) url.searchParams.set(k, String(v));
    if (metodo !== "GET") {
      const resumo = a.email ? `Enviar e-mail para ${a.email.para}: "${a.email.assunto || ""}"` : `${metodo} ${url.pathname}${corpo ? "\n" + JSON.stringify(corpo).slice(0, 400) : ""}${a.enviar_arquivo ? "\nArquivo: " + a.enviar_arquivo : ""}`;
      if (!(await ctx.aprovar?.(`[${P.nome}] ${resumo}`))) return `O dono NÃO autorizou esta ação no ${P.nome}. Não tente de outro jeito.`;
    }
    const token = a.pagina_token || await acesso(id);
    const headers = { authorization: "Bearer " + token, accept: "application/json", "user-agent": "central" };
    let body;
    if (a.enviar_arquivo) { body = fs.readFileSync(path.resolve(String(a.enviar_arquivo))); headers["content-type"] = a.tipo || "application/octet-stream"; }
    else if (corpo !== undefined && metodo !== "GET") { body = typeof corpo === "string" ? corpo : JSON.stringify(corpo); headers["content-type"] = a.tipo || "application/json"; }
    const r = await fetch(url, { method: metodo, headers, body, signal: AbortSignal.timeout(120000) });
    if (a.salvar_em && r.ok) { const dest = path.resolve(String(a.salvar_em)); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer())); return `Arquivo salvo em ${dest} (${Math.round(fs.statSync(dest).size / 1024)} KB).`; }
    const txt = await r.text();
    if (r.status === 401) { return `${P.nome}: acesso recusado (401). ${acessos[id]?.refresh ? "Tente de novo." : "Peça ao dono para conectar de novo em Conexões."} ${txt.slice(0, 300)}`; }
    if (!r.ok) return `${P.nome} respondeu ${r.status}: ${txt.slice(0, 1500)}`;
    if (!txt.length) return `OK (${r.status}).`;
    if (metodo === "GET" && !a.bruto) { try { const leg = legivel(id, url, JSON.parse(txt)); if (leg) return leg; } catch {} }
    return txt;
  }
  // E-mail já em texto: o agente lê direto, sem decodificar o formato do serviço (mais rápido e gasta bem menos).
  const htmlParaTexto = (h) => String(h || "").replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
  const b64 = (x) => Buffer.from(String(x || "").replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  function legivel(id, url, j) {
    const LIM = 12000;
    if (id === "google" && /\/gmail\/v1\/users\/[^/]+\/messages\/[^/]+$/.test(url.pathname) && j.payload) {
      const cab = Object.fromEntries((j.payload.headers || []).map((h) => [h.name.toLowerCase(), h.value]));
      let plano = "", html = ""; const anexos = [];
      const andar = (pt) => { if (!pt) return; const tipo = (pt.mimeType || "").toLowerCase();
        if (pt.filename && pt.body?.attachmentId) anexos.push({ nome: pt.filename, tipo, kb: Math.round((pt.body.size || 0) / 1024), attachmentId: pt.body.attachmentId });
        else if (tipo === "text/plain" && pt.body?.data) plano += b64(pt.body.data) + "\n";
        else if (tipo === "text/html" && pt.body?.data) html += b64(pt.body.data) + "\n";
        (pt.parts || []).forEach(andar); };
      andar(j.payload);
      const texto = (plano.trim() || htmlParaTexto(html)).slice(0, LIM);
      return JSON.stringify({ id: j.id, conversa: j.threadId, de: cab.from || "", para: cab.to || "", cc: cab.cc || undefined, data: cab.date || "", assunto: cab.subject || "", rotulos: j.labelIds, anexos: anexos.length ? anexos : undefined,
        texto, cortado: (plano.trim() || htmlParaTexto(html)).length > LIM || undefined, dica: "Texto já decodificado. Anexo: GET gmail/v1/users/me/messages/{id}/attachments/{attachmentId} com salvar_em. Formato original: bruto=true." });
    }
    if (id === "microsoft" && j.body?.content && String(j.body.contentType).toLowerCase() === "html") return JSON.stringify({ ...j, body: { contentType: "text", content: htmlParaTexto(j.body.content).slice(0, LIM) } });
    if (id === "microsoft" && Array.isArray(j.value) && j.value.some((m) => m.body?.contentType?.toLowerCase?.() === "html"))
      return JSON.stringify({ ...j, value: j.value.map((m) => m.body?.content ? { ...m, body: { contentType: "text", content: htmlParaTexto(m.body.content).slice(0, 4000) } } : m) });
    return null;
  }

  // ferramentas do agente (uma por conector conectado)
  function ferramentas() {
    return Object.entries(PROVEDORES).filter(([id]) => acessos?.[id]).map(([id, P]) => ({
      nome: id === "google" ? "google" : id === "microsoft" ? "microsoft365" : id === "meta" ? "facebook_instagram" : "github",
      descricao: `${P.nome} do dono (conta ${acessos[id].conta || "conectada"}; liberado: ${(acessos[id].grupos || []).map((g) => P.grupos[g]?.nome).filter(Boolean).join(", ")}). Chama a API oficial: metodo + caminho (relativo a ${P.base} ou endereço completo do serviço) + consulta + corpo. Ler (GET) é livre; enviar, criar, publicar ou apagar pede o SIM do dono automaticamente. salvar_em baixa arquivo; enviar_arquivo manda um arquivo local. Exemplos: ${P.dicas}`,
      esquema: { type: "object", properties: { metodo: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] }, caminho: { type: "string" }, consulta: { type: "object" }, corpo: { type: "object" }, salvar_em: { type: "string" }, enviar_arquivo: { type: "string" }, tipo: { type: "string", description: "content-type do corpo/arquivo" }, bruto: { type: "boolean", description: "true = resposta no formato original (por padrão e-mails já vêm em texto)" }, ...(id === "google" ? { email: { type: "object", description: "atalho para enviar e-mail: {para, assunto, texto, cc?, html?}" } } : {}), ...(id === "meta" ? { pagina_token: { type: "string", description: "token da página (de GET me/accounts) para publicar nela" } } : {}) } },
      _id: id,
    }));
  }
  const nomeParaId = { google: "google", microsoft365: "microsoft", facebook_instagram: "meta", github: "github" };

  return { iniciar, retorno, ehNosso, sair, status, chamar, ferramentas, salvarApp, carregar, idDaFerramenta: (n) => nomeParaId[n] || null, PROVEDORES };
}
