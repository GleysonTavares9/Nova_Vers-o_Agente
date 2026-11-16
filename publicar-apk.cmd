@echo off
chcp 65001 >nul
title Publicar app Android
cd /d "%~dp0"
node publicar-apk.mjs
echo.
pause
