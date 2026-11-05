# Guia de publicação — Central de Agentes (licenças, IA e instalador)

Faça na ordem. Use o **modo de teste** do Stripe até o fim; depois repita a Parte D no modo real.

## Parte A — Servidor de licenças na Cloudflare (grátis)

1. Crie uma conta em **dash.cloudflare.com** (e-mail e senha seus).
2. Abra a pasta `C:\Users\GleysonMiranda\Downloads\central-de-agentes\central-de-agentes\servidor-de-licencas`. Clique na **barra de endereço** do Explorador de Arquivos, digite `cmd` e aperte **Enter**. Abre uma janela preta já nessa pasta.
3. Digite e aperte Enter: `npx wrangler login`. Se perguntar "Ok to proceed?", digite `y`. O navegador abre: clique em **Allow**. Volte para a janela preta.
4. Digite: `npx wrangler kv namespace create LICENSES`. Vai aparecer uma linha com `id = "abc123..."`. **Copie só o código entre aspas.**
5. Na mesma pasta, clique com o botão direito em `wrangler.toml` → **Abrir com → Bloco de Notas**.
   - Troque `COLE_O_ID_DO_KV_AQUI` pelo código copiado.
   - Troque `Central de Agentes` (em `APP_NAME`) pelo nome do seu app.
   - Salve (Ctrl+S) e feche.
6. Na Central: **Configurações → Administração → Pagamentos e licenças** (digite seu PIN) → **Criar chaves** → **Copiar chave privada**.
7. Na janela preta: `npx wrangler secret put PRIVATE_KEY`. Quando pedir o valor, **cole com o botão direito** e aperte Enter.
8. Chaves das IAs que os clientes vão usar (as suas). Para cada chave que você tiver, rode o comando e cole a chave quando pedir:
   - `npx wrangler secret put GEMINI_KEY` (pegue em aistudio.google.com/apikey)
   - `npx wrangler secret put GROQ_KEY` (console.groq.com/keys)
   - `npx wrangler secret put ANTHROPIC_KEY` (console.anthropic.com — chave de API paga; a assinatura Claude Pro é pessoal e não serve para os clientes)
   - Opcionais: `OPENAI_KEY`, `CEREBRAS_KEY`, `SAMBANOVA_KEY`, `OPENROUTER_KEY`
   - Mínimo para funcionar: **uma** chave. Recomendado: Gemini + Groq + Anthropic.
9. Publique: `npx wrangler deploy`. No fim aparece um endereço, ex.: `https://licencas-central.SEU-USUARIO.workers.dev`. **Copie.**
10. Teste: abra esse endereço no navegador. Deve aparecer `{"ok":true,"servico":"licencas"}`.

## Parte B — Central (sua área de dono)

Em **Configurações → Administração → Pagamentos e licenças**:

11. **Endereço do servidor de licenças:** cole o endereço do passo 9.
12. **Dias de teste grátis:** ex.: 7.
13. Ligue **Exigir licença na versão de cliente**.
14. **Modelos da sua marca:** ajuste nome/descrição de Rápido, Padrão e Avançado e marque em quais planos cada um fica liberado (nenhum marcado = todos).
15. **Contato para suporte:** seu e-mail ou WhatsApp.
16. Clique em **Salvar pagamentos**.

## Parte C — Stripe: produtos e links

No painel do Stripe (stockline.com.br), com **Modo de teste** ligado:

17. **Catálogo de produtos → Criar produto**: nome "Pro", preço **R$ 49,00**, **Recorrente**, **Mensal** → Salvar. Repita para "Empresa" (R$ 199,00).
    - O produto "IA LOCAL – Soberana Intelligence" (R$ 997, pagamento único) também serve: vira licença vitalícia.
18. **Pagamentos → Links de pagamento → + Novo** → escolha o produto "Pro" → aba **Após o pagamento**: pode deixar "Mostrar página de confirmação" → **Criar link** → copie o endereço `https://buy.stripe.com/...`. Repita para "Empresa".
19. Na Central (**Pagamentos e licenças**), cole cada link no campo **Link de pagamento do Stripe** do plano correspondente (nome, preço e o que inclui também ficam ali) → **Salvar pagamentos**.

## Parte D — Stripe: webhook (aviso de pagamento para o servidor)

20. Stripe → **Desenvolvedores → Webhooks** (em algumas contas: **Workbench → Webhooks / Destinos de eventos**) → **Adicionar endpoint / Adicionar destino**.
21. **URL do endpoint:** o endereço do passo 9 + `/webhook`, ex.: `https://licencas-central.SEU-USUARIO.workers.dev/webhook`.
22. **Eventos** (selecione estes 5): `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed` → **Adicionar**.
23. Na página do webhook criado, clique em **Revelar** no **Segredo de assinatura** (começa com `whsec_`) e copie.
24. Na janela preta: `npx wrangler secret put STRIPE_WEBHOOK_SECRET` → cole → Enter.

## Parte E — Gerar e testar o instalador

25. Na Central: **Administração → Clientes e instalador** → escolha as seções que o cliente vê → **Gerar instalador**. Em 1 a 3 minutos aparece "Pronto". Clique em **Abrir pasta dos instaladores**.
26. Teste em **outro computador** (ou um PC de teste): instale, abra, confirme que aparece só a sua marca e que o teste grátis responde.
27. Em **Configurações → Cobrança**, clique em **Assinar** → pague com o cartão de teste do Stripe `4242 4242 4242 4242`, qualquer data futura e qualquer CVC. Volte ao app: em alguns segundos aparece "Licença ativada".

## Parte F — Ir para o real

28. No Stripe, desligue o **Modo de teste** e refaça os passos 17 a 24 no modo real (os links e o segredo do webhook mudam).
29. Cole os links reais na Central, salve e **gere o instalador de novo**.

## Ajustes opcionais (no `wrangler.toml`, depois `npx wrangler deploy`)
- Limite de pedidos por dia: `LIMITS = '{"teste":60,"pro":1500,"empresa":5000,"*":1500}'`
- Computadores por licença: `MAX_MACHINES = "2"`
- Dias de teste: `TRIAL_DAYS = "7"`

## Sobre o aviso do Windows
Sem certificado de assinatura, quem **baixa** o instalador vê "O Windows protegeu o computador" → **Mais informações → Executar assim mesmo** (só na primeira vez). Entregando por pendrive ou rede interna, normalmente não aparece.
