# Compila o APK do app Android da Central de Agentes neste PC.
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
$log = "$env:TEMP\cda-apk.log"
Set-Content $log ''
function L($m) { Add-Content $log ((Get-Date -Format HH:mm:ss) + ' ' + $m) }
$M = Split-Path -Parent $MyInvocation.MyCommand.Path
$S = "$env:LOCALAPPDATA\Android\Sdk"
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = $S
$env:ANDROID_SDK_ROOT = $S
# Pacotes do Android (o ";" precisa ir dentro de um arquivo de lista no Windows)
$pk = "$env:TEMP\cda-pacotes.txt"
Set-Content $pk -Encoding ASCII -Value @('platforms;android-36', 'build-tools;36.0.0')
if (-not (Test-Path "$S\platforms\android-36")) {
  L 'instalando plataforma e build-tools'
  $y = ('y' + [Environment]::NewLine) * 20
  $y | & "$S\cmdline-tools\latest\bin\sdkmanager.bat" "--sdk_root=$S" "--package_file=$pk" 2>&1 | Out-File $log -Append -Encoding utf8
}
$GV = '9.9.1'
$GD = "$env:USERPROFILE\.gradle\cda"
$g = Get-Item "$GD\gradle-$GV\bin\gradle.bat" -ErrorAction SilentlyContinue
if (-not $g) {
  L "baixando Gradle $GV"
  New-Item -ItemType Directory -Force $GD | Out-Null
  $gz = "$env:TEMP\gradle-$GV-bin.zip"
  curl.exe -sSL -o $gz "https://services.gradle.org/distributions/gradle-$GV-bin.zip"
  Expand-Archive $gz $GD -Force
  $g = Get-Item "$GD\gradle-$GV\bin\gradle.bat" -ErrorAction SilentlyContinue
}
if (-not $g) { L "ERRO: Gradle $GV nao ficou disponivel"; L 'FIM codigo 1'; exit 1 }
L ('gradle: ' + $g.FullName)
Set-Location $M
& $g.FullName --no-daemon assembleDebug 2>&1 | Out-File $log -Append -Encoding utf8
$code = $LASTEXITCODE
$apk = Get-ChildItem "$M\app\build\outputs\apk\debug" -Filter *.apk -ErrorAction SilentlyContinue | Select-Object -First 1
if ($apk) {
  $dest = Join-Path (Split-Path -Parent $M) 'instaladores\Central-de-Agentes.apk'
  Copy-Item $apk.FullName $dest -Force
  L ('APK: ' + $dest + ' (' + [math]::Round($apk.Length / 1MB, 1) + ' MB)')
}
L ('FIM codigo ' + $code)
