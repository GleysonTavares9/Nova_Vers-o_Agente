@echo off
rem ==========================================================================
rem  MODELO de assinatura digital. Para usar:
rem   1. Compre um certificado de assinatura de código (OV ou EV) de uma
rem      autoridade aceita pela Microsoft (ex.: Sectigo, DigiCert, SSL.com, Certum).
rem   2. Instale o certificado no Windows (token USB ou serviço de nuvem do emissor).
rem   3. Renomeie este arquivo para "assinar.cmd" (fica na mesma pasta).
rem  O gerar-instalador.mjs chama este arquivo com o caminho de cada .exe.
rem  Nenhuma senha fica aqui: o "/a" escolhe sozinho o certificado instalado,
rem  e o token/serviço do emissor pede a senha na hora, só para você.
rem ==========================================================================
setlocal
set "ST="
for /f "delims=" %%S in ('dir /b /s "%ProgramFiles(x86)%\Windows Kits\10\bin\*\x64\signtool.exe" 2^>nul') do set "ST=%%S"
if not defined ST (
  echo signtool.exe nao encontrado. Instale o "Windows SDK" ^(so a parte "Signing Tools"^).
  exit /b 1
)
"%ST%" sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /a %1
exit /b %errorlevel%
