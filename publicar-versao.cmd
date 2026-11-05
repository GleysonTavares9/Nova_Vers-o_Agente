@echo off
chcp 65001 >nul
title Publicar versao
cd /d "%~dp0"
node publicar-versao.mjs
echo.
pause
