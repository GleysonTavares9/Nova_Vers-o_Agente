# Central de Agentes — como montar a partir do GitHub

O GitHub guarda **todo o código**. O que é grande ou privado fica fora e é recriado por um script:

| Fica fora do GitHub | Como volta |
|---|---|
| Motor (`motor/node_modules`, ~versão travada em `motor/package-lock.json`) | `preparar-motor.cmd` |
| Plugin do WhatsApp do número (`motor/casa/.openclaw/npm`) | `preparar-motor.cmd` |
| Configurações, chaves, PIN, licenças (`config.json`, `*.pem`) | Ficam só no seu PC — faça backup à parte |
| Conversas, arquivos e sessões (`dados/`, `canais/`, `meus-arquivos/`, `motor/casa/`) | São de cada computador |

## Montar num PC novo
1. Instale o **Node 24 LTS** (24.22.1 ou mais novo) e o **Git**.
2. `git clone https://github.com/GleysonTavares9/CentralAgentes.git` (ou baixe o ZIP e extraia).
3. Dois cliques em **`preparar-motor.cmd`** → instala o motor 2026.10.9 e o plugin do WhatsApp e confere todos os arquivos. Precisa terminar com **[OK] Tudo pronto**.
4. Copie o seu `config.json` de backup para a pasta (chaves das IAs, PIN do dono, Stripe).
5. Abra com **`iniciar.cmd`**.

## Gerar e publicar a versão para os clientes
- **`gerar-e-publicar.cmd`** → antes de montar ele roda a conferência; se faltar motor, plugin ou arquivo, ele prepara sozinho ou **recusa gerar** (nunca sai instalador incompleto).
- Servidor de licenças / site / portal do suporte (`servidor-de-licencas/`): **`publicar-servidor.cmd`**.

## Subir as alterações
- **`subir-git.cmd`** → confere o pacote, bloqueia senhas/chaves e arquivos privados, faz o commit com a versão, sincroniza e envia.

## Módulos principais
- `servidor.mjs` (Central, API, aviso verde), `motor.mjs` (motor do agente, regras/SOUL), `canais.mjs` (WhatsApp/Telegram),
  `suporte.mjs` (suporte remoto: acesso autônomo, console do técnico, agente híbrido), `remoto.mjs` (túnel Cloudflare),
  `marca.mjs` (marca, licença e gerador de instalador), `servidor-de-licencas/worker.js` (licenças, site, portal `/suporte`).
