# Cria (uma vez) e liga um celular Android virtual para testar o app da Central.
$ErrorActionPreference = 'Continue'
$log = "$env:TEMP\cda-emu.log"
Set-Content $log ''
function L($m) { Add-Content $log ((Get-Date -Format HH:mm:ss) + ' ' + $m) }
$S = "$env:LOCALAPPDATA\Android\Sdk"
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = $S
$env:ANDROID_SDK_ROOT = $S
if (-not (Test-Path "$env:USERPROFILE\.android\avd\cda.avd")) {
  L 'criando celular virtual'
  'no' | & "$S\cmdline-tools\latest\bin\avdmanager.bat" create avd -n cda -k 'system-images;android-36;google_apis_playstore;x86_64' -d pixel_6 --force 2>&1 | Out-File $log -Append -Encoding utf8
}
L 'ligando emulador'
Start-Process "$S\emulator\emulator.exe" -ArgumentList '-avd', 'cda', '-no-snapshot-save', '-no-boot-anim', '-gpu', 'auto'
$adb = "$S\platform-tools\adb.exe"
& $adb wait-for-device
for ($i = 0; $i -lt 90; $i++) {
  $b = (& $adb shell getprop sys.boot_completed 2>$null) -join ''
  if ($b.Trim() -eq '1') { break }
  Start-Sleep 2
}
L ('boot: ' + $b)
L 'FIM'
