// Cérebro do Agente Desktop / Navegador Autônomo
// Roteiro de Validação e Aprimoramento: Payload de Visão em Base64, JSON Schema estruturado e Anti-loop.

export function criarDetectorAntiLoop() {
  let ultimaCoordenada = { x: 0, y: 0 };
  let contadorRepeticoes = 0;

  return function validarDecisao(decisaoIA) {
    if (!decisaoIA || typeof decisaoIA !== "object") return decisaoIA;

    if (decisaoIA.acao === "click") {
      const dx = Math.abs((decisaoIA.x || 0) - ultimaCoordenada.x);
      const dy = Math.abs((decisaoIA.y || 0) - ultimaCoordenada.y);

      if (dx < 5 && dy < 5) {
        contadorRepeticoes++;
        console.warn(`⚠️ Alerta Anti-loop: Tentativa de clique repetido pela ${contadorRepeticoes}ª vez nas coordenadas (${decisaoIA.x}, ${decisaoIA.y}).`);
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

      ultimaCoordenada = { x: decisaoIA.x || 0, y: decisaoIA.y || 0 };
    } else {
      contadorRepeticoes = 0;
    }

    return decisaoIA;
  };
}

/**
 * Invoca o cérebro multimodal do agente para decidir a próxima ação a partir da visão da tela.
 * @param {Array} historicoMensagens - Histórico acumulado da sessão
 * @param {string} printBase64 - Captura da tela em base64 (sem o prefixo data:image)
 * @param {object} opts - Opções (apiKey, model, baseUrl, detectorAntiLoop)
 */
export async function invocarCerebroDoAgente(historicoMensagens = [], printBase64 = "", opts = {}) {
  const apiKey = opts.apiKey || process.env.OPENROUTER_API_KEY || "";
  const baseUrl = (opts.baseUrl || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  const model = opts.model || "anthropic/claude-3.5-sonnet";
  const detector = opts.detector || criarDetectorAntiLoop();

  const promptSistema = {
    role: "system",
    content: `Você é um Agente Desktop Autônomo de Ação Geral.
Analise o estado atual da tela do usuário e decida o próximo passo físico para alcançar o objetivo.

DIRETRIZES DE EXECUÇÃO:
1. Calcule com precisão as coordenadas X e Y com base no posicionamento visual dos elementos.
2. Se a imagem atual for idêntica à anterior e o seu comando for o mesmo, mude a estratégia para evitar loops.
3. Responda única e exclusivamente no formato JSON especificado.`
  };

  const novaEntradaVisao = {
    role: "user",
    content: [
      { type: "text", text: "Aqui está o estado atual da minha área de trabalho/navegador. Qual a próxima ação?" },
      { type: "image_url", image_url: { url: `data:image/jpeg;base64,${printBase64}` } }
    ]
  };

  const mensagensLimpas = (Array.isArray(historicoMensagens) ? historicoMensagens : []).filter(m => m.role !== "system");
  const payloadMensagens = [promptSistema, ...mensagensLimpas, novaEntradaVisao];

  const payload = {
    model,
    messages: payloadMensagens,
    response_format: {
      type: "json_object",
      schema: {
        type: "object",
        properties: {
          pensamento: { type: "string", description: "Raciocínio interno do agente sobre o que fazer." },
          acao: {
            type: "string",
            enum: ["click", "type", "keypress", "scroll", "wait", "success", "fail"],
            description: "Ação nativa do sistema operacional / navegador a ser acionada."
          },
          x: { type: "number", description: "Coordenada X na tela (obrigatório para click)." },
          y: { type: "number", description: "Coordenada Y na tela (obrigatório para click)." },
          texto: { type: "string", description: "Conteúdo para digitação ou tecla de atalho." },
          tempoEspera: { type: "number", description: "Tempo em milissegundos para ações de aguardo." }
        },
        required: ["pensamento", "acao"]
      }
    }
  };

  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), opts.timeout || 35000);

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        "http-referer": "https://centraldeagentes.com.br",
        "x-title": "Central de Agentes Desktop"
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
    const parsed = JSON.parse(content);

    // Aplica mecanismo anti-loop de segurança antes de devolver ao executor
    return detector(parsed);

  } catch (erro) {
    console.error("⚠️ Falha de comunicação com o Cérebro do Agente:", erro.message);

    // Fallback estratégico: evita o travamento total do software desktop do usuário
    return {
      pensamento: "Detectei uma falha de conexão ou oscilação na API. Aguardando alguns segundos para reavaliar a tela.",
      acao: "wait",
      tempoEspera: 4000
    };
  }
}

