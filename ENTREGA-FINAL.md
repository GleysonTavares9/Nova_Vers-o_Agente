# Central de Agentes — entrega final

Pacote fonte atualizado com bootstrap, licenciamento, enrollment por QR e integração do Worker.

## Uso do pacote

Para abrir a Central no Windows, use `iniciar.cmd`. No macOS/Linux, use `iniciar.command`.

O pacote não inclui `node_modules`, dados locais, logs, instaladores compilados, `.git` ou chaves privadas. O bootstrap instala as dependências usando o lockfile.

## Enrollment por QR

1. Publique o Worker em `servidor-de-licencas`.
2. Acesse `/enroll` no domínio publicado.
3. Informe uma licença ativa e gere o QR.
4. No computador remoto, abra Configurações/Cobrança e cole o conteúdo do QR.
5. O QR expira em 10 minutos e só pode ser usado uma vez.

## Publicação do Worker

```bash
cd servidor-de-licencas
npx wrangler login
npx wrangler secret put PRIVATE_KEY
npx wrangler secret put STRIPE_WEBHOOK_SECRET
npx wrangler deploy
```

## Testes

```bash
node --check marca.mjs
node --check servidor.mjs
node --check bootstrap.mjs
node --check servidor-de-licencas/worker.js
npm --prefix motor ci --dry-run --ignore-scripts --no-audit --no-fund
```
