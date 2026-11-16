@echo off
chcp 65001 >nul
title Apagar a chave gravada com nome errado
cd /d "%~dp0servidor-de-licencas"
echo.
echo  Procurando na Cloudflare a chave gravada com o conteudo no lugar do nome
echo  (comeca com PRIVATE_KEY e tem um codigo grudado). A chave certa, PRIVATE_KEY, nao e tocada.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$j = (cmd /c 'npx --yes wrangler secret list 2>nul') -join \"`n\";" ^
  "$names = [regex]::Matches($j, '\"name\":\s*\"([^\"]+)\"') | ForEach-Object { $_.Groups[1].Value };" ^
  "$bad = @($names | Where-Object { $_ -like 'PRIVATE_KEY?*' });" ^
  "if ($bad.Count -eq 0) { Write-Host '  [OK] Nenhuma chave com nome errado. Nada a fazer.'; exit 0 }" ^
  "foreach ($n in $bad) { Write-Host ('  Encontrada: PRIVATE_KEY + codigo (' + $n.Length + ' caracteres no nome)');" ^
  "  $r = 'y' | cmd /c ('npx --yes wrangler secret delete \"' + $n + '\" 2>&1');" ^
  "  if (($r -join ' ') -match 'Success|eleted') { Write-Host '  [OK] Apagada.' } else { Write-Host '  [!!] Nao consegui apagar. Apague pelo painel da Cloudflare.' } }"
echo.
echo  Chaves que ficaram:
call npx --yes wrangler secret list
echo.
pause
