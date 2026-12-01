# Devolve o token do Cloudflare guardado (criptografado só para este usuário do Windows) — usado pelos scripts de publicar.
$f = Join-Path $env:APPDATA "CentralAgentes\cloudflare-token.dpapi"
if (-not (Test-Path -LiteralPath $f)) { exit 1 }
try {
  $s = Get-Content -LiteralPath $f -Raw | ConvertTo-SecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
} catch { exit 1 }
