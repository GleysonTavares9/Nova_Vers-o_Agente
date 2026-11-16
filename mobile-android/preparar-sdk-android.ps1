# Prepara o SDK do Android neste PC (ferramentas, licenças, plataforma e build-tools) para gerar o APK.
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
$log = "$env:TEMP\cda-sdk.log"
function L($m) { Add-Content $log ((Get-Date -Format HH:mm:ss) + ' ' + $m) }
Set-Content $log ''
$S = "$env:LOCALAPPDATA\Android\Sdk"
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$tools = "$S\cmdline-tools\latest"
if (-not (Test-Path "$tools\bin\sdkmanager.bat")) {
  L 'baixando cmdline-tools'
  $z = "$env:TEMP\cmdline-tools.zip"
  curl.exe -sSL -o $z 'https://dl.google.com/android/repository/commandlinetools-win-16111833_latest.zip'
  $t = "$env:TEMP\cmdline-tmp"; Remove-Item $t -Recurse -Force -ErrorAction SilentlyContinue
  Expand-Archive $z $t -Force
  New-Item -ItemType Directory -Force "$S\cmdline-tools" | Out-Null
  Remove-Item $tools -Recurse -Force -ErrorAction SilentlyContinue
  Move-Item "$t\cmdline-tools" $tools
  L 'cmdline-tools ok'
}
L 'aceitando licencas'
$y = ('y' + [Environment]::NewLine) * 30
$y | & "$tools\bin\sdkmanager.bat" "--sdk_root=$S" --licenses *>> $log
L 'instalando pacotes'
$y | & "$tools\bin\sdkmanager.bat" "--sdk_root=$S" "platform-tools" "platforms;android-36" "build-tools;36.0.0" *>> $log
L ('FIM codigo ' + $LASTEXITCODE)
