@echo off
chcp 65001 >nul
cd /d "%~dp0servidor-de-licencas"
echo Publicando o site e o servidor de licencas...
call npx --yes wrangler deploy
echo.
echo Site:        https://agentes.stockline.com.br
echo Termos:      https://agentes.stockline.com.br/termos
echo Privacidade: https://agentes.stockline.com.br/privacidade
echo (o endereco novo pode levar alguns minutos para abrir na primeira vez)
pause
