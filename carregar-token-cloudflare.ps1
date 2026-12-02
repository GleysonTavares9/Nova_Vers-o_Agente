# Devolve o token do Cloudflare guardado (criptografado só para este usuário do Windows) — usado pelos scripts de publicar.
$f = Join-Path $env:APPDATA "CentralAgentes\cloudflare-token.dpapi"
if (-not (Test-Path -LiteralPath $f)) { exit 1 }
try {
  $raw = (Get-Content -LiteralPath $f -Raw).Trim()
  if (-not $raw) { exit 1 }
  $s = $raw | ConvertTo-SecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b).Trim()) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
} catch { exit 1 }
