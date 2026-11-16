@echo off
chcp 65001 >nul
cd /d "%~dp0servidor-de-licencas"
echo Publicando o servidor de licencas...
call npx wrangler deploy
echo.
echo Pronto. Pode fechar esta janela.
pause
