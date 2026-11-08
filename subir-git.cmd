@echo off
chcp 65001 >nul
title Subir para o GitHub
cd /d "%~dp0"
node subir-git.mjs
echo.
pause
