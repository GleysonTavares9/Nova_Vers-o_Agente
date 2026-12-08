@echo off
chcp 65001 >nul
title Chaves dos conectores (Google, Microsoft, Meta, GitHub)
cd /d "%~dp0servidor-de-licencas"
if not defined CLOUDFLARE_API_TOKEN for /f "usebackq delims=" %%t in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0carregar-token-cloudflare.ps1"`) do set "CLOUDFLARE_API_TOKEN=%%t"
if not defined CLOUDFLARE_API_TOKEN (
  echo.
  echo  [!!] Falta o token do Cloudflare. Rode antes o guardar-token-cloudflare.cmd ^(uma vez so^).
  echo.
  pause
  exit /b 1
)
echo.
echo  Guarda no SEU servidor as chaves dos aplicativos de login dos conectores.
echo  Elas ficam so no servidor: nunca vao para o PC dos clientes.
echo  Endereco de retorno para cadastrar em cada servico:
echo      https://agentes.stockline.com.br/oauth/retorno
echo.
echo  Para cada chave: responda S, depois cole o valor quando pedir e tecle Enter.
echo  Responda N para pular (ex.: servico que voce ainda nao criou).
echo.
for %%N in (GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET MICROSOFT_CLIENT_ID MICROSOFT_CLIENT_SECRET META_APP_ID META_APP_SECRET GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET) do call :uma %%N
echo.
echo  Pronto. As chaves valem na hora (nao precisa publicar de novo).
echo  Confira em: https://agentes.stockline.com.br/oauth/provedores
echo.
pause
exit /b 0
:uma
set "R="
set /p "R=  Cadastrar %1 agora? (S/N) "
if /i not "%R%"=="S" exit /b 0
call npx wrangler secret put %1
exit /b 0
