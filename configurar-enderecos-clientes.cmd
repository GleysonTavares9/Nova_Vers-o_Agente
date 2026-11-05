@echo off
chcp 65001 >nul
title Endereco fixo dos clientes
cd /d "%~dp0servidor-de-licencas"
echo.
echo  ENDERECO FIXO PARA O CELULAR DE CADA CLIENTE (central-xxxx.stockline.com.br)
echo.
echo  1. Vai abrir a pagina de tokens da Cloudflare. Clique em "Criar token" e
echo     depois em "Criar token personalizado" (Comecar). Preencha:
echo       Nome: Central - enderecos dos clientes
echo       Permissoes (3 linhas):
echo         Conta  ^| Cloudflare Tunnel ^| Editar
echo         Zona   ^| DNS               ^| Editar
echo         Zona   ^| Zona              ^| Ler
echo       Recursos de zona: Incluir ^| Zona especifica ^| stockline.com.br
echo     Clique em Continuar, Criar token e COPIE o token.
echo.
start "" "https://dash.cloudflare.com/profile/api-tokens"
pause
echo.
echo  2. Cole o token abaixo e aperte Enter (ele nao aparece na tela):
call npx --yes wrangler secret put CF_API_TOKEN
echo.
echo  3. Publicando o servidor...
call npx --yes wrangler deploy
echo.
echo  Pronto. Clientes com plano pago ganham o endereco fixo ao ligar o
echo  "Acesso de outro lugar" na Central deles.
pause
