# Central de Agentes: espelho da janela do Chrome (para o painel "Agente ao vivo").
# Escreve uma linha por quadro: F<TAB>titulo<TAB>largura<TAB>altura<TAB>jpeg-base64. Para quando a entrada fechar.
param([int]$Intervalo = 800, [int]$Largura = 1280, [int]$Unico = 0)
$ErrorActionPreference = "SilentlyContinue"
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class CdaWin {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
}
"@
$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" }
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]62)
function Janela {
  $chromes = @{}; Get-Process chrome -EA SilentlyContinue | ForEach-Object { $chromes[[uint32]$_.Id] = 1 }
  $script:achada = [IntPtr]::Zero
  [CdaWin]::EnumWindows({ param($h, $p)
    if (-not [CdaWin]::IsWindowVisible($h) -or [CdaWin]::IsIconic($h)) { return $true }
    $pid2 = 0; [void][CdaWin]::GetWindowThreadProcessId($h, [ref]$pid2)
    if (-not $chromes.ContainsKey([uint32]$pid2)) { return $true }
    $c = New-Object System.Text.StringBuilder 64; [void][CdaWin]::GetClassName($h, $c, 64)
    if ($c.ToString() -ne "Chrome_WidgetWin_1") { return $true }
    $r = New-Object CdaWin+RECT; [void][CdaWin]::GetWindowRect($h, [ref]$r)
    if (($r.R - $r.L) -lt 400 -or ($r.B - $r.T) -lt 300) { return $true }
    $script:achada = $h; return $false }, [IntPtr]::Zero) | Out-Null
  return $script:achada
}
$ultimo = ""
while ($true) {
  $h = Janela
  if ($h -ne [IntPtr]::Zero) {
    $r = New-Object CdaWin+RECT; [void][CdaWin]::GetWindowRect($h, [ref]$r)
    $w = $r.R - $r.L; $hh = $r.B - $r.T
    $bmp = New-Object System.Drawing.Bitmap($w, $hh)
    $g = [System.Drawing.Graphics]::FromImage($bmp); $dc = $g.GetHdc()
    [void][CdaWin]::PrintWindow($h, $dc, 2); $g.ReleaseHdc($dc); $g.Dispose()
    $esc = [Math]::Min(1.0, $Largura / $w); $nw = [int]($w * $esc); $nh = [int]($hh * $esc)
    $out = New-Object System.Drawing.Bitmap($nw, $nh); $g2 = [System.Drawing.Graphics]::FromImage($out)
    $g2.InterpolationMode = "HighQualityBilinear"; $g2.DrawImage($bmp, 0, 0, $nw, $nh); $g2.Dispose(); $bmp.Dispose()
    $ms = New-Object System.IO.MemoryStream; $out.Save($ms, $enc, $ep); $out.Dispose()
    $b64 = [Convert]::ToBase64String($ms.ToArray()); $ms.Dispose()
    $t = New-Object System.Text.StringBuilder 512; [void][CdaWin]::GetWindowText($h, $t, 512)
    if ($b64 -ne $ultimo) { [Console]::Out.WriteLine("F`t" + ($t.ToString() -replace "`t", " ") + "`t$nw`t$nh`t$b64"); [Console]::Out.Flush(); $ultimo = $b64 }
  } else { [Console]::Out.WriteLine("N"); [Console]::Out.Flush() }
  if ($Unico) { break }
  Start-Sleep -Milliseconds $Intervalo
}
