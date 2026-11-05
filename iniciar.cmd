@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto instalar
node -e "const [a,b,c]=process.versions.node.split('.').map(Number);process.exit((a>=22)?0:1)"
if errorlevel 1 goto instalar
:abrir
node bootstrap.mjs %*
set "rc=%errorlevel%"
if "%rc%"=="75" goto abrir
if not "%rc%"=="0" (
  echo.
  echo  A Central encerrou com o codigo %rc%.
  pause
)
exit /b %rc%

:instalar
echo.
echo  Preparando o Node.js LTS automaticamente...
where winget >nul 2>nul
if errorlevel 1 (
  echo  O Windows nao possui o WinGet. Instale o Node.js LTS 24 em https://nodejs.org e execute novamente.
  exit /b 2
)
winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
if errorlevel 1 winget upgrade -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
where node >nul 2>nul
if errorlevel 1 exit /b 2
goto abrir
