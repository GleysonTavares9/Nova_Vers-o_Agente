@echo off
chcp 65001 >nul
title Guardar o token do Cloudflare
echo.
echo  Cole o token "Publicar servidor Central" do Cloudflare e aperte Enter.
echo  Ele fica guardado criptografado, so para o seu usuario do Windows,
echo  e os scripts de publicar passam a usar sozinhos.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t = Read-Host 'Token' -AsSecureString; if ($t.Length -lt 20) { Write-Host ''; Write-Host '  [!!] Token vazio ou curto demais. Nada foi guardado.'; exit 1 }; $d = Join-Path $env:APPDATA 'CentralAgentes'; New-Item -ItemType Directory -Force -Path $d | Out-Null; $t | ConvertFrom-SecureString | Set-Content -LiteralPath (Join-Path $d 'cloudflare-token.dpapi'); Write-Host ''; Write-Host '  [OK] Token guardado.'"
if errorlevel 1 goto fim
echo.
echo  Conferindo o acesso ao Cloudflare...
cd /d "%~dp0servidor-de-licencas"
for /f "usebackq delims=" %%t in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0carregar-token-cloudflare.ps1"`) do set "CLOUDFLARE_API_TOKEN=%%t"
call npx --yes wrangler whoami
:fim
echo.
pause
