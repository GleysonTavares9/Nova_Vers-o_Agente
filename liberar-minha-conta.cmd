@echo off
chcp 65001 >nul
title Liberar minha conta (sem limite de tokens)
cd /d "%~dp0servidor-de-licencas"
echo.
echo  Deixando a licenca DESTE computador sem limite de tokens
echo  e publicando o servidor de licencas atualizado...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$c = Get-Content \"$env:LOCALAPPDATA\Programs\Central-de-Agentes\config.json\" -Raw | ConvertFrom-Json; $k = [string]$c.license.key; if (-not $k) { Write-Host '  [!!] Nao achei a licenca da Central instalada neste computador.'; exit 1 }; $k | npx --yes wrangler secret put SEM_LIMITE; exit $LASTEXITCODE"
if errorlevel 1 goto erro
echo.
echo  Publicando o servidor de licencas...
call npx --yes wrangler deploy
if errorlevel 1 goto erro
echo.
echo  [OK] Pronto: sua conta ficou sem limite e o servidor foi atualizado.
echo       Mande uma mensagem para a Central para testar.
goto fim
:erro
echo.
echo  [!!] Algo deu errado (veja as mensagens acima). Se pedir login da Cloudflare, entre e rode de novo.
:fim
echo.
pause
