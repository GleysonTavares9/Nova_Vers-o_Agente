// Central de Agentes — conector do WhatsApp da EMPRESA (servidor MCP local, sem pacotes extras).
// As mensagens ficam na Central (whatsapp-empresa.mjs); aqui só repassamos os pedidos do agente para ela.
const PORTA = (() => { const i = process.argv.indexOf("--porta"); return i > 0 ? Number(process.argv[i + 1]) : 4178; })();

async function chamar(nome, argumentos) {
  const r = await fetch(`http://127.0.0.1:${PORTA}/api/whatsapp-empresa/ferramenta`, {
    method: "POST", headers: { "content-type": "application/json", "x-central": "1" },
    body: JSON.stringify({ nome, argumentos }), signal: AbortSignal.timeout(90000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ("Central respondeu " + r.status));
  return j.texto || "";
}

const TOOLS = [
  { name: "whatsapp_empresa_conversas", annotations: { readOnlyHint: true, openWorldHint: true },
    description: "Lista as conversas recentes do WhatsApp DA EMPRESA (o número corporativo conectado em Conectores), com quem falou, quantas mensagens estão sem resposta e a última mensagem. Use quando o dono perguntar das mensagens/conversas do WhatsApp da empresa ou do corporativo. so_sem_resposta=true mostra só as que esperam resposta.",
    inputSchema: { type: "object", properties: { quantidade: { type: "number" }, so_sem_resposta: { type: "boolean" }, texto: { type: "string", description: "filtra pelo nome do contato/grupo" } } } },
  { name: "whatsapp_empresa_ler", annotations: { readOnlyHint: true, openWorldHint: true },
    description: "Lê as mensagens de UMA conversa do WhatsApp da empresa. conversa = nome do contato ou grupo, número com DDD ou o id que aparece em whatsapp_empresa_conversas. desde = 'AAAA-MM-DD' (opcional).",
    inputSchema: { type: "object", properties: { conversa: { type: "string" }, quantidade: { type: "number" }, desde: { type: "string" } }, required: ["conversa"] } },
  { name: "whatsapp_empresa_buscar", annotations: { readOnlyHint: true, openWorldHint: true },
    description: "Procura um texto em todas as conversas do WhatsApp da empresa (padrão: últimos 30 dias).",
    inputSchema: { type: "object", properties: { texto: { type: "string" }, dias: { type: "number" } }, required: ["texto"] } },
  { name: "whatsapp_empresa_enviar", annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    description: "Envia uma mensagem de texto pelo WhatsApp DA EMPRESA. OBRIGATÓRIO: antes, mostre ao dono o nome/número do destinatário e o texto EXATO e espere ele confirmar; só então chame com confirmado=true. Nunca envie por conta própria nem para quem o dono não pediu. conversa = nome, número com DDD ou id.",
    inputSchema: { type: "object", properties: { conversa: { type: "string" }, texto: { type: "string" }, confirmado: { type: "boolean" } }, required: ["conversa", "texto", "confirmado"] } },
];
const MAPA = { whatsapp_empresa_conversas: "conversas", whatsapp_empresa_ler: "ler", whatsapp_empresa_buscar: "buscar", whatsapp_empresa_enviar: "enviar" };

const responder = (id, result, error) => process.stdout.write(JSON.stringify(error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result }) + "\n");
async function tratar(msg) {
  const { id, method, params } = msg;
  if (method === "initialize") return responder(id, { protocolVersion: params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "central-whatsapp-empresa", version: "1.0.0" } });
  if (method === "ping") return responder(id, {});
  if (method === "tools/list") return responder(id, { tools: TOOLS });
  if (method === "tools/call") {
    try {
      const n = MAPA[params?.name]; if (!n) throw new Error("Ferramenta desconhecida: " + params?.name);
      return responder(id, { content: [{ type: "text", text: String(await chamar(n, params?.arguments || {})) }] });
    } catch (e) { return responder(id, { content: [{ type: "text", text: "Erro: " + (e?.message || e) }], isError: true }); }
  }
  if (id !== undefined && id !== null) responder(id, null, { code: -32601, message: "Método não suportado: " + method });
}
let entrada = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => { entrada += d; let i; while ((i = entrada.indexOf("\n")) >= 0) { const l = entrada.slice(0, i).trim(); entrada = entrada.slice(i + 1); if (!l) continue; try { tratar(JSON.parse(l)); } catch {} } });
process.stdin.on("end", () => process.exit(0));
