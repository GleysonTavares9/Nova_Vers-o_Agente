@echo off
chcp 65001 >nul
title Subir para o GitHub
cd /d "%~dp0"
echo.
echo ==============================================
echo   Subindo alteracoes para o GitHub
echo ==============================================
echo.
git push -u origin main
echo.
if %errorlevel% equ 0 (
  echo [OK] Tudo enviado com sucesso para o GitHub!
) else (
  echo [!!] Falha ao enviar. Verifique seu login no GitHub.
)
echo.
pause

