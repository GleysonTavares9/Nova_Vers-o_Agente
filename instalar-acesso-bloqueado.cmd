@echo off
setlocal
cd /d "%~dp0"
title Central de Agentes - Acesso com PC Bloqueado

:: Remove barra final de %~dp0 para evitar o bug de escape de aspas
set "RAIZ=%~dp0"
if "%RAIZ:~-1%"=="\" set "RAIZ=%RAIZ:~0,-1%"

:: Testa se ja esta como Administrador
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Pedindo permissao de Administrador ao Windows...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process cmd.exe -ArgumentList '/c \"\"%RAIZ%\instalar-acesso-bloqueado.cmd\"\"' -Verb RunAs"
    exit /b
)

echo ========================================================
echo   Central de Agentes - Acesso com PC Bloqueado
echo ========================================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%RAIZ%\instalar-acesso-bloqueado.ps1" -Fonte "%RAIZ%"
echo.
echo Pressione qualquer tecla para fechar esta janela...
pause >nul
