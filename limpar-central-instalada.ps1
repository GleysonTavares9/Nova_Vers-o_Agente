# Remove a Central de Agentes INSTALADA deste computador (para testar o instalador do zero).
# Guarda backup do config.json e de meus-arquivos em Downloads\backup-central-instalada.
# Não mexe na pasta do código (CentralAgentes-main) nem em outras instalações.
$ErrorActionPreference = "Continue"
$app = Join-Path $env:LOCALAPPDATA "Programs\Central-de-Agentes"
$bk  = Join-Path $env:USERPROFILE "Downloads\backup-central-instalada"
New-Item -ItemType Directory -Force $bk | Out-Null
$log = Join-Path $bk "limpeza.log"
function L($m) { Add-Content -Path $log -Value ("{0} {1}" -f (Get-Date -Format s), $m) }
Start-Sleep -Seconds 3
L "inicio — pasta: $app"

# 1) Backup
if (Test-Path "$app\config.json") { Copy-Item "$app\config.json" "$bk\config.json" -Force; L "backup: config.json" }
if (Test-Path "$app\meus-arquivos") { Copy-Item "$app\meus-arquivos" "$bk\meus-arquivos" -Recurse -Force; L "backup: meus-arquivos" }

# 2) Fecha só os processos da Central instalada
$procs = Get-CimInstance Win32_Process | Where-Object {
  ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($app, [StringComparison]::OrdinalIgnoreCase)) -or
  ($_.CommandLine -and ($_.CommandLine -like "*Programs\Central-de-Agentes\*"))
} | Where-Object { $_.ProcessId -ne $PID }
foreach ($p in $procs) { L ("parando " + $p.ProcessId + " " + $p.Name); Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 4

# 3) Desinstalador oficial (atalhos, início com o Windows, registros)
if (Test-Path "$app\unins000.exe") {
  $u = Start-Process "$app\unins000.exe" -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART" -PassThru -Wait
  L ("desinstalador terminou: código " + $u.ExitCode)
  Start-Sleep -Seconds 5
}

# 4) O que sobrou (dados criados depois da instalação)
if (Test-Path $app) {
  Remove-Item $app -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path $app) { cmd /c "rd /s /q ""\\?\$app""" | Out-Null }
  L ("pasta removida: " + (-not (Test-Path $app)))
}
$nh = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\ai.openclaw.browser_bootstrap"
try { $v = (Get-ItemProperty $nh -ErrorAction Stop).'(default)'; if ($v -like "*Programs\Central-de-Agentes*") { Remove-Item $nh -Force; L "registro da extensão removido" } } catch {}
$lay = "HKCU:\Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers"
try { Remove-ItemProperty $lay -Name "$app\runtime\node.exe" -ErrorAction Stop; L "ajuste de zoom removido" } catch {}
$sh = New-Object -ComObject WScript.Shell
$lnkDirs = @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Startup"), [Environment]::GetFolderPath("Programs"))
foreach ($d in $lnkDirs) {
  Get-ChildItem $d -Filter *.lnk -ErrorAction SilentlyContinue | ForEach-Object {
    try { if ($sh.CreateShortcut($_.FullName).TargetPath -like "$app*") { Remove-Item $_.FullName -Force; L ("atalho removido: " + $_.FullName) } } catch {}
  }
}
Get-ChildItem $env:TEMP -Directory -Filter "central-atualizacao-*" -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
L ("fim — pasta ainda existe? " + (Test-Path $app))
