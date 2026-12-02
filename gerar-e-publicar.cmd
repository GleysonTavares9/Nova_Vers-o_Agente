@echo off
chcp 65001 >nul
title Gerar e publicar a versao nova
cd /d "%~dp0"
echo.
echo  Conferindo o numero da versao...
node subir-versao.mjs
if errorlevel 1 goto fim
echo.
echo  Gerando o instalador novo (leva alguns minutos, nao feche esta janela)...
node gerar-instalador.mjs
if errorlevel 1 goto fim
echo.
echo  Publicando para o site e para a atualizacao automatica dos clientes...
node publicar-versao.mjs
:fim
echo.
pause
