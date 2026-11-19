# Central de Agentes — liga/desliga o "Acesso com o PC bloqueado" (versão do site).
# Uso:  instalar-acesso-bloqueado.ps1 [-Fonte <pasta>] [-Usuario <SID>]
#       instalar-acesso-bloqueado.ps1 -Remover
param(
  [string]$Fonte = $PSScriptRoot,
  [string]$Usuario = "",
  [switch]$Remover
)

# Sanitizar caminho de entrada (remove aspas residuais de chamadas batch/powershell)
if (-not [string]::IsNullOrWhiteSpace($Fonte)) {
  $Fonte = $Fonte.Trim('"', "'", ' ').TrimEnd('\', '/')
}
if ([string]::IsNullOrWhiteSpace($Fonte) -or -not (Test-Path $Fonte)) {
  $Fonte = $PSScriptRoot
}
if (-not [string]::IsNullOrWhiteSpace($Fonte)) {
  $Fonte = $Fonte.Trim('"', "'", ' ').TrimEnd('\', '/')
}

$ErrorActionPreference = 'Stop'
$nome = 'CentralAcesso'
$destino = Join-Path $env:ProgramFiles 'Central de Agentes Acesso'
$dados = Join-Path $env:ProgramData 'CentralAgentes'
$log = Join-Path $dados 'acesso-instalacao.log'

try { New-Item -ItemType Directory -Force -Path $dados | Out-Null } catch {}

function L($t) {
  Write-Host $t
  try { Add-Content -Path $log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss ') + $t) -Encoding UTF8 } catch {}
}

# Verifica privilégios de Administrador
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  L 'ERRO: Este script precisa de permissão de Administrador. Execute como Administrador.'
  Write-Host 'Pressione qualquer tecla para sair...'
  $null = [Console]::ReadKey()
  exit 1
}

try {
  L '=== Central de Agentes: Configurando Acesso com PC Bloqueado ==='

  # Parar e remover serviço existente
  $svc = Get-Service -Name $nome -ErrorAction SilentlyContinue
  if ($svc) {
    L 'Parando servico anterior...'
    if ($svc.Status -ne 'Stopped') {
      Stop-Service $nome -Force -ErrorAction SilentlyContinue
      Start-Sleep 2
    }
    & sc.exe delete $nome | Out-Null
    Start-Sleep 1
  }
  Get-Process CentralAcesso -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

  if ($Remover) {
    Remove-Item -Recurse -Force $destino -ErrorAction SilentlyContinue
    Remove-Item -Force (Join-Path $dados 'acesso.token') -ErrorAction SilentlyContinue
    L 'Acesso com PC bloqueado DESLIGADO com sucesso.'
    exit 0
  }

  # Habilitar SoftwareSASGeneration no Windows para permitir desbloqueio via Ctrl+Alt+Del / SAS
  try {
    $polPath = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'
    if (Test-Path $polPath) {
      Set-ItemProperty -Path $polPath -Name 'SoftwareSASGeneration' -Value 3 -Type DWord -Force -ErrorAction SilentlyContinue
      L 'Politica de desbloqueio SAS habilitada.'
    }
  } catch {}

  # Criar pasta de destino
  New-Item -ItemType Directory -Force -Path $destino | Out-Null
  $exeDestino = Join-Path $destino 'CentralAcesso.exe'

  # Usa o CentralAcesso.exe pronto (compilado e, se houver certificado, assinado no PC de quem gera a versão)
  # quando a versão dele (CentralAcesso.versao) é a mesma do codigo-fonte. Só compila neste PC se faltar ou estiver velho.
  $preCompilado = Join-Path $Fonte 'CentralAcesso.exe'
  $verArq = Join-Path $Fonte 'CentralAcesso.versao'
  $src = Join-Path $Fonte 'central-acesso.cs'
  $verFonte = ''
  if (Test-Path $src) { $m = [regex]::Match((Get-Content -Raw -Encoding UTF8 $src), 'VERSAO\s*=\s*"([^"]+)"'); if ($m.Success) { $verFonte = $m.Groups[1].Value } }
  $verPronto = if (Test-Path $verArq) { (Get-Content -Raw $verArq).Trim() } else { '' }
  $pronto = (Test-Path $preCompilado) -and ($verPronto -ne '') -and (($verFonte -eq '') -or ($verPronto -eq $verFonte))
  $instalou = $false
  if ($pronto) {
    L ('Usando o executavel pronto (versao ' + $verPronto + ')...')
    Copy-Item $preCompilado $exeDestino -Force
    $instalou = $true
  } else {
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
    if ((Test-Path $csc) -and (Test-Path $src)) {
      L ('Executavel pronto ausente ou desatualizado (' + $verPronto + ' x ' + $verFonte + '): compilando a partir do codigo-fonte...')
      $tmp = Join-Path $env:TEMP ('cda-acesso-' + [guid]::NewGuid().ToString('N'))
      New-Item -ItemType Directory -Force -Path $tmp | Out-Null
      $exeTmp = Join-Path $tmp 'CentralAcesso.exe'
      $saida = & $csc /nologo /optimize+ /target:exe /platform:anycpu /out:$exeTmp /r:System.ServiceProcess.dll /r:System.Drawing.dll $src 2>&1
      if (Test-Path $exeTmp) { Copy-Item $exeTmp $exeDestino -Force; $instalou = $true }
      else { L ('AVISO: falha ao compilar: ' + ($saida -join ' ')) }
      Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    }
    if (-not $instalou -and (Test-Path $preCompilado)) {
      L 'AVISO: usando o executavel pronto mesmo sem conferir a versao.'
      Copy-Item $preCompilado $exeDestino -Force
      $instalou = $true
    }
  }
  if (-not $instalou) { throw 'Nao ha CentralAcesso.exe pronto nem compilador do .NET Framework 4 neste Windows.' }

  if (-not (Test-Path $exeDestino)) {
    throw 'Executavel nao foi criado no destino.'
  }

  # Gerar token secreto (64 hexadecimais)
  L 'Gerando token de autenticacao seguro...'
  $tokFile = Join-Path $dados 'acesso.token'
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $tokHex = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
  [System.IO.File]::WriteAllText($tokFile, $tokHex)

  # Configurar permissoes do token: SYSTEM, Administradores, Usuarios Autenticados
  $acl = New-Object Security.AccessControl.FileSecurity
  $acl.SetAccessRuleProtection($true, $false)
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier('S-1-5-18')), 'FullControl', 'Allow')))
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')), 'FullControl', 'Allow')))
  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier('S-1-5-11')), 'Read', 'Allow')))
  if ($Usuario) {
    try {
      $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier($Usuario)), 'Read', 'Allow')))
    } catch {}
  }
  Set-Acl -Path $tokFile -AclObject $acl

  # Criar servico do Windows
  L 'Registrando servico do sistema CentralAcesso...'
  $binPathArg = "`"$exeDestino`""
  & sc.exe create $nome binPath= $binPathArg start= auto obj= LocalSystem DisplayName= 'Central de Agentes - Acesso com PC bloqueado' | Out-Null
  & sc.exe description $nome 'Permite ver a tela e desbloquear este computador pelo suporte remoto da Central de Agentes (so aceita pedidos da propria Central).' | Out-Null
  & sc.exe failure $nome reset= 86400 actions= restart/5000/restart/5000/restart/30000 | Out-Null

  L 'Iniciando servico...'
  Start-Service $nome
  Start-Sleep 3

  # Testar porta do ajudante
  L 'Verificando ajudante na porta 4190...'
  $portOk = $false
  for ($i = 0; $i -lt 10; $i++) {
    $t = Test-NetConnection -ComputerName 127.0.0.1 -Port 4190 -WarningAction SilentlyContinue
    if ($t.TcpTestSucceeded) { $portOk = $true; break }
    Start-Sleep 1
  }

  if ($portOk) {
    L 'SUCESSO: Acesso com PC bloqueado instalado e ativo!'
  } else {
    L 'AVISO: O servico foi iniciado, mas o ajudante pode levar mais alguns segundos para escutar na porta 4190.'
  }

  Write-Output 'OK ligado'
  exit 0
} catch {
  L ('ERRO FATAL: ' + $_.Exception.Message)
  Write-Output ('ERRO ' + $_.Exception.Message)
  exit 1
}
