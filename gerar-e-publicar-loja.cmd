@echo off
chcp 65001 >nul
title Gerar e publicar a versao da Microsoft Store
cd /d "%~dp0"
if not exist assinar.cmd (
  echo.
  echo  [!!] Falta o assinar.cmd: a Microsoft Store so aceita instalador com assinatura digital.
  echo       Veja o arquivo assinar-exemplo.cmd.
  echo.
  pause
  exit /b 1
)
echo.
echo  Conferindo o numero da versao...
node subir-versao.mjs
if errorlevel 1 goto fim
echo.
echo  Gerando o instalador assinado (leva alguns minutos, nao feche esta janela)...
node gerar-instalador.mjs
if errorlevel 1 goto fim
echo.
echo  Publicando com endereco fixo para a Microsoft Store...
node publicar-versao.mjs --loja
:fim
echo.
pause
