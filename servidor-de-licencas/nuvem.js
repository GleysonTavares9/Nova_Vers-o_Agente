// Central na nuvem — o agente roda aqui, sem depender do computador do cliente.
//
// Cada usuário (licença ou teste) tem um "AgenteNuvem" (Durable Object) só dele, que guarda:
//   conversas, memória (notas em Markdown com busca), conectores (Google, Microsoft, GitHub — acesso criptografado),
//   arquivos gerados e tarefas agendadas (heartbeat).
//
// Ciclo de cada pedido: PLANEJAR → EXECUTAR (IA + ferramentas, um passo por vez) → VERIFICAR (corrige se precisar).
// Cada passo roda num "alarme" separado do Durable Object: o trabalho continua mesmo com o app fechado e cada passo
// fica dentro dos limites de tempo e de chamadas do Cloudflare.
//
// Raciocínio (IA) e execução (ferramentas) ficam separados: a IA só pede ferramentas; quem executa é o runtime abaixo.
// Ações que enviam, criam ou apagam algo fora da Central param e pedem SIM/NÃO no app.
//
// Para adicionar uma ferramenta: inclua um item em FERRAMENTAS (descrição, parâmetros, se é perigosa, de qual conector
// precisa e a função `rodar`). Ela aparece sozinha para a IA quando o conector dela estiver ligado.

let H = null; // funções do worker.js (orchestrate, whoIs, OAUTH…), entregues por configurarNuvem
export function configurarNuvem(h) { H = h; }

const MAX_PASSOS = 30;          // passos de IA por pedido (antiloop)
const MAX_RESULTADO = 7000;     // caracteres de cada resultado de ferramenta enviados à IA
const MAX_EVENTOS = 400;
const MAX_AGENDADAS = 20;
const enc = new TextEncoder(), dec = new TextDecoder();

// ---------------------------------------------------------------- utilidades
const agora = () => Date.now();
const novoId = (n = 12) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const corta = (s, n) => { s = String(s ?? ""); return s.length > n ? s.slice(0, n) + `\n…[cortado: ${s.length - n} caracteres a mais]` : s; };
const semAcento = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
function b64(bytes) { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); }
const b64url = (bytes) => b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function deB64url(s) { s = String(s || "").replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
function textoDeHtml(h) {
  return String(h || "").replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
}
function jsonDoTexto(t) { // a IA às vezes devolve JSON dentro de ```json … ``` ou com texto em volta
  const s = String(t || ""); const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null; try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}
function fusoOk(tz) { try { new Intl.DateTimeFormat("pt-BR", { timeZone: tz }); return tz; } catch { return "America/Sao_Paulo"; } }
function dataHora(ms, tz) { return new Intl.DateTimeFormat("pt-BR", { timeZone: fusoOk(tz), dateStyle: "full", timeStyle: "short" }).format(new Date(ms)); }
function deslocamento(ms, tz) { // diferença (ms) entre o relógio do fuso e o UTC naquele instante
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: fusoOk(tz), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
}
function localParaMs(texto, tz) { // "2026-12-10T08:00" no fuso do usuário → instante
  const m = String(texto || "").match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/); if (!m) return NaN;
  const base = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]); let t = base - deslocamento(base, tz); t = base - deslocamento(t, tz); return t;
}

// ---------------------------------------------------------------- criptografia dos conectores (AES-256-GCM)
async function chaveCripto(env) {
  const seg = String(env.NUVEM_CHAVE || env.PRIVATE_KEY || ""); if (!seg) throw new Error("Servidor sem NUVEM_CHAVE/PRIVATE_KEY para proteger os conectores.");
  const h = await crypto.subtle.digest("SHA-256", enc.encode("cda-nuvem-conectores|" + seg));
  return crypto.subtle.importKey("raw", h, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function cifra(env, obj) { const iv = crypto.getRandomValues(new Uint8Array(12)); const c = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await chaveCripto(env), enc.encode(JSON.stringify(obj))); return b64url(iv) + "." + b64url(new Uint8Array(c)); }
async function decifra(env, s) { const [iv, c] = String(s || "").split("."); const p = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64url(iv) }, await chaveCripto(env), deB64url(c)); return JSON.parse(dec.decode(p)); }

// ---------------------------------------------------------------- quem é o usuário (licença ou teste) no celular
// Authorization: Bearer <CHAVE ou "trial">:<aparelho>. O celular não ocupa vaga de computador: até MAX_CELULARES por licença.
export async function quemNuvem(req, env) {
  const auth = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const [a, aparelho] = auth.split(":");
  if (!a || !/^[A-Za-z0-9]{8,64}$/.test(aparelho || "")) return { error: "Entre com a sua licença ou comece o teste grátis.", status: 401 };
  if (a === "trial") { if (!/^cel[0-9a-f]{8,}$/i.test(aparelho)) return { error: "Aparelho inválido.", status: 401 }; return H.whoIs(req, env); }
  const chave = a.toUpperCase();
  const lic = await H.get(env, "lic:" + chave);
  if (!lic) return { error: "Licença não encontrada. Confira a chave.", status: 401 };
  if (!H.isActive(lic)) return { error: "Assinatura inativa. Regularize o pagamento para continuar.", status: 402 };
  const max = Number(env.MAX_CELULARES || 3);
  lic.celulares = Array.isArray(lic.celulares) ? lic.celulares : [];
  if (!lic.celulares.includes(aparelho) && !(lic.machines || []).includes(aparelho)) {
    if (lic.celulares.length >= max) return { error: `Esta licença já está em ${max} celulares. Saia de um deles para entrar neste.`, status: 403 };
    lic.celulares.push(aparelho); await H.put(env, "lic:" + chave, lic);
  }
  return { id: lic.key, plan: lic.plan || "pago", email: lic.email, created: lic.created };
}

// ---------------------------------------------------------------- rotas públicas (/nuvem…) chamadas pelo worker.js
export async function rotasNuvem(req, env, url, paginaApp) {
  const p = url.pathname;
  if ((p === "/nuvem" || p === "/nuvem/") && req.method === "GET")
    return new Response(paginaApp(env), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  if (!env.AGENTE) return json({ error: "A Central na nuvem ainda não foi ligada neste servidor (falta o AGENTE no wrangler.toml)." }, 503);
  const arq = p.match(/^\/nuvem\/arquivo\/([0-9a-f]{64})\/([0-9a-f]{32})(?:\/[^/]*)?$/);
  if (arq && req.method === "GET") {
    let stub; try { stub = env.AGENTE.get(env.AGENTE.idFromString(arq[1])); } catch { return new Response("Arquivo não encontrado.", { status: 404 }); }
    return stub.fetch("https://agente/arquivo/" + arq[2]);
  }
  const m = p.match(/^\/nuvem\/api\/([a-z_]+)$/);
  if (!m || req.method !== "POST") return json({ error: "rota desconhecida" }, 404);
  const who = await quemNuvem(req, env);
  if (who.error) return json({ error: who.error }, who.status);
  const corpo = await req.json().catch(() => ({}));
  const stub = env.AGENTE.get(env.AGENTE.idFromName("u:" + who.id));
  if (m[1] === "conectar") return conectarNuvem(env, url, who, stub, corpo);
  return stub.fetch("https://agente/api/" + m[1], { method: "POST", headers: { "content-type": "application/json", "x-who": JSON.stringify(who), "x-tz": fusoOk(req.headers.get("x-tz") || "America/Sao_Paulo") }, body: JSON.stringify(corpo) });
}

// Login de conector (Google/Microsoft/GitHub) direto para a nuvem: o acesso nunca passa pelo celular.
async function conectarNuvem(env, url, who, stub, b) {
  const p = String(b.p || ""); if (!H.oauthPronto(env, p)) return json({ error: "Este conector ainda não está disponível." }, 404);
  const P = H.OAUTH[p]; const grupos = (Array.isArray(b.grupos) && b.grupos.length ? b.grupos : Object.keys(P.grupos)).filter((g) => P.grupos[g]);
  const escopos = [...new Set([...P.sempre, ...grupos.flatMap((g) => P.grupos[g])])];
  const sessao = b64url(crypto.getRandomValues(new Uint8Array(24))), verificador = b64url(crypto.getRandomValues(new Uint8Array(32)));
  await env.LICENSES.put("oa:" + sessao, JSON.stringify({ p, who: who.id, verificador, grupos, nuvem: stub.id.toString(), t: agora() }), { expirationTtl: 900 });
  const q = new URLSearchParams({ client_id: env[P.id], redirect_uri: H.oauthRetorno(url, env), response_type: "code", scope: escopos.join(P.sep), state: sessao, ...P.extra });
  if (!P.semPkce) { q.set("code_challenge", b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(verificador))))); q.set("code_challenge_method", "S256"); }
  return json({ ok: true, url: P.auth + "?" + q.toString() });
}
// Chamado pelo /oauth/retorno do worker quando o login foi pedido pela nuvem.
export async function guardarConectorNuvem(env, s, j) {
  const stub = env.AGENTE.get(env.AGENTE.idFromString(s.nuvem));
  const r = await stub.fetch("https://agente/conector", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ p: s.p, grupos: s.grupos, access: j.access_token, refresh: j.refresh_token || "", expires_in: Number(j.expires_in) || 0 }) });
  return r.ok;
}

// ---------------------------------------------------------------- chamadas às APIs dos conectores
async function api(ctx, prov, metodo, endereco, corpo, extra = {}) {
  const tok = await ctx.acesso(prov);
  const r = await fetch(endereco, { method: metodo, headers: { authorization: "Bearer " + tok, accept: "application/json", "user-agent": "CentralDeAgentes-Nuvem", ...(corpo ? { "content-type": "application/json" } : {}), ...extra }, body: corpo ? JSON.stringify(corpo) : undefined });
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : {}; } catch { j = { texto: t }; }
  if (!r.ok) { const msg = j?.error?.message || j?.error_description || j?.message || t.slice(0, 200); throw new Error(`${prov} respondeu ${r.status}: ${msg}`); }
  return j;
}
function partesTexto(payload) { // corpo de um e-mail do Gmail (prefere texto puro)
  let texto = "", html = "";
  const anda = (p) => { if (!p) return; const d = p.body?.data; if (d && p.mimeType === "text/plain") texto += dec.decode(deB64url(d)); else if (d && p.mimeType === "text/html") html += dec.decode(deB64url(d)); (p.parts || []).forEach(anda); };
  anda(payload); return texto || textoDeHtml(html);
}
const mimeAssunto = (s) => "=?UTF-8?B?" + b64(enc.encode(String(s || ""))) + "?=";
const dataBr = (t) => { const m = String(t || "").match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]} às ${m[4]}:${m[5]}` : String(t || ""); };
function intervalo(dias) { const ini = new Date(); const fim = new Date(ini.getTime() + Math.max(1, Math.min(60, Number(dias) || 7)) * 864e5); return [ini.toISOString(), fim.toISOString()]; }

// ---------------------------------------------------------------- FERRAMENTAS (o que o agente consegue fazer na nuvem)
const S = (props, req = []) => ({ type: "object", properties: props, required: req });
const str = (d) => ({ type: "string", description: d }), num = (d) => ({ type: "number", description: d });

const FERRAMENTAS = {
  pesquisar_web: { desc: "Pesquisa na internet e devolve um resumo com as fontes. Use para qualquer fato atual (preços, notícias, quem ocupa um cargo, leis, versões).", par: S({ consulta: str("o que pesquisar, curto e específico") }, ["consulta"]),
    async rodar(a, ctx) { return pesquisar(ctx.env, a.consulta); } },
  ler_pagina: { desc: "Abre um endereço da web e devolve o texto da página.", par: S({ url: str("endereço http(s)") }, ["url"]),
    async rodar(a) {
      const u = new URL(String(a.url || "")); if (!/^https?:$/.test(u.protocol)) throw new Error("Só endereços http/https.");
      const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 (compatible; CentralDeAgentes/1.0)", accept: "text/html,application/xhtml+xml,text/plain,application/json" }, redirect: "follow" });
      const t = await r.text(); const titulo = (t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "";
      return `Página: ${u}\nSituação: ${r.status}\nTítulo: ${textoDeHtml(titulo)}\n\n${corta(/html/i.test(r.headers.get("content-type") || "") ? textoDeHtml(t) : t, 12000)}`;
    } },
  memoria_salvar: { desc: "Guarda uma nota permanente sobre o usuário ou o trabalho (preferências, dados de clientes, decisões). Use quando o usuário pedir para lembrar ou quando for algo útil depois.", par: S({ titulo: str("título curto"), conteudo: str("texto em Markdown") }, ["titulo", "conteudo"]),
    async rodar(a, ctx) { return ctx.memoriaSalvar(a.titulo, a.conteudo); } },
  memoria_buscar: { desc: "Procura nas notas guardadas (memória) do usuário.", par: S({ consulta: str("palavras para procurar") }, ["consulta"]),
    async rodar(a, ctx) { const r = await ctx.memoriaBuscar(a.consulta, 8); return r.length ? r.map((m) => `## ${m.titulo}\n${m.conteudo}`).join("\n\n") : "Nada guardado sobre isso."; } },
  criar_arquivo: { desc: "Cria um arquivo para o usuário baixar (CSV abre no Excel; também .md, .txt, .html, .json). Devolve o link de download.", par: S({ nome: str("nome do arquivo com extensão, ex.: relatorio.csv"), conteudo: str("conteúdo completo do arquivo") }, ["nome", "conteudo"]),
    async rodar(a, ctx) { return ctx.criarArquivo(a.nome, a.conteudo); } },
  agendar_tarefa: { desc: "Agenda um pedido para o agente fazer sozinho depois (uma vez ou repetindo). Ex.: todo dia às 8h resumir os e-mails novos.", par: S({ pedido: str("o que fazer, escrito como um pedido completo"), quando: str("data e hora local no formato AAAA-MM-DDTHH:MM"), repetir: { type: "string", enum: ["nao", "diario", "dias_uteis", "semanal"], description: "repetição" } }, ["pedido", "quando"]),
    async rodar(a, ctx) { return ctx.agendar(a); } },
  tarefas_agendadas: { desc: "Lista as tarefas agendadas.", par: S({}),
    async rodar(a, ctx) { const l = (await ctx.st.get("agenda")) || []; return l.length ? l.map((t) => `- [${t.id}] ${dataHora(t.quando, ctx.tz)} (${t.repetir || "nao"}): ${t.pedido}`).join("\n") : "Nenhuma tarefa agendada."; } },
  cancelar_tarefa: { desc: "Cancela uma tarefa agendada pelo id.", par: S({ id: str("id da tarefa") }, ["id"]),
    async rodar(a, ctx) { const l = (await ctx.st.get("agenda")) || []; const n = l.filter((t) => t.id !== a.id); await ctx.st.put("agenda", n); await ctx.reagendar(); return n.length < l.length ? "Tarefa cancelada." : "Não achei essa tarefa."; } },

  // ---- Google (Gmail, Agenda, Drive)
  gmail_buscar: { con: "google", desc: "Procura e-mails no Gmail (mesma busca do Gmail: from:, is:unread, newer_than:2d…). Sem consulta, traz os mais recentes.", par: S({ consulta: str("busca do Gmail"), max: num("quantos (até 15)") }),
    async rodar(a, ctx) {
      const q = new URLSearchParams({ maxResults: String(Math.min(15, Number(a.max) || 10)), ...(a.consulta ? { q: a.consulta } : {}) });
      const l = await api(ctx, "google", "GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages?" + q);
      if (!l.messages?.length) return "Nenhum e-mail encontrado.";
      const itens = await Promise.all(l.messages.map((m) => api(ctx, "google", "GET", `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`).catch(() => null)));
      return itens.filter(Boolean).map((m) => { const h = Object.fromEntries((m.payload?.headers || []).map((x) => [x.name.toLowerCase(), x.value])); return `- id ${m.id} | ${h.date || ""} | De: ${h.from || ""} | ${h.subject || "(sem assunto)"}${(m.labelIds || []).includes("UNREAD") ? " | NÃO LIDO" : ""}\n  ${m.snippet || ""}`; }).join("\n");
    } },
  gmail_ler: { con: "google", desc: "Lê um e-mail do Gmail pelo id.", par: S({ id: str("id do e-mail") }, ["id"]),
    async rodar(a, ctx) {
      const m = await api(ctx, "google", "GET", `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(a.id)}?format=full`);
      const h = Object.fromEntries((m.payload?.headers || []).map((x) => [x.name.toLowerCase(), x.value]));
      return `De: ${h.from || ""}\nPara: ${h.to || ""}\nData: ${h.date || ""}\nAssunto: ${h.subject || ""}\nThread: ${m.threadId}\n\n${corta(partesTexto(m.payload), 10000)}`;
    } },
  gmail_enviar: { con: "google", perigosa: true, desc: "Envia um e-mail pelo Gmail do usuário (pede aprovação). Para responder, informe responder_thread.", par: S({ para: str("destinatário(s), separados por vírgula"), assunto: str("assunto"), corpo: str("texto do e-mail"), responder_thread: str("id da thread, se for resposta") }, ["para", "assunto", "corpo"]),
    resumo: (a) => `Enviar e-mail para ${a.para}\nAssunto: ${a.assunto}\n\n${corta(a.corpo, 600)}`,
    async rodar(a, ctx) {
      const raw = `To: ${a.para}\r\nSubject: ${mimeAssunto(a.assunto)}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(enc.encode(String(a.corpo || "")))}`;
      const r = await api(ctx, "google", "POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { raw: b64url(enc.encode(raw)), ...(a.responder_thread ? { threadId: a.responder_thread } : {}) });
      return "E-mail enviado (id " + r.id + ").";
    } },
  agenda_eventos: { con: "google", desc: "Lista os compromissos da Agenda Google nos próximos dias.", par: S({ dias: num("quantos dias à frente (padrão 7)") }),
    async rodar(a, ctx) {
      const [ini, fim] = intervalo(a.dias);
      const j = await api(ctx, "google", "GET", "https://www.googleapis.com/calendar/v3/calendars/primary/events?" + new URLSearchParams({ timeMin: ini, timeMax: fim, singleEvents: "true", orderBy: "startTime", maxResults: "50" }));
      return (j.items || []).map((e) => `- ${e.start?.dateTime || e.start?.date} → ${e.end?.dateTime || e.end?.date}: ${e.summary || "(sem título)"}${e.location ? " @ " + e.location : ""}`).join("\n") || "Nenhum compromisso no período.";
    } },
  agenda_criar: { con: "google", perigosa: true, desc: "Cria um compromisso na Agenda Google (pede aprovação). Datas no formato AAAA-MM-DDTHH:MM (horário local).", par: S({ titulo: str("título"), inicio: str("início"), fim: str("fim"), descricao: str("descrição"), convidados: str("e-mails separados por vírgula") }, ["titulo", "inicio", "fim"]),
    resumo: (a) => `Criar compromisso: ${a.titulo}\n${dataBr(a.inicio)} até ${dataBr(a.fim)}${a.convidados ? "\nConvidados: " + a.convidados : ""}`,
    async rodar(a, ctx) {
      const e = await api(ctx, "google", "POST", "https://www.googleapis.com/calendar/v3/calendars/primary/events", { summary: a.titulo, description: a.descricao || "", start: { dateTime: String(a.inicio).slice(0, 16) + ":00", timeZone: ctx.tz }, end: { dateTime: String(a.fim).slice(0, 16) + ":00", timeZone: ctx.tz }, ...(a.convidados ? { attendees: String(a.convidados).split(",").map((x) => ({ email: x.trim() })).filter((x) => x.email) } : {}) });
      return "Compromisso criado: " + (e.htmlLink || e.id);
    } },
  drive_buscar: { con: "google", desc: "Procura arquivos no Google Drive pelo nome ou conteúdo.", par: S({ consulta: str("o que procurar") }, ["consulta"]),
    async rodar(a, ctx) {
      const t = String(a.consulta || "").replace(/'/g, "\\'");
      const j = await api(ctx, "google", "GET", "https://www.googleapis.com/drive/v3/files?" + new URLSearchParams({ q: `(name contains '${t}' or fullText contains '${t}') and trashed = false`, pageSize: "12", fields: "files(id,name,mimeType,modifiedTime,webViewLink)" }));
      return (j.files || []).map((f) => `- id ${f.id} | ${f.name} | ${f.mimeType} | ${f.modifiedTime} | ${f.webViewLink}`).join("\n") || "Nada encontrado no Drive.";
    } },
  drive_ler: { con: "google", desc: "Lê o conteúdo de um arquivo do Drive (Documentos viram texto, Planilhas viram CSV).", par: S({ id: str("id do arquivo") }, ["id"]),
    async rodar(a, ctx) {
      const id = encodeURIComponent(a.id); const f = await api(ctx, "google", "GET", `https://www.googleapis.com/drive/v3/files/${id}?fields=name,mimeType`);
      const exp = { "application/vnd.google-apps.document": "text/plain", "application/vnd.google-apps.spreadsheet": "text/csv", "application/vnd.google-apps.presentation": "text/plain" }[f.mimeType];
      const u = exp ? `https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(exp)}` : `https://www.googleapis.com/drive/v3/files/${id}?alt=media`;
      if (!exp && !/^text\/|json|csv|xml/.test(f.mimeType)) return `“${f.name}” é ${f.mimeType}; ainda não consigo ler esse tipo na nuvem.`;
      const r = await fetch(u, { headers: { authorization: "Bearer " + (await ctx.acesso("google")) } }); if (!r.ok) throw new Error("Drive respondeu " + r.status);
      return `Arquivo: ${f.name}\n\n${corta(await r.text(), 15000)}`;
    } },

  // ---- Microsoft 365 (Outlook, Calendário, OneDrive)
  outlook_buscar: { con: "microsoft", desc: "Procura e-mails no Outlook. Sem consulta, traz os mais recentes.", par: S({ consulta: str("palavras para procurar"), max: num("quantos (até 15)") }),
    async rodar(a, ctx) {
      const top = Math.min(15, Number(a.max) || 10);
      const q = a.consulta ? `$search=${encodeURIComponent('"' + String(a.consulta).replace(/"/g, "") + '"')}&$top=${top}` : `$orderby=receivedDateTime desc&$top=${top}`;
      const j = await api(ctx, "microsoft", "GET", `https://graph.microsoft.com/v1.0/me/messages?${q}&$select=id,subject,from,receivedDateTime,bodyPreview,isRead`);
      return (j.value || []).map((m) => `- id ${m.id} | ${m.receivedDateTime} | De: ${m.from?.emailAddress?.name || ""} <${m.from?.emailAddress?.address || ""}> | ${m.subject || "(sem assunto)"}${m.isRead ? "" : " | NÃO LIDO"}\n  ${m.bodyPreview || ""}`).join("\n") || "Nenhum e-mail encontrado.";
    } },
  outlook_ler: { con: "microsoft", desc: "Lê um e-mail do Outlook pelo id.", par: S({ id: str("id do e-mail") }, ["id"]),
    async rodar(a, ctx) {
      const m = await api(ctx, "microsoft", "GET", `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(a.id)}?$select=subject,from,toRecipients,receivedDateTime,body`, null, { prefer: 'outlook.body-content-type="text"' });
      return `De: ${m.from?.emailAddress?.address || ""}\nPara: ${(m.toRecipients || []).map((x) => x.emailAddress?.address).join(", ")}\nData: ${m.receivedDateTime}\nAssunto: ${m.subject}\n\n${corta(m.body?.content || "", 10000)}`;
    } },
  outlook_enviar: { con: "microsoft", perigosa: true, desc: "Envia um e-mail pelo Outlook do usuário (pede aprovação).", par: S({ para: str("destinatário(s), separados por vírgula"), assunto: str("assunto"), corpo: str("texto") }, ["para", "assunto", "corpo"]),
    resumo: (a) => `Enviar e-mail (Outlook) para ${a.para}\nAssunto: ${a.assunto}\n\n${corta(a.corpo, 600)}`,
    async rodar(a, ctx) {
      await api(ctx, "microsoft", "POST", "https://graph.microsoft.com/v1.0/me/sendMail", { message: { subject: a.assunto, body: { contentType: "Text", content: a.corpo }, toRecipients: String(a.para).split(",").map((x) => ({ emailAddress: { address: x.trim() } })).filter((x) => x.emailAddress.address) }, saveToSentItems: true });
      return "E-mail enviado pelo Outlook.";
    } },
  calendario_eventos: { con: "microsoft", desc: "Lista os compromissos do calendário do Outlook nos próximos dias.", par: S({ dias: num("quantos dias à frente (padrão 7)") }),
    async rodar(a, ctx) {
      const [ini, fim] = intervalo(a.dias);
      const j = await api(ctx, "microsoft", "GET", `https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=${ini}&endDateTime=${fim}&$select=subject,start,end,location&$orderby=start/dateTime&$top=50`, null, { prefer: `outlook.timezone="${ctx.tz}"` });
      return (j.value || []).map((e) => `- ${e.start?.dateTime} → ${e.end?.dateTime}: ${e.subject}${e.location?.displayName ? " @ " + e.location.displayName : ""}`).join("\n") || "Nenhum compromisso no período.";
    } },
  onedrive_buscar: { con: "microsoft", desc: "Procura arquivos no OneDrive.", par: S({ consulta: str("o que procurar") }, ["consulta"]),
    async rodar(a, ctx) {
      const j = await api(ctx, "microsoft", "GET", `https://graph.microsoft.com/v1.0/me/drive/root/search(q='${encodeURIComponent(String(a.consulta || "").replace(/'/g, "''"))}')?$select=id,name,webUrl,lastModifiedDateTime&$top=12`);
      return (j.value || []).map((f) => `- ${f.name} | ${f.lastModifiedDateTime} | ${f.webUrl}`).join("\n") || "Nada encontrado no OneDrive.";
    } },

  // ---- GitHub
  github_repos: { con: "github", desc: "Lista os repositórios do usuário no GitHub (mais recentes primeiro).", par: S({}),
    async rodar(a, ctx) { const j = await api(ctx, "github", "GET", "https://api.github.com/user/repos?sort=updated&per_page=25"); return j.map((r) => `- ${r.full_name}${r.private ? " (privado)" : ""} | ${r.updated_at} | ${r.description || ""}`).join("\n"); } },
  github_issues: { con: "github", desc: "Lista issues abertas de um repositório (dono/nome).", par: S({ repo: str("dono/nome") }, ["repo"]),
    async rodar(a, ctx) { const j = await api(ctx, "github", "GET", `https://api.github.com/repos/${a.repo}/issues?state=open&per_page=25`); return j.map((i) => `- #${i.number} ${i.title}${i.pull_request ? " (PR)" : ""} | ${i.user?.login}`).join("\n") || "Nenhuma issue aberta."; } },
  github_execucoes: { con: "github", desc: "Mostra as últimas execuções do GitHub Actions de um repositório (dono/nome).", par: S({ repo: str("dono/nome") }, ["repo"]),
    async rodar(a, ctx) { const j = await api(ctx, "github", "GET", `https://api.github.com/repos/${a.repo}/actions/runs?per_page=10`); return (j.workflow_runs || []).map((r) => `- ${r.created_at} | ${r.name} | ${r.head_branch} | ${r.status}/${r.conclusion || "-"} | ${r.html_url}`).join("\n") || "Sem execuções."; } },
  github_criar_issue: { con: "github", perigosa: true, desc: "Cria uma issue num repositório (pede aprovação).", par: S({ repo: str("dono/nome"), titulo: str("título"), corpo: str("descrição") }, ["repo", "titulo"]),
    resumo: (a) => `Criar issue em ${a.repo}: ${a.titulo}`,
    async rodar(a, ctx) { const i = await api(ctx, "github", "POST", `https://api.github.com/repos/${a.repo}/issues`, { title: a.titulo, body: a.corpo || "" }); return "Issue criada: " + i.html_url; } },
};

async function pesquisar(env, consulta) {
  consulta = String(consulta || "").trim(); if (!consulta) throw new Error("Consulta vazia.");
  if (env.PERPLEXITY_API_KEY) {
    const r = await fetch("https://api.perplexity.ai/chat/completions", { method: "POST", headers: { authorization: "Bearer " + env.PERPLEXITY_API_KEY, "content-type": "application/json" }, body: JSON.stringify({ model: "sonar", messages: [{ role: "user", content: consulta }] }) });
    if (r.ok) { const j = await r.json(); const fontes = (j.search_results || []).map((s) => `- ${s.title || ""} ${s.url}`).concat((j.citations || []).map((c) => "- " + c)); return `${j.choices?.[0]?.message?.content || ""}\n\nFontes:\n${[...new Set(fontes)].slice(0, 8).join("\n")}`; }
  }
  if (env.TAVILY_KEY) {
    const r = await fetch("https://api.tavily.com/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ api_key: env.TAVILY_KEY, query: consulta, max_results: 6, include_answer: true }) });
    if (r.ok) { const j = await r.json(); return `${j.answer || ""}\n\n${(j.results || []).map((x) => `- ${x.title}\n  ${x.url}\n  ${corta(x.content, 400)}`).join("\n")}`; }
  }
  const r = await fetch("https://html.duckduckgo.com/html/?" + new URLSearchParams({ q: consulta, kl: "br-pt" }), { headers: { "user-agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36" } });
  const h = await r.text(); const itens = [];
  const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g; let m;
  while ((m = re.exec(h)) && itens.length < 8) { let u = m[1]; const uddg = u.match(/[?&]uddg=([^&]+)/); if (uddg) u = decodeURIComponent(uddg[1]); if (u.startsWith("//")) u = "https:" + u; itens.push(`- ${textoDeHtml(m[2])}\n  ${u}\n  ${textoDeHtml(m[3] || "")}`); }
  return itens.length ? `Resultados para “${consulta}” (abra as páginas com ler_pagina para confirmar):\n${itens.join("\n")}` : "A pesquisa não trouxe resultados agora. Tente outra consulta ou abra um site conhecido com ler_pagina.";
}

const NOMES_CON = { google: "Google (Gmail, Agenda, Drive)", microsoft: "Microsoft 365 (Outlook, Calendário, OneDrive)", github: "GitHub", meta: "Facebook e Instagram" };

// ---------------------------------------------------------------- o agente de cada usuário
export class AgenteNuvem {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; this.st = ctx.storage; this.tz = "America/Sao_Paulo"; }

  async fetch(req) {
    const u = new URL(req.url);
    try {
      if (u.pathname.startsWith("/arquivo/")) return this.baixarArquivo(u.pathname.split("/")[2]);
      if (u.pathname === "/conector" && req.method === "POST") {
        const b = await req.json(); const exp = b.expires_in ? agora() + (b.expires_in - 120) * 1000 : 0;
        await this.st.put("con:" + b.p, await cifra(this.env, { access: b.access, refresh: b.refresh, exp, grupos: b.grupos || [], t: agora() }));
        await this.novidade(null, `Conector ${NOMES_CON[b.p] || b.p} ligado.`);
        return json({ ok: true });
      }
      const who = JSON.parse(req.headers.get("x-who") || "null"); if (!who?.id) return json({ error: "sem usuário" }, 401);
      this.tz = fusoOk(req.headers.get("x-tz") || (await this.st.get("tz")) || this.tz);
      await this.st.put("who", who); await this.st.put("tz", this.tz);
      const b = await req.json().catch(() => ({}));
      const acao = u.pathname.replace("/api/", "");
      const f = this["api_" + acao]; if (typeof f !== "function") return json({ error: "ação desconhecida" }, 404);
      return json(await f.call(this, b, who));
    } catch (e) { return json({ error: e?.message || String(e) }, 400); }
  }

  // ---------- API do app
  async api_entrar(b, who) {
    let quota = null; try { quota = await H.getQuota(this.env, who); } catch {}
    return { ok: true, plano: who.plan, email: who.email || "", quota, app: this.env.APP_NAME || "Central de Agentes" };
  }
  async api_conversas() { return { conversas: (await this.st.get("convs")) || [], novidades: (await this.st.get("novidades")) || [] }; }
  async api_conversa(b) {
    const c = await this.st.get("conv:" + b.id); if (!c) return { erro: "Conversa não encontrada." };
    const desde = Math.max(0, Number(b.desde) || 0);
    return { id: c.id, titulo: c.titulo, estado: c.estado, plano: c.plano, nivel: c.nivel, eventos: c.eventos.slice(desde).map((e, i) => ({ ...e, n: desde + i })), total: c.eventos.length, pendente: c.estado === "aguardando" && c.pendentes?.[0] ? this.resumoPendente(c.pendentes[0]) : null };
  }
  async api_enviar(b) {
    const texto = String(b.texto || "").trim().slice(0, 20000); if (!texto) throw new Error("Mensagem vazia.");
    const nivel = ["rapido", "padrao", "avancado"].includes(b.nivel) ? b.nivel : "padrao";
    let c = b.conversa ? await this.st.get("conv:" + b.conversa) : null;
    if (c && ["planejando", "executando", "verificando"].includes(c.estado)) { // já está trabalhando: entra no próximo passo
      const ex = (await this.st.get("extra:" + c.id)) || []; ex.push(texto); await this.st.put("extra:" + c.id, ex);
      this.evento(c, "usuario", texto); await this.salvar(c); return { conversa: c.id };
    }
    if (!c) c = { id: novoId(), titulo: texto.replace(/\s+/g, " ").slice(0, 60), criada: agora(), msgs: [], eventos: [], origem: b.origem || "app" };
    if (c.estado === "aguardando") { c.pendentes = []; c.msgs.push({ role: "user", content: "(O usuário não respondeu à aprovação e mandou outra mensagem; a ação pendente foi cancelada.)" }); }
    Object.assign(c, { estado: "planejando", nivel, pedido: texto, plano: null, rascunho: "", verificacoes: 0, passos: 0, falhas: 0 });
    c.msgs.push({ role: "user", content: texto }); this.evento(c, "usuario", texto);
    await this.salvar(c); await this.enfileirar(c.id);
    return { conversa: c.id };
  }
  async api_aprovar(b) {
    const c = await this.st.get("conv:" + b.conversa); if (!c || c.estado !== "aguardando" || !c.pendentes?.length) return { ok: false, erro: "Nada aguardando aprovação." };
    const call = c.pendentes.shift(); const nome = call.function?.name; const F = FERRAMENTAS[nome];
    let res;
    if (b.sim) { this.evento(c, "ferramenta", `Aprovado: ${this.rotulo(nome)}`); res = await this.rodarFerramenta(nome, call, c); }
    else { res = "O usuário NÃO aprovou esta ação. Não tente de novo; pergunte o que ele prefere."; this.evento(c, "ferramenta", `Recusado: ${F ? this.rotulo(nome) : nome}`); }
    c.msgs.push({ role: "tool", tool_call_id: call.id, content: res });
    c.estado = "executando"; // as próximas chamadas pendentes (se houver) são tratadas no próximo passo
    await this.salvar(c); await this.enfileirar(c.id);
    return { ok: true };
  }
  async api_parar(b) { const c = await this.st.get("conv:" + b.conversa); if (!c) return { ok: false }; if (c.estado === "aguardando") { c.estado = "parado"; c.pendentes = []; this.evento(c, "info", "Tarefa interrompida."); await this.salvar(c); } else await this.st.put("parar:" + c.id, 1); return { ok: true }; }
  async api_apagar(b) { await this.st.delete("conv:" + b.conversa); const l = ((await this.st.get("convs")) || []).filter((x) => x.id !== b.conversa); await this.st.put("convs", l); return { ok: true }; }
  async api_lidas() { await this.st.put("novidades", []); return { ok: true }; }
  async api_conectores() {
    const disp = Object.keys(H.OAUTH).filter((p) => H.oauthPronto(this.env, p));
    const lista = [];
    for (const p of disp) { const s = await this.st.get("con:" + p); lista.push({ p, nome: NOMES_CON[p] || p, ligado: !!s }); }
    return { conectores: lista };
  }
  async api_desconectar(b) { await this.st.delete("con:" + String(b.p || "")); return { ok: true }; }
  async api_memorias() { return { memorias: ((await this.st.get("mem")) || []).map(({ id, titulo, conteudo, t }) => ({ id, titulo, conteudo, t })) }; }
  async api_memoria_apagar(b) { await this.st.put("mem", ((await this.st.get("mem")) || []).filter((m) => m.id !== b.id)); return { ok: true }; }
  async api_agendadas() { return { tarefas: ((await this.st.get("agenda")) || []).map((t) => ({ ...t, quandoTexto: dataHora(t.quando, this.tz) })) }; }
  async api_agendada_cancelar(b) { await this.st.put("agenda", ((await this.st.get("agenda")) || []).filter((t) => t.id !== b.id)); await this.reagendar(); return { ok: true }; }

  // ---------- fila de trabalho e heartbeat (um alarme só por usuário)
  async enfileirar(id) { const f = (await this.st.get("fila")) || []; if (!f.includes(id)) f.push(id); await this.st.put("fila", f); await this.st.setAlarm(agora() + 20); }
  async tirarDaFila(id) { await this.st.put("fila", ((await this.st.get("fila")) || []).filter((x) => x !== id)); }
  async reagendar() {
    const f = (await this.st.get("fila")) || []; const ag = (await this.st.get("agenda")) || [];
    const pausa = Number(await this.st.get("pausaAte")) || 0; // depois de uma falha da IA, espera um pouco antes de tentar de novo
    const prox = f.length ? Math.max(agora() + 20, pausa) : ag.length ? Math.min(...ag.map((t) => t.quando)) : 0;
    if (prox) await this.st.setAlarm(Math.max(prox, agora() + 20)); else await this.st.deleteAlarm();
  }
  async alarm() {
    this.tz = (await this.st.get("tz")) || this.tz;
    // 1) Heartbeat: tarefas agendadas vencidas viram conversas novas
    const ag = (await this.st.get("agenda")) || []; const venc = ag.filter((t) => t.quando <= agora());
    if (venc.length) {
      for (const t of venc) {
        const r = await this.api_enviar({ texto: `[Tarefa agendada] ${t.pedido}`, nivel: t.nivel || "padrao", origem: "agendada" });
        await this.novidade(r.conversa, "Tarefa agendada começou: " + t.pedido.slice(0, 80));
        t.quando = proximaVez(t, this.tz);
      }
      await this.st.put("agenda", ag.filter((t) => t.quando));
    }
    // 2) Um passo da primeira conversa da fila (as outras seguem nos próximos alarmes, em rodízio)
    const f = (await this.st.get("fila")) || [];
    if (f.length) { const id = f[0]; await this.st.put("fila", [...f.slice(1), id]); try { await this.passo(id); } catch (e) { await this.falhou(id, e); } }
    await this.reagendar();
  }

  // ---------- o ciclo Planejar → Executar → Verificar
  async passo(id) {
    const c = await this.st.get("conv:" + id); if (!c) return this.tirarDaFila(id);
    if (await this.st.get("parar:" + id)) { await this.st.delete("parar:" + id); c.estado = "parado"; this.evento(c, "info", "Tarefa interrompida."); await this.salvar(c); return this.tirarDaFila(id); }
    const ex = await this.st.get("extra:" + id); if (ex?.length) { await this.st.delete("extra:" + id); for (const t of ex) c.msgs.push({ role: "user", content: t }); }
    if (!["planejando", "executando", "verificando"].includes(c.estado)) return this.tirarDaFila(id);
    if (++c.passos > MAX_PASSOS) { return this.concluir(c, (c.rascunho ? c.rascunho + "\n\n" : "") + "Parei aqui porque a tarefa ficou longa demais de uma vez. Me diga se quer que eu continue de onde parei."); }
    if (c.estado === "planejando") await this.planejar(c);
    else if (c.estado === "executando") await this.executar(c);
    else await this.verificar(c);
    c.falhas = 0; await this.salvar(c); await this.st.delete("pausaAte");
    if (!["planejando", "executando", "verificando"].includes(c.estado)) await this.tirarDaFila(id);
  }
  async falhou(id, e) {
    const c = await this.st.get("conv:" + id); if (!c) return this.tirarDaFila(id);
    c.falhas = (c.falhas || 0) + 1; c.passos = Math.max(0, (c.passos || 1) - 1);
    if (c.falhas >= 3) { await this.st.delete("pausaAte"); c.estado = "erro"; this.evento(c, "erro", "Não consegui continuar agora: " + (e?.message || e) + ". Tente de novo em alguns minutos."); await this.salvar(c); await this.tirarDaFila(id); }
    else { await this.salvar(c); await this.st.put("pausaAte", agora() + (c.falhas === 1 ? 8000 : 30000)); }
  }

  async planejar(c) {
    const mems = await this.memoriaBuscar(c.pedido, 4);
    const sys = `Você planeja tarefas para um agente autônomo que trabalha na nuvem com estas ferramentas: ${this.ferramentasAtivas(await this.conectados()).map((f) => f.function.name).join(", ")}.
Responda SÓ com JSON: {"tipo":"conversa"|"tarefa","plano":["passo 1","passo 2",…]}.
"conversa" = cumprimento, pergunta simples ou opinião que se responde direto (plano vazio).
"tarefa" = precisa de ferramentas ou de várias etapas: de 2 a 7 passos curtos, concretos e verificáveis, na ordem, em português.`;
    const u = `Pedido: ${c.pedido}${mems.length ? "\n\nNotas guardadas que podem ajudar:\n" + mems.map((m) => "- " + m.titulo).join("\n") : ""}`;
    const r = await this.ia("rapido", [{ role: "system", content: sys }, { role: "user", content: u }], null);
    const j = jsonDoTexto(r.content);
    if (j?.tipo === "tarefa" && Array.isArray(j.plano) && j.plano.length) { c.plano = j.plano.slice(0, 8).map((x) => String(x).slice(0, 200)); this.evento(c, "plano", c.plano.map((x, i) => `${i + 1}. ${x}`).join("\n")); }
    else c.plano = null;
    c.estado = "executando";
  }

  async executar(c) {
    if (c.pendentes?.length) return this.rodarChamadas(c, c.pendentes.splice(0)); // chamadas que sobraram depois de uma aprovação
    const conectados = await this.conectados();
    const tools = this.ferramentasAtivas(conectados);
    const msg = await this.ia(c.nivel || "padrao", [{ role: "system", content: await this.instrucoes(c, conectados) }, ...this.historico(c)], tools);
    if (msg.limite) return this.concluir(c, msg.content);
    if (msg.tool_calls?.length) {
      msg.tool_calls = msg.tool_calls.slice(0, 6).map((t) => ({ ...t, id: t.id || "c" + novoId(6), type: t.type || "function" }));
      c.msgs.push({ role: "assistant", content: msg.content || "", tool_calls: msg.tool_calls });
      if (msg.content?.trim()) this.evento(c, "pensamento", msg.content.trim());
      return this.rodarChamadas(c, msg.tool_calls);
    }
    const texto = String(msg.content || "").trim() || "Pronto.";
    if (c.plano && (c.verificacoes || 0) < 2) { c.rascunho = texto; c.estado = "verificando"; this.evento(c, "info", "Conferindo o resultado…"); return; }
    return this.concluir(c, texto);
  }
  async rodarChamadas(c, calls) {
    for (let i = 0; i < calls.length; i++) {
      const call = calls[i]; const nome = call.function?.name; const F = FERRAMENTAS[nome];
      if (F?.perigosa) { c.pendentes = calls.slice(i); c.estado = "aguardando"; this.evento(c, "aprovacao", this.resumoPendente(call).texto); await this.novidade(c.id, "Preciso da sua aprovação: " + this.rotulo(nome)); return; }
      const res = await this.rodarFerramenta(nome, call, c);
      c.msgs.push({ role: "tool", tool_call_id: call.id, content: res });
    }
    c.pendentes = []; c.estado = "executando";
  }
  async rodarFerramenta(nome, call, c) {
    const F = FERRAMENTAS[nome]; let args = {};
    try { args = typeof call.function?.arguments === "string" ? JSON.parse(call.function.arguments || "{}") : (call.function?.arguments || {}); } catch { return "Erro: argumentos inválidos (JSON malformado). Corrija e tente de novo."; }
    if (!F) return `Erro: a ferramenta ${nome} não existe aqui.`;
    if (F.con && !(await this.st.get("con:" + F.con))) return `O conector ${NOMES_CON[F.con]} não está ligado. Peça ao usuário para ligar em Conectores, no app.`;
    this.evento(c, "ferramenta", this.rotulo(nome, args));
    try {
      this.c = c; const r = String(await F.rodar(args, this));
      return corta(r, MAX_RESULTADO);
    } catch (e) { const m = "Erro: " + (e?.message || e); this.evento(c, "info", `${this.rotulo(nome)} falhou: ${String(e?.message || e).slice(0, 160)}`); return m; }
  }

  async verificar(c) {
    const acoes = c.msgs.filter((m) => m.role === "tool").slice(-8).map((m) => "- " + String(m.content).slice(0, 300).replace(/\s+/g, " ")).join("\n");
    const sys = `Você é o revisor de um agente autônomo. Confira se a resposta proposta cumpre o pedido e o plano, se não inventou dados que não aparecem nos resultados das ferramentas e se não ficou faltando nenhum passo.
Responda SÓ com JSON: {"ok":true} ou {"ok":false,"problema":"o que falta ou está errado, em uma frase"}.`;
    const u = `Pedido: ${c.pedido}\n\nPlano:\n${(c.plano || []).map((x, i) => `${i + 1}. ${x}`).join("\n")}\n\nResultados das ferramentas (resumo):\n${acoes || "(nenhuma ferramenta usada)"}\n\nResposta proposta:\n${corta(c.rascunho, 6000)}`;
    let j = null; try { j = jsonDoTexto((await this.ia("rapido", [{ role: "system", content: sys }, { role: "user", content: u }], null)).content); } catch {}
    if (!j || j.ok !== false || !j.problema) return this.concluir(c, c.rascunho);
    c.verificacoes = (c.verificacoes || 0) + 1;
    this.evento(c, "verificacao", "Achei um ponto para corrigir: " + String(j.problema).slice(0, 300));
    c.msgs.push({ role: "assistant", content: c.rascunho }, { role: "user", content: `[Verificação automática] Problema encontrado: ${j.problema}\nCorrija (use as ferramentas se precisar) e entregue a resposta final completa.` });
    c.rascunho = ""; c.estado = "executando";
  }
  async concluir(c, texto) {
    c.msgs.push({ role: "assistant", content: texto }); this.evento(c, "resposta", texto);
    c.estado = "concluido"; c.rascunho = ""; c.pendentes = [];
    if (c.origem === "agendada") await this.novidade(c.id, "Tarefa agendada concluída: " + c.titulo.replace(/^\[Tarefa agendada\]\s*/, "").slice(0, 70));
    await this.salvar(c);
  }

  // ---------- IA (passa pelo mesmo orquestrador do servidor: troca de IA, cota e custo do plano)
  async ia(nivel, messages, tools) {
    const who = await this.st.get("who");
    const body = { model: nivel, messages, temperature: 0.3, ...(tools?.length ? { tools, tool_choice: "auto" } : {}) };
    const r = await H.orchestrate(new Request("https://interno/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), this.env, who);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message || "a IA não respondeu");
    const m = j.choices?.[0]?.message || {}; if (r.headers.get("x-cda-limite")) m.limite = true;
    return m;
  }
  async instrucoes(c, conectados) {
    const app = this.env.APP_NAME || "Central de Agentes";
    const mems = await this.memoriaBuscar(c.pedido, 5);
    const ligados = Object.keys(NOMES_CON).filter((p) => conectados.includes(p)).map((p) => NOMES_CON[p]);
    const faltam = Object.keys(H.OAUTH).filter((p) => H.oauthPronto(this.env, p) && !conectados.includes(p)).map((p) => NOMES_CON[p] || p);
    // parte fixa primeiro (economiza com cache das IAs), parte que muda no fim
    return `Você é o agente autônomo do ${app}, trabalhando na nuvem pelo app do celular. Você resolve tarefas de ponta a ponta usando as ferramentas: pesquisa, leitura de páginas, e-mail, agenda, arquivos, memória e tarefas agendadas.
Regras:
- Responda sempre em português do Brasil, direto e organizado.
- Para fatos atuais (preços, notícias, cargos, leis), pesquise antes de afirmar; cite as fontes.
- Use as ferramentas em vez de pedir ao usuário dados que você consegue buscar. Não invente resultados.
- Enviar, criar ou apagar algo fora da Central pede aprovação automaticamente: chame a ferramenta normalmente.
- Quando o resultado for uma tabela ou relatório, crie um arquivo (CSV para planilhas) com criar_arquivo e passe o link.
- Se o usuário pedir para lembrar algo, use memoria_salvar.
- Controlar o computador do usuário (programas, arquivos do PC) é uma função opcional que ainda não está ligada nesta conta: se for indispensável, explique isso em uma frase e faça o que der pela nuvem.
- Nunca diga qual modelo ou empresa de IA está por trás de você.
${c.plano ? `\nPlano desta tarefa (siga na ordem):\n${c.plano.map((x, i) => `${i + 1}. ${x}`).join("\n")}\n` : ""}
Conectores ligados: ${ligados.join("; ") || "nenhum"}.${faltam.length ? `\nDisponíveis mas desligados (o usuário liga em Conectores no app): ${faltam.join("; ")}.` : ""}
${mems.length ? `\nMemória do usuário (notas relevantes):\n${mems.map((m) => `## ${m.titulo}\n${corta(m.conteudo, 800)}`).join("\n")}\n` : ""}
Agora: ${dataHora(agora(), this.tz)} (fuso ${this.tz}).`;
  }
  historico(c) { // limita o tamanho mandado à IA: resultados antigos ficam resumidos
    let msgs = c.msgs.slice(-60); while (msgs.length && msgs[0].role === "tool") msgs.shift();
    // toda chamada de ferramenta precisa de resposta logo depois (senão as IAs recusam o pedido)
    const ok = [];
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i]; ok.push(m);
      if (m.role === "assistant" && m.tool_calls?.length) {
        const resp = []; let j = i + 1; while (j < msgs.length && msgs[j].role === "tool") resp.push(msgs[j++]);
        for (const call of m.tool_calls) ok.push(resp.find((r) => r.tool_call_id === call.id) || { role: "tool", tool_call_id: call.id, content: "(ação cancelada antes de rodar)" });
        i = j - 1;
      }
    }
    msgs = ok;
    let tam = JSON.stringify(msgs).length; const lim = 90000;
    for (let i = 0; i < msgs.length - 6 && tam > lim; i++) if (msgs[i].role === "tool" && msgs[i].content.length > 400) { tam -= msgs[i].content.length - 400; msgs[i] = { ...msgs[i], content: msgs[i].content.slice(0, 400) + "\n…[resultado antigo resumido]" }; }
    return msgs;
  }
  ferramentasAtivas(conectados) {
    return Object.entries(FERRAMENTAS).filter(([, F]) => !F.con || conectados.includes(F.con)).map(([nome, F]) => ({ type: "function", function: { name: nome, description: F.desc + (F.perigosa ? " (pede aprovação do usuário)" : ""), parameters: F.par } }));
  }
  async conectados() { const l = []; for (const p of Object.keys(NOMES_CON)) if (await this.st.get("con:" + p)) l.push(p); return l; }

  // ---------- conectores: acesso válido (renova sozinho)
  async acesso(prov) {
    const s = await this.st.get("con:" + prov); if (!s) throw new Error(`O conector ${NOMES_CON[prov] || prov} não está ligado.`);
    const t = await decifra(this.env, s);
    if (!t.exp || t.exp > agora()) return t.access;
    if (!t.refresh) throw new Error(`O acesso ao ${NOMES_CON[prov] || prov} expirou. Ligue o conector de novo no app.`);
    const r = await H.oauthToken(this.env, H.OAUTH[prov], { grant_type: "refresh_token", refresh_token: t.refresh });
    if (!r.ok) { await this.st.delete("con:" + prov); throw new Error(`O ${NOMES_CON[prov] || prov} recusou renovar o acesso. Ligue o conector de novo no app.`); }
    const n = { ...t, access: r.j.access_token, refresh: r.j.refresh_token || t.refresh, exp: r.j.expires_in ? agora() + (Number(r.j.expires_in) - 120) * 1000 : 0 };
    await this.st.put("con:" + prov, await cifra(this.env, n)); return n.access;
  }

  // ---------- memória (notas em Markdown, busca por palavras + recência)
  async memoriaSalvar(titulo, conteudo) {
    const l = (await this.st.get("mem")) || []; titulo = String(titulo || "").slice(0, 120); conteudo = String(conteudo || "").slice(0, 8000);
    const ex = l.find((m) => semAcento(m.titulo) === semAcento(titulo));
    if (ex) { ex.conteudo = conteudo; ex.t = agora(); } else l.unshift({ id: novoId(6), titulo, conteudo, t: agora() });
    await this.st.put("mem", l.slice(0, 300)); return ex ? "Nota atualizada." : "Nota guardada.";
  }
  async memoriaBuscar(consulta, n) {
    const l = (await this.st.get("mem")) || []; if (!l.length) return [];
    const termos = [...new Set(semAcento(consulta).split(/[^a-z0-9]+/).filter((w) => w.length > 2))];
    return l.map((m) => { const T = semAcento(m.titulo), C = semAcento(m.conteudo); let s = 0; for (const w of termos) { if (T.includes(w)) s += 3; if (C.includes(w)) s += 1; } s += Math.max(0, 1 - (agora() - m.t) / (90 * 864e5)) * 0.5; return { m, s }; })
      .filter((x) => x.s >= 1).sort((a, b) => b.s - a.s).slice(0, n).map((x) => x.m);
  }

  // ---------- arquivos gerados
  async criarArquivo(nome, conteudo) {
    nome = String(nome || "arquivo.txt").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 100); conteudo = String(conteudo ?? "");
    if (conteudo.length > 1_500_000) throw new Error("Arquivo grande demais (limite 1,5 MB).");
    const id = novoId(16); await this.st.put("arq:" + id, { nome, conteudo, t: agora() });
    const base = String(this.env.OAUTH_BASE || "https://agentes.stockline.com.br").replace(/\/+$/, "");
    const link = `${base}/nuvem/arquivo/${this.ctx.id.toString()}/${id}/${encodeURIComponent(nome)}`;
    if (this.c) this.evento(this.c, "arquivo", nome, { link });
    return `Arquivo criado: ${nome}\nLink para baixar: ${link}`;
  }
  async baixarArquivo(id) {
    const a = /^[0-9a-f]{32}$/.test(id || "") ? await this.st.get("arq:" + id) : null; if (!a) return new Response("Arquivo não encontrado.", { status: 404 });
    const ext = (a.nome.split(".").pop() || "").toLowerCase();
    const tipo = { csv: "text/csv", md: "text/markdown", txt: "text/plain", html: "text/html", json: "application/json", xml: "application/xml" }[ext] || "text/plain";
    const corpo = ext === "csv" ? "﻿" + a.conteudo : a.conteudo; // BOM: o Excel abre os acentos certos
    return new Response(corpo, { headers: { "content-type": tipo + "; charset=utf-8", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(a.nome)}`, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  }

  // ---------- tarefas agendadas
  async agendar(a) {
    const l = (await this.st.get("agenda")) || []; if (l.length >= MAX_AGENDADAS) throw new Error(`Limite de ${MAX_AGENDADAS} tarefas agendadas.`);
    const quando = localParaMs(a.quando, this.tz); if (!quando || isNaN(quando)) throw new Error("Data/hora inválida. Use AAAA-MM-DDTHH:MM.");
    const t = { id: novoId(4), pedido: String(a.pedido || "").slice(0, 2000), quando: quando < agora() ? agora() + 60e3 : quando, repetir: ["diario", "dias_uteis", "semanal"].includes(a.repetir) ? a.repetir : "nao", hora: String(a.quando).slice(11, 16), nivel: this.c?.nivel || "padrao" };
    l.push(t); await this.st.put("agenda", l); await this.reagendar();
    return `Agendado (id ${t.id}) para ${dataHora(t.quando, this.tz)}${t.repetir !== "nao" ? ", repetindo: " + t.repetir.replace("_", " ") : ""}.`;
  }

  // ---------- eventos para a tela do app
  evento(c, tipo, texto, extra = {}) { c.eventos.push({ tipo, texto: String(texto ?? ""), t: agora(), ...extra }); if (c.eventos.length > MAX_EVENTOS) c.eventos.splice(0, c.eventos.length - MAX_EVENTOS); }
  async novidade(conversa, texto) { const l = (await this.st.get("novidades")) || []; l.unshift({ conversa, texto, t: agora() }); await this.st.put("novidades", l.slice(0, 30)); }
  rotulo(nome, a = {}) {
    const r = { pesquisar_web: `Pesquisando: ${a.consulta || ""}`, ler_pagina: `Lendo ${a.url || "página"}`, memoria_salvar: `Guardando na memória: ${a.titulo || ""}`, memoria_buscar: "Consultando a memória", criar_arquivo: `Criando ${a.nome || "arquivo"}`,
      agendar_tarefa: "Agendando tarefa", gmail_buscar: `Procurando e-mails${a.consulta ? ": " + a.consulta : ""}`, gmail_ler: "Lendo e-mail", gmail_enviar: "Enviar e-mail (Gmail)", agenda_eventos: "Vendo a agenda", agenda_criar: "Criar compromisso",
      drive_buscar: `Procurando no Drive: ${a.consulta || ""}`, drive_ler: "Lendo arquivo do Drive", outlook_buscar: "Procurando e-mails (Outlook)", outlook_ler: "Lendo e-mail (Outlook)", outlook_enviar: "Enviar e-mail (Outlook)",
      calendario_eventos: "Vendo o calendário", onedrive_buscar: "Procurando no OneDrive", github_repos: "Listando repositórios", github_issues: `Issues de ${a.repo || ""}`, github_execucoes: `Execuções do Actions em ${a.repo || ""}`, github_criar_issue: "Criar issue no GitHub" }[nome];
    return String(r || nome).slice(0, 160);
  }
  resumoPendente(call) {
    const F = FERRAMENTAS[call.function?.name]; let a = {}; try { a = JSON.parse(call.function?.arguments || "{}"); } catch {}
    return { nome: call.function?.name, titulo: this.rotulo(call.function?.name, a), texto: F?.resumo ? F.resumo(a) : JSON.stringify(a).slice(0, 600) };
  }
  async salvar(c) {
    if (JSON.stringify(c).length > 1_500_000) { c.msgs = c.msgs.slice(-40).map((m) => m.role === "tool" ? { ...m, content: String(m.content).slice(0, 1500) } : m); while (c.msgs[0]?.role === "tool") c.msgs.shift(); }
    await this.st.put("conv:" + c.id, c);
    const l = ((await this.st.get("convs")) || []).filter((x) => x.id !== c.id);
    l.unshift({ id: c.id, titulo: c.titulo, estado: c.estado, t: agora() });
    await this.st.put("convs", l.slice(0, 100));
  }
}

function proximaVez(t, tz) {
  if (t.repetir === "nao") return 0;
  let q = t.quando; const passo = t.repetir === "semanal" ? 7 * 864e5 : 864e5;
  do { q += passo; if (t.repetir === "dias_uteis") { while ([0, 6].includes(new Date(q + deslocamento(q, tz)).getUTCDay())) q += 864e5; } } while (q <= agora());
  return q;
}

export const _teste = { FERRAMENTAS, localParaMs, proximaVez, jsonDoTexto, pesquisar };
