@echo off
chcp 65001 >nul
title Configurar tudo
cd /d "%~dp0"
echo.
echo  Configurando o servidor de licencas, testando a IA e gerando os instaladores...
echo  (leva alguns minutos; nao feche esta janela)
node configurar.mjs
echo.
pause
