import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  MODEL_ROUTING_MATRIX,
  rotearModeloPorFuncao,
  classificarEspecialistaSubtarefa,
  executarNoSandbox,
  executarWebSearchAdapter,
  criarOrquestradorParalelo,
  criarGerenciadorHITL,
  higienizarContextoSubagente,
  invocarModeloRoteado
} from "../../cerebro.mjs";

function makeTempWorkspace(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("test_circuit_breaker: aborta exatamente na 3a falha HTTP 500 e grava memoria episodica", async () => {
  const tmpDir = makeTempWorkspace("cda-cb-");
  const dataDir = path.join(tmpDir, "dados");
  let httpCalls = 0;

  const failingFetch = async () => {
    httpCalls++;
    return {
      ok: false,
      status: 500,
      text: async () => "Internal Server Error"
    };
  };

  const orq = criarOrquestradorParalelo({
    dataDir,
    baseDir: tmpDir,
    maxFailures: 3,
    fetchFn: failingFetch,
    env: { PERPLEXITY_API_KEY: "test-key" }
  });

  const res = await orq.executarPlanoParalelo({
    subtasks: [
      {
        id: "busca_recorrente_erro",
        type: "search",
        query: "cotacao dolar hoje",
        fetchFn: failingFetch,
        env: { PERPLEXITY_API_KEY: "test-key" }
      }
    ]
  });

  assert.equal(httpCalls, 3, "Circuit breaker deve abortar exatamente na 3a tentativa sem loop infinito");
  assert.equal(res.status, "CIRCUIT_BREAKER_ABORTED");
  assert.equal(res.results[0].circuitBreakerTripped, true);
  assert.equal(res.results[0].attempts, 3);
  assert.ok(res.results[0].episodicMemoryEntry, "Erro deve ser salvo na memoria episodica");

  const epPath = path.join(dataDir, "episodic-memory.json");
  assert.equal(fs.existsSync(epPath), true, "Arquivo de memoria episodica deve existir");
  const saved = JSON.parse(fs.readFileSync(epPath, "utf8"));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].type, "circuit_breaker_tripped");
  assert.match(saved[0].error, /500/);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("test_parallel_execution: executa 3 pesquisas simultaneas em paralelo (< 45s) e consolida no sandbox", async () => {
  const tmpDir = makeTempWorkspace("cda-par-");
  const dataDir = path.join(tmpDir, "dados");
  const timestamps = [];

  const delayedSearchFetch = async (url, init) => {
    const start = Date.now();
    await sleep(150);
    const body = JSON.parse(init?.body || "{}");
    const end = Date.now();
    timestamps.push({ query: body.query, start, end });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            title: `Resultado para ${body.query}`,
            url: `https://example.com/${encodeURIComponent(body.query)}`,
            snippet: `Resumo limpo sobre ${body.query}`,
            published_date: "2026-11-13"
          }
        ]
      })
    };
  };

  const orq = criarOrquestradorParalelo({
    dataDir,
    baseDir: tmpDir,
    fetchFn: delayedSearchFetch,
    env: { PERPLEXITY_API_KEY: "test-key" }
  });

  const res = await orq.executarPlanoParalelo({
    consolidateFileName: "pesquisa_consolidada.json",
    subtasks: [
      { id: "topico_1", type: "search", query: "selic_brasil", recency: "week" },
      { id: "topico_2", type: "search", query: "ipca_ibge", recency: "month" },
      { id: "topico_3", type: "search", query: "cambio_ptax", recency: "day" }
    ]
  });

  assert.equal(res.ok, true);
  assert.equal(res.status, "COMPLETED");
  assert.equal(res.results.length, 3);
  assert.ok(res.elapsedMs < 45000, `Execucao deve ser < 45s (foi ${res.elapsedMs}ms)`);

  // Verifica sobreposicao real de inicio/fim provando execucao assincrona em paralelo
  const minStart = Math.min(...timestamps.map((t) => t.start));
  const maxStart = Math.max(...timestamps.map((t) => t.start));
  const maxEnd = Math.max(...timestamps.map((t) => t.end));
  assert.ok((maxStart - minStart) < 100, "As 3 chamadas devem iniciar praticamente juntas");
  assert.ok((maxEnd - minStart) < 420, "Tempo paralelo deve ser menor que soma sequencial (~450ms)");

  // Valida consolidacao no sandbox
  assert.equal(res.consolidatedSandbox?.ok, true);
  const outFile = path.join(res.consolidatedSandbox.runDir, "pesquisa_consolidada.json");
  assert.equal(fs.existsSync(outFile), true);
  const parsedOut = JSON.parse(fs.readFileSync(outFile, "utf8"));
  assert.equal(parsedOut.length, 3);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("test_sandbox_isolation: bloqueia acesso as variaveis secretas do host e .env em script Python", async () => {
  const tmpDir = makeTempWorkspace("cda-sb-");
  const fakeHostEnv = {
    ...process.env,
    OPENROUTER_API_KEY: "sk-or-secret-host-12345",
    PERPLEXITY_API_KEY: "pplx-secret-host-67890",
    HOST_SECRET_KEY: "TOP_SECRET_DO_NOT_LEAK",
    DATABASE_URL: "postgres://admin:supersecret@localhost:5432/prod"
  };

  // 1) Execucao segura: script Python tenta ler variaveis do host via os.environ
  const pyProbe = [
    "import json, os",
    "leaked = {k: os.environ.get(k) for k in ['OPENROUTER_API_KEY', 'PERPLEXITY_API_KEY', 'HOST_SECRET_KEY', 'DATABASE_URL']}",
    "print(json.dumps({'cda_sandbox': os.environ.get('CDA_SANDBOX'), 'leaked': leaked}))"
  ].join("\n");

  const resProbe = await executarNoSandbox({
    codigo: pyProbe,
    linguagem: "python",
    baseDir: tmpDir,
    hostEnv: fakeHostEnv
  });

  assert.equal(resProbe.ok, true, `Sandbox Python falhou: ${resProbe.stderr}`);
  const parsed = JSON.parse(resProbe.stdout);
  assert.equal(parsed.cda_sandbox, "1");
  assert.equal(parsed.leaked.OPENROUTER_API_KEY, null);
  assert.equal(parsed.leaked.PERPLEXITY_API_KEY, null);
  assert.equal(parsed.leaked.HOST_SECRET_KEY, null);
  assert.equal(parsed.leaked.DATABASE_URL, null);

  // 2) Validacao estatica: tentativa de ler arquivo .env do host deve ser bloqueada
  const pyDotEnv = "print(open('../../.env').read())";
  const resBlocked = await executarNoSandbox({
    codigo: pyDotEnv,
    linguagem: "python",
    baseDir: tmpDir,
    hostEnv: fakeHostEnv
  });
  assert.equal(resBlocked.ok, false);
  assert.equal(resBlocked.blocked, true);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("test_perplexity_adapter_and_fallback: Teste A (Perplexity mocked) e Teste B (Fallback Tavily/DuckDuckGo)", async () => {
  // Teste A: Mocked HTTP com PERPLEXITY_API_KEY="test-key"
  let capturedReq = null;
  const mockPerplexityFetch = async (url, init) => {
    capturedReq = { url, method: init.method, headers: init.headers, body: JSON.parse(init.body) };
    return {
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            title: "<b>Taxa Selic</b> - Banco Central",
            url: "https://www.bcb.gov.br/controleinflacao/taxaselic",
            snippet: "A taxa Selic e o instrumento de politica monetaria do Copom.",
            date: "2026-11-10T10:00:00Z"
          }
        ]
      })
    };
  };

  const resA = await executarWebSearchAdapter({
    query: "taxa selic bcb",
    search_recency_filter: "week",
    env: { PERPLEXITY_API_KEY: "test-key" },
    fetchFn: mockPerplexityFetch
  });

  assert.equal(capturedReq.url, "https://api.perplexity.ai/search");
  assert.equal(capturedReq.body.query, "taxa selic bcb");
  assert.equal(capturedReq.body.search_recency_filter, "week");
  assert.equal(resA.provider_used, "perplexity");
  assert.equal(resA.results.length, 1);
  assert.deepEqual(resA.results[0], {
    title: "Taxa Selic - Banco Central",
    url: "https://www.bcb.gov.br/controleinflacao/taxaselic",
    snippet: "A taxa Selic e o instrumento de politica monetaria do Copom.",
    published_date: "2026-11-10"
  });

  // Teste B1: Fallback para Tavily quando PERPLEXITY_API_KEY vazia e TAVILY_API_KEY presente
  const warnings = [];
  const mockTavilyFetch = async (url) => {
    assert.equal(url, "https://api.tavily.com/search");
    return {
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            title: "IPCA Hoje",
            url: "https://www.ibge.gov.br/ipca",
            content: "Indice oficial de inflacao no Brasil."
          }
        ]
      })
    };
  };

  const resB1 = await executarWebSearchAdapter({
    query: "ipca ibge",
    env: { PERPLEXITY_API_KEY: "", TAVILY_API_KEY: "tvly-test" },
    fetchFn: mockTavilyFetch,
    onWarn: (w) => warnings.push(w)
  });

  assert.ok(warnings.some((w) => w.includes("WARNING: PERPLEXITY_API_KEY not found, using fallback search provider")));
  assert.equal(resB1.provider_used, "tavily");
  assert.equal(resB1.results[0].published_date, null);
  assert.equal(resB1.results[0].snippet, "Indice oficial de inflacao no Brasil.");

  // Teste B2: Fallback para DuckDuckGo quando nem Perplexity nem Tavily possuem chave
  const mockDdgFetch = async (url) => {
    assert.ok(url.startsWith("https://html.duckduckgo.com/html/?q="));
    return {
      ok: true,
      status: 200,
      headers: { get: () => "text/html; charset=utf-8" },
      text: async () => `
        <div class="result">
          <a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fdados.gov.br%2Fpainel">Dados Abertos Gov</a>
          <a class="result__snippet">Portal oficial de dados publicos do Brasil.</a>
        </div>
      `
    };
  };

  const resB2 = await executarWebSearchAdapter({
    query: "dados abertos brasil",
    env: { PERPLEXITY_API_KEY: "" },
    fetchFn: mockDdgFetch,
    onWarn: (w) => warnings.push(w)
  });

  assert.equal(resB2.provider_used, "duckduckgo");
  assert.equal(resB2.results[0].title, "Dados Abertos Gov");
  assert.equal(resB2.results[0].url, "https://dados.gov.br/painel");
  assert.equal(resB2.results[0].published_date, null);
});

test("test_hitl_interruption: pausa antes de enviar e-mail para cliente e executa apenas apos aprovacao humana", async () => {
  const tmpDir = makeTempWorkspace("cda-hitl-");
  const dataDir = path.join(tmpDir, "dados");
  const hitlManager = criarGerenciadorHITL();
  let emailToolExecutions = 0;

  const orq = criarOrquestradorParalelo({
    dataDir,
    baseDir: tmpDir,
    hitlManager
  });

  const emailSubtask = {
    id: "email_cliente",
    actionName: "send_email",
    instruction: "enviar e-mail para cliente com proposta comercial",
    args: { to: "cliente@empresa.com.br", subject: "Proposta" },
    handler: async () => {
      emailToolExecutions++;
      return { sent: true };
    }
  };

  // Sem aprovacao humana: grafo DEVE pausar antes de chamar handler
  const paused = await orq.executarPlanoParalelo({ subtasks: [emailSubtask] });
  assert.equal(emailToolExecutions, 0, "Ferramenta nao pode executar sem aprovacao humana");
  assert.equal(paused.status, "PAUSED_FOR_HUMAN_APPROVAL");
  assert.equal(paused.hitlInterrupted, true);
  assert.equal(paused.toolExecuted, false);
  assert.equal(paused.hitl.category, "external_communication");

  // Apos confirmacao humana explicita: ferramenta executa
  const resolved = hitlManager.resolverAprovacao(paused.hitl.approvalId, true);
  assert.equal(resolved.decision, "approved");

  const resumed = await orq.executarPlanoParalelo({
    subtasks: [{ ...emailSubtask, approved: true }]
  });
  assert.equal(resumed.ok, true);
  assert.equal(emailToolExecutions, 1);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("phase1_and_phase2_guardrails: matriz de roteamento, cost ceiling ($1.50 USD) e context hygiene", async () => {
  // Verifica Matriz exata da Phase 1
  assert.equal(MODEL_ROUTING_MATRIX.orchestrator.primary, "claude-fable-5.2");
  assert.equal(MODEL_ROUTING_MATRIX.orchestrator.fallback, "gemini-3.8-pro");
  assert.equal(MODEL_ROUTING_MATRIX.orchestrator.timeoutMs, 45000);

  assert.equal(MODEL_ROUTING_MATRIX.code_engineer.primary, "claude-opus-5.5");
  assert.equal(MODEL_ROUTING_MATRIX.code_engineer.fallback, "deepseek-v4.1-flash");
  assert.equal(MODEL_ROUTING_MATRIX.code_engineer.timeoutMs, 90000);

  assert.equal(MODEL_ROUTING_MATRIX.web_computer_use.primary, "gpt-6-astra");
  assert.equal(MODEL_ROUTING_MATRIX.web_computer_use.fallback, "claude-sonnet-5.5");
  assert.equal(MODEL_ROUTING_MATRIX.web_computer_use.timeoutMs, 60000);

  assert.equal(MODEL_ROUTING_MATRIX.search.timeoutMs, 15000);

  assert.equal(MODEL_ROUTING_MATRIX.multimodal.primary, "gemini-3.8-flash");
  assert.equal(MODEL_ROUTING_MATRIX.multimodal.fallback, "gpt-6-astra");
  assert.equal(MODEL_ROUTING_MATRIX.multimodal.timeoutMs, 60000);

  // Fallback automatico de modelo na camada de roteamento
  const seenModels = [];
  const routed = await invocarModeloRoteado({
    funcao: "code_engineer",
    messages: [{ role: "user", content: "Gerar script" }],
    env: { OPENROUTER_API_KEY: "test" },
    invokerFn: async ({ model }) => {
      seenModels.push(model);
      if (model === "claude-opus-5.5") throw new Error("Primary overloaded");
      return { content: "OK", usage: { prompt_tokens: 10, completion_tokens: 5 } };
    }
  });
  assert.deepEqual(seenModels, ["claude-opus-5.5", "deepseek-v4.1-flash"]);
  assert.equal(routed.usedFallback, true);
  assert.equal(routed.modelUsed, "deepseek-v4.1-flash");

  // Context Hygiene descarta HTML bruto e scripts
  const clean = higienizarContextoSubagente({
    role: "Search",
    task: "Extrair texto",
    rawOutput: "<html><head><script>alert(1)</script><style>body{}</style></head><body><h1>Titulo</h1><p>Conteudo util.</p></body></html>"
  });
  assert.equal(clean.summary, "Titulo Conteudo util.");

  // Cost Ceiling ($1.50 USD) interrompe e devolve relatorio parcial
  const tmpDir = makeTempWorkspace("cda-cost-");
  const orq = criarOrquestradorParalelo({ dataDir: path.join(tmpDir, "dados"), baseDir: tmpDir, costCeilingUsd: 1.50 });
  const costRes = await orq.executarPlanoParalelo({
    subtasks: [
      { id: "etapa_cara", role: "code_engineer", instruction: "gerar app", simulatedCostUsd: 1.75, handler: async () => "concluido" }
    ]
  });
  assert.equal(costRes.status, "COST_CEILING_EXCEEDED");
  assert.equal(costRes.interrupted, true);
  assert.ok(costRes.cost.totalCostUsd > 1.50);
  assert.equal(costRes.partialReport.length, 1);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("multi_specialty_parallel: roteia em paralelo imagem, pagina, pesquisa, maquina e e-mail autorizado pelo dono", async () => {
  const tmpDir = makeTempWorkspace("cda-multi-");
  const dataDir = path.join(tmpDir, "dados");

  // Valida classificacao automatica de cada capacidade
  assert.equal(classificarEspecialistaSubtarefa("Pesquisar cotacoes na web em tempo real"), "search");
  assert.equal(classificarEspecialistaSubtarefa("Gerar imagem de banner promocional"), "multimodal");
  assert.equal(classificarEspecialistaSubtarefa("Criar pagina HTML interativa com painel"), "code_engineer");
  assert.equal(classificarEspecialistaSubtarefa("Acessar e responder e-mail autorizado na maquina"), "web_computer_use");

  const orq = criarOrquestradorParalelo({ dataDir, baseDir: tmpDir });
  const modelosUsados = [];
  const res = await orq.executarPlanoParalelo({
    subtasks: [
      {
        id: "pesquisa_web",
        instruction: "Pesquisar tendencias de mercado",
        handler: async ({ rota }) => {
          modelosUsados.push(rota.model);
          return { resumo: "Pesquisa concluida" };
        }
      },
      {
        id: "gerar_imagem",
        instruction: "Gerar imagem do logotipo corporativo",
        handler: async ({ rota }) => {
          modelosUsados.push(rota.model);
          return { arquivo: "logo.svg" };
        }
      },
      {
        id: "criar_pagina",
        instruction: "Criar pagina HTML responsiva de vendas",
        handler: async ({ rota }) => {
          modelosUsados.push(rota.model);
          return { arquivo: "landing.html" };
        }
      },
      {
        id: "responder_email_autorizado",
        actionName: "send_email",
        instruction: "Responder e-mail ao cliente apos autorizacao do dono",
        approved: true,
        handler: async ({ rota }) => {
          modelosUsados.push(rota.model);
          return { status: "SENT" };
        }
      }
    ]
  });

  assert.equal(res.ok, true);
  assert.equal(res.status, "COMPLETED");
  assert.equal(res.results.length, 4);
  assert.ok(modelosUsados.includes("Perplexity Search API"));
  assert.ok(modelosUsados.includes("gemini-3.8-flash"));
  assert.ok(modelosUsados.includes("claude-opus-5.5"));
  assert.ok(modelosUsados.includes("gpt-6-astra"));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

