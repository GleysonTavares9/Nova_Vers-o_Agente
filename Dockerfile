FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PORT=4173 \
    CDA_DATA=/app/data \
    PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-minimal \
    curl \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && ln -sf /usr/bin/python3 /usr/bin/python

COPY package.json servidor.mjs cerebro.mjs motor.mjs navegador.mjs canais.mjs remoto.mjs suporte.mjs marca.mjs xlsx.mjs atualizador.mjs bootstrap.mjs leitor-planilha.mjs index.html ./
COPY .env.example ./

RUN mkdir -p /app/data /app/data/dados /app/data/meus-arquivos

EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:${PORT}/api/healthz || exit 1

CMD ["node", "servidor.mjs"]

