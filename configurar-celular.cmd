@echo off
chcp 65001 >nul
title Configurar acesso pelo celular
cd /d "%~dp0"
echo.
echo  Criando o endereco fixo para usar a Central pelo celular...
echo  (a Central precisa estar aberta)
node configurar-celular.mjs %*
echo.
pause
