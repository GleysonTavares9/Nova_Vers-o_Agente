@echo off
chcp 65001 >nul
title Preparar o motor da Central
cd /d "%~dp0"
where node >nul 2>nul || (echo [!!] Node nao encontrado. Instale o Node 24 LTS em https://nodejs.org e rode de novo. & pause & exit /b 1)
node preparar-motor.mjs
echo.
pause
