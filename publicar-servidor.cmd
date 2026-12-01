@echo off
chcp 65001 >nul
cd /d "%~dp0servidor-de-licencas"
if not defined CLOUDFLARE_API_TOKEN for /f "usebackq delims=" %%t in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0carregar-token-cloudflare.ps1"`) do set "CLOUDFLARE_API_TOKEN=%%t"
if not defined CLOUDFLARE_API_TOKEN (
  echo.
  echo  [!!] Falta o token do Cloudflare. Rode antes o guardar-token-cloudflare.cmd ^(uma vez so^).
  echo.
  pause
  exit /b 1
)
echo Publicando o servidor de licencas...
call npx wrangler deploy
echo.
echo Pronto. Pode fechar esta janela.
pause
