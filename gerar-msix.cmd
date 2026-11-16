@echo off
chcp 65001 >nul
title Gerar pacote da Microsoft Store
cd /d "%~dp0"
node gerar-msix.mjs
echo.
pause
