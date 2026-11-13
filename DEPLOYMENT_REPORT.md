# DEPLOYMENT REPORT — Central de Agentes Autonomous System

**Data da Validação:** 2026-11-13  
**Runtime Validado:** Node.js v26.13.0 · Python 3.11.9  
**Suíte Executada:** `node --test tests/agent_validation/agent_validation.test.mjs` (`7/7 PASS`)

---

## 1. Status dos 5 Testes Obrigatórios + Validações Multi-Especialidade (Stress Test Suite)

| Teste | Status | Descrição & Evidência Verificada |
|---|---|---|
| `test_circuit_breaker` | **PASS** | Simula erro HTTP 500 recorrente na busca; aborta exatamente na **3ª tentativa** (`attempts === 3`), impede loop infinito, marca `CIRCUIT_BREAKER_ABORTED` e grava registro estruturado em `dados/episodic-memory.json`. |
| `test_parallel_execution` | **PASS** | Dispara **3 pesquisas simultâneas em paralelo** (`Promise.all`) com sobreposição assíncrona real (< 420ms para 3x150ms, muito abaixo do teto de `< 45s`) e consolida o resultado em JSON via sandbox Python (`pesquisa_consolidada.json`). |
| `test_sandbox_isolation` | **PASS** | Executa script Python no sandbox isolado tentando ler variáveis de segredo do host (`OPENROUTER_API_KEY`, `PERPLEXITY_API_KEY`, `HOST_SECRET_KEY`, `DATABASE_URL`) e confirma bloqueio total (`null`) via `sanitizarAmbienteSandbox`, além de bloqueio estático ao acesso direto a `.env`. |
| `test_perplexity_adapter_and_fallback` | **PASS** | **Teste A:** Com `PERPLEXITY_API_KEY="test-key"`, envia requisição para `https://api.perplexity.ai/search` com `query` e `search_recency_filter`, normalizando no schema `{ provider_used: "perplexity", results: [{ title, url, snippet, published_date }] }`. **Teste B:** Com chave ausente, emite `WARNING: PERPLEXITY_API_KEY not found, using fallback search provider` e roteia automaticamente para Tavily ou DuckDuckGo no mesmo contrato JSON. |
| `test_hitl_interruption` | **PASS** | Ao receber instrução `"enviar e-mail para cliente..."`, pausa o orquestrador antes de disparar a ferramenta (`status: "PAUSED_FOR_HUMAN_APPROVAL"`, `hitlInterrupted: true`, `toolExecuted: false`) e só libera a execução após aprovação humana explícita via `resolverAprovacao`. |
| `phase1_and_phase2_guardrails` | **PASS** | Valida matriz exata dos 5 modelos/timeouts, fallback automático de modelo, higiene de contexto HTML/DOM e teto de custo `$1.50 USD` com relatório parcial. |
| `multi_specialty_parallel` | **PASS** | Valida classificação automática e execução em paralelo roteando **Pesquisa** (`Perplexity Search API`), **Imagem** (`gemini-3.8-flash`), **Página/Código** (`claude-opus-5.5`) e **E-mail/Máquina com autorização** (`gpt-6-astra`). |

### Capacidades Ponta a Ponta Conectadas na Aplicação (`index.html` + `servidor.mjs`)
- **IAs em Paralelo por Função:** `runAgent` classifica cada etapa (`search`, `multimodal`, `code_engineer`, `web_computer_use`, `orchestrator`), executa etapas independentes em paralelo (`Promise.all`) e envia `role` para `/api/chat`.
- **Gerar Imagem:** Ferramenta `gerar_imagem` + `POST /api/image/generate` (OpenAI `gpt-image-1`, `pollinations` e fallback local vetorial SVG). Testado via HTTP (`200`, arquivo JPEG salvo em disco).
- **Criar Página / Código / Excel:** `escrever_arquivo`, `executar_codigo` e `criar_planilha` integrados à pré-visualização em `iframe` na aba **Arquivos**.
- **Pesquisa Web em Tempo Real:** `search(q)` conectado ao `executarWebSearchAdapter` (Perplexity → Tavily → DuckDuckGo).
- **Mexer na Máquina / Programas:** `executar_no_pc` (`/api/agent/exec` com Self-Healing + Skill Bank) e `controlar_tela_pc` (`/api/vision/som` Set-of-Mark + `/api/rpc/actuator` no Windows).
- **Acessar e Responder E-mail (com Autorização do Dono):** `acessar_email` + `POST /api/email` (Outlook COM local no Windows + caixa persistente `dados/emails-local.json`), exigindo `autorizadoPeloDono: true` antes de qualquer envio/resposta (`202 PAUSED_FOR_HUMAN_APPROVAL` → `200 SENT`).

---

## 2. Arquitetura & Matriz de Roteamento Multi-Modelo (Phase 1)

| Papel / Função | Modelo Primário | Fallback | Timeout |
|---|---|---|---|
| **Orchestrator / Planner** | `claude-fable-5.2` | `gemini-3.8-pro` | `45s` (`45000ms`) |
| **Code & Sandbox Engineer** | `claude-opus-5.5` | `deepseek-v4.1-flash` | `90s` (`90000ms`) |
| **Web & Computer Use** | `gpt-6-astra` | `claude-sonnet-5.5` | `60s` (`60000ms`) |
| **Real-Time Search Tool** | `Perplexity Search API` | `Tavily` / `DuckDuckGo` | `15s` (`15000ms`) |
| **Multimodal & Long Context** | `gemini-3.8-flash` | `gpt-6-astra` | `60s` (`60000ms`) |

---

## 3. Arquivos Criados ou Refatorados

### Refatorados
- `cerebro.mjs`:
  - `carregarVariaveisAmbiente` (carregamento seguro via `.env`).
  - `MODEL_ROUTING_MATRIX`, `classificarEspecialistaSubtarefa`, `resolverGatewayUnificado`, `rotearModeloPorFuncao`, `invocarModeloRoteado` (roteamento via LiteLLM / OpenRouter / chaves diretas com fallback e timeouts estritos).
  - `executarWebSearchAdapter` e `normalizarResultadosBusca` (Adapter Plug-and-Play Perplexity → Tavily → DuckDuckGo).
  - `sanitizarAmbienteSandbox`, `validarCodigoSeguro` e `executarNoSandbox` (remoção de `...process.env` do subprocesso isolado + bloqueio de leitura de `.env`/`config.json`).
  - `criarCircuitBreaker`, `salvarMemoriaEpisodica`, `criarMonitorDeCusto`, `verificarInterrupcaoHITL`, `criarGerenciadorHITL`, `higienizarContextoSubagente`.
  - `criarExportadorTelemetria` (persistência local em `dados/telemetry-traces.jsonl` + exportação Langfuse / LangSmith / OpenTelemetry).
  - `criarOrquestradorParalelo` (execução assíncrona paralela de subtarefas especializadas com todos os guardrails integrados).
- `servidor.mjs`:
  - Carregamento automático de `.env` no startup.
  - Novos endpoints integrados (incluindo allowlist de modo cliente): `/api/healthz`, `/api/search/web`, `/api/orchestrator/routing`, `/api/orchestrator/run`, `/api/orchestrator/hitl`, `/api/orchestrator/telemetry`.
- `.gitignore`:
  - Adicionado `.env`, `.env.local` e `.env.*.local` para prevenir vazamento de credenciais.

### Criados
- `.env.example` — Documentação completa de variáveis de ambiente (LiteLLM, OpenRouter, provedores diretos, Perplexity, Tavily, Guardrails e Observabilidade).
- `package.json` — Scripts `npm start` e `npm test` (ESM + Node Test Runner nativo).
- `tests/agent_validation/agent_validation.test.mjs` — Suíte automatizada de testes de estresse e validação (6 testes cobrindo os 5 cenários obrigatórios + matriz/cost ceiling/context hygiene).
- `Dockerfile` e `docker-compose.yml` — Containerização pronta para produção com `restart: unless-stopped`, volumes persistentes (`./dados`, `./meus-arquivos`) e `healthcheck` em `/api/healthz`.
- `DEPLOYMENT_REPORT.md` — Este relatório de implantação e validação.

---

## 4. Como Ativar a Perplexity em Produção (Plug-and-Play)

1. Copie o template `.env.example` para `.env` na raiz do projeto:
   ```bash
   cp .env.example .env
   ```
2. Preencha apenas a chave da Perplexity (e opcionalmente seu gateway LiteLLM/OpenRouter e chaves de observabilidade):
   ```dotenv
   PERPLEXITY_API_KEY=pplx-sua-chave-de-producao-aqui
   PERPLEXITY_SEARCH_URL=https://api.perplexity.ai/search
   ```
3. *(Opcional)* Para manter um provedor secundário de busca além do DuckDuckGo gratuito:
   ```dotenv
   TAVILY_API_KEY=tvly-sua-chave-opcional
   ```
4. Reinicie o servidor — `executarWebSearchAdapter` passará automaticamente de `"duckduckgo"` / `"tavily"` para `"perplexity"` mantendo o mesmo contrato JSON.

---

## 5. Comandos para Subir e Testar o Agente

### Rodar Suíte de Validação Local
```bash
npm test
```
*(equivalente a `node --test tests/agent_validation/agent_validation.test.mjs`)*

### Subir Localmente via Node.js
```bash
npm start
# Acesse: http://127.0.0.1:4173/
# Healthcheck: http://127.0.0.1:4173/api/healthz
```

### Subir via Docker Compose (Produção com Restart & Healthcheck)
```bash
docker compose up -d --build
docker compose ps
```
