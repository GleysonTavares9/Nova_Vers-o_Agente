# Mascote da Central de Agentes na área de trabalho.
# Janela transparente, sempre por cima, que mostra o mascote animado conforme o que o agente está fazendo.
# Mouse em cima: barrinha (tarefa rápida, voz, abrir a Central). Botão direito: menu. Arrastar: muda de lugar.
# Alt+Win+C mostra/esconde. Fecha sozinha quando a Central fecha.
param(
    [int]$Porta = 4173,
    [string]$Pasta = "",
    [int]$Pai = 0,
    [string]$Nome = "Central de Agentes"
)

$ErrorActionPreference = "Continue"
if (-not $Pasta) { $Pasta = Join-Path $PSScriptRoot "mascote" }
$LogF = Join-Path $Pasta "mascote.log"
function Log([string]$m) { try { Add-Content -LiteralPath $LogF -Value ((Get-Date -Format s) + " [janela] " + $m) -Encoding UTF8 } catch {} }
trap { Log ("ERRO: " + $_ + " @ " + $_.InvocationInfo.ScriptLineNumber); continue }
Log ("iniciando (PowerShell " + $PSVersionTable.PSVersion + ", " + [System.Threading.Thread]::CurrentThread.ApartmentState + ")")

# Uma janela só. Se a Central acabou de reiniciar, espera a janela antiga fechar.
$mutex = New-Object System.Threading.Mutex($false, "Local\CentralDeAgentesMascote")
$dono = $false
try { $dono = $mutex.WaitOne(9000) } catch [System.Threading.AbandonedMutexException] { $dono = $true }
if (-not $dono) { Log "outra janela do mascote já está aberta"; exit 0 }

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
$refs = @([System.Windows.Interop.HwndSource].Assembly.Location, [System.Windows.Threading.Dispatcher].Assembly.Location)
Add-Type -ReferencedAssemblies $refs -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Windows.Interop;
public static class MascoteWin {
    [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mod, uint vk);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
    public static volatile int Atalho = 0;
    static IntPtr Gancho(IntPtr h, int msg, IntPtr w, IntPtr l, ref bool tratado) {
        if (msg == 0x0312) { Atalho++; tratado = true; }
        return IntPtr.Zero;
    }
    public static bool Preparar(IntPtr h) {
        SetWindowLong(h, -20, GetWindowLong(h, -20) | 0x80); // WS_EX_TOOLWINDOW: fora do Alt+Tab
        HwndSource.FromHwnd(h).AddHook(new HwndSourceHook(Gancho));
        return RegisterHotKey(h, 7, 0x1 | 0x8 | 0x4000, 0x43); // Alt+Win+C
    }
}
"@
# A Central abre este script escondido; o Windows esconderia também a primeira janela. Gasta isso no console.
try { [void][MascoteWin]::ShowWindow([MascoteWin]::GetConsoleWindow(), 0) } catch {}

# ---------- conversa com a Central ----------
function Api([string]$metodo, [string]$rota, $dados) {
    try {
        $r = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Porta$rota")
        $r.Method = $metodo; $r.Timeout = 5000; $r.Proxy = $null; $r.Headers.Add("x-central", "1")
        if ($metodo -eq "POST") {
            $json = if ($dados) { $dados | ConvertTo-Json -Compress } else { "{}" }
            $b = [System.Text.Encoding]::UTF8.GetBytes($json)
            $r.ContentType = "application/json; charset=utf-8"; $r.ContentLength = $b.Length
            $s = $r.GetRequestStream(); $s.Write($b, 0, $b.Length); $s.Close()
        }
        $resp = $r.GetResponse()
        $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $t = $sr.ReadToEnd(); $resp.Close()
        return ($t | ConvertFrom-Json)
    } catch {
        $msg = $_.Exception.Message
        try { $er = $_.Exception.InnerException.Response; if (-not $er) { $er = $_.Exception.Response }; if ($er) { $sr = New-Object System.IO.StreamReader($er.GetResponseStream(), [System.Text.Encoding]::UTF8); $j = $sr.ReadToEnd() | ConvertFrom-Json; if ($j.error) { $msg = $j.error } } } catch {}
        Log ("$rota falhou: " + $msg)
        return [pscustomobject]@{ erro = $msg }
    }
}

# Consulta o estado em segundo plano (a janela nunca trava esperando a Central).
$sync = [hashtable]::Synchronized(@{ json = $null; falhas = 0; vivo = $true; porta = $Porta })
$rs = [runspacefactory]::CreateRunspace(); $rs.Open(); $rs.SessionStateProxy.SetVariable("sync", $sync)
$bg = [powershell]::Create(); $bg.Runspace = $rs
[void]$bg.AddScript({
    while ($sync.vivo) {
        try {
            $r = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:" + $sync.porta + "/api/mascote/estado")
            $r.Timeout = 3000; $r.Proxy = $null; $r.Headers.Add("x-central", "1")
            $resp = $r.GetResponse(); $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
            $sync.json = $sr.ReadToEnd(); $resp.Close(); $sync.falhas = 0
        } catch { $sync.falhas++ }
        Start-Sleep -Milliseconds 800
    }
})
$bgH = $bg.BeginInvoke()

# ---------- quadros ----------
$info = Get-Content -LiteralPath (Join-Path $Pasta "mascotes.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$ESTADOS = @("parado", "mouse", "pensando", "trabalhando", "feito", "erro", "dormindo", "olhando", "andando", "olhaCima", "olhaLado", "acenando")
function Carregar([string]$id) {
    $q = @{}
    foreach ($e in $ESTADOS) {
        $lista = New-Object System.Collections.ArrayList
        for ($i = 0; $i -lt [int]$info.anim.$e.n; $i++) {
            $f = Join-Path $Pasta ("$id\" + $e + "_" + $i + ".png")
            if (Test-Path -LiteralPath $f) {
                $bi = New-Object System.Windows.Media.Imaging.BitmapImage
                $bi.BeginInit(); $bi.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad; $bi.UriSource = New-Object System.Uri($f); $bi.EndInit(); $bi.Freeze()
                [void]$lista.Add($bi)
            }
        }
        $q[$e] = $lista
    }
    return $q
}

# ---------- janela ----------
$nomeX = [System.Security.SecurityElement]::Escape($Nome)
[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="CentralDeAgentesMascote" WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="False" ResizeMode="NoResize" Width="320" Height="560"
        FontFamily="Segoe UI" UseLayoutRounding="True">
  <Window.Resources>
    <Style x:Key="Bot" TargetType="Button">
      <Setter Property="Width" Value="38"/><Setter Property="Height" Value="34"/><Setter Property="Margin" Value="1,0"/>
      <Setter Property="Cursor" Value="Hand"/><Setter Property="Foreground" Value="#1F2A24"/>
      <Setter Property="Template"><Setter.Value>
        <ControlTemplate TargetType="Button">
          <Border x:Name="F" Background="Transparent" CornerRadius="17"><ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
          <ControlTemplate.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter TargetName="F" Property="Background" Value="#E8F1EC"/></Trigger></ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value></Setter>
    </Style>
    <Style x:Key="ItemMenu" TargetType="Button">
      <Setter Property="Cursor" Value="Hand"/><Setter Property="HorizontalContentAlignment" Value="Stretch"/><Setter Property="Focusable" Value="False"/>
      <Setter Property="Template"><Setter.Value>
        <ControlTemplate TargetType="Button">
          <Border x:Name="F" Background="Transparent" CornerRadius="9" Padding="9,6"><ContentPresenter HorizontalAlignment="Stretch" VerticalAlignment="Center"/></Border>
          <ControlTemplate.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter TargetName="F" Property="Background" Value="#EEF5F1"/></Trigger></ControlTemplate.Triggers>
        </ControlTemplate>
      </Setter.Value></Setter>
    </Style>
  </Window.Resources>
  <Grid>
    <Grid.RowDefinitions><RowDefinition Height="*"/><RowDefinition Height="Auto"/><RowDefinition Height="104"/></Grid.RowDefinitions>
    <Border x:Name="Balao" Grid.Row="0" VerticalAlignment="Bottom" HorizontalAlignment="Center" Margin="10,0,10,2" MaxWidth="320"
            Background="#FFFFFF" CornerRadius="12" Padding="11,7" Visibility="Hidden" Cursor="Hand" ToolTip="Clique para ver a resposta inteira na Central">
      <Border.Effect><DropShadowEffect BlurRadius="12" ShadowDepth="2" Opacity="0.28"/></Border.Effect>
      <ScrollViewer MaxHeight="240" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled"><TextBlock x:Name="BalaoTxt" TextWrapping="Wrap" FontSize="12.5" FontWeight="SemiBold" Foreground="#13261B"/></ScrollViewer>
    </Border>
    <Grid x:Name="Alvo" Grid.Row="1" Background="#01FFFFFF" HorizontalAlignment="Center" Cursor="Hand">
      <Image x:Name="Pet" Width="150" Height="150" RenderOptions.BitmapScalingMode="NearestNeighbor" ToolTip="$nomeX"/>
    </Grid>
    <StackPanel Grid.Row="2" HorizontalAlignment="Center" VerticalAlignment="Top">
      <Border x:Name="Barra" Background="#FFFFFF" CornerRadius="20" Padding="3" HorizontalAlignment="Center" Visibility="Hidden">
        <Border.Effect><DropShadowEffect BlurRadius="12" ShadowDepth="2" Opacity="0.3"/></Border.Effect>
        <StackPanel Orientation="Horizontal">
          <Button x:Name="BLapis" Style="{StaticResource Bot}" ToolTip="Mandar uma tarefa rápida">
            <Path Data="M3,17 L3,21 L7,21 L18,10 L14,6 Z M15,5 L19,9" Stroke="#1F2A24" StrokeThickness="2" Width="22" Height="22" Stretch="Uniform"/></Button>
          <Button x:Name="BVoz" Style="{StaticResource Bot}" ToolTip="Falar com o agente">
            <Path Data="M10,2 A3,3 0 0 1 13,5 L13,11 A3,3 0 0 1 7,11 L7,5 A3,3 0 0 1 10,2 Z M3,10 A7,7 0 0 0 17,10 M10,17 L10,21" Stroke="#1F2A24" StrokeThickness="2" Width="20" Height="22" Stretch="Uniform"/></Button>
          <Button x:Name="BParar" Style="{StaticResource Bot}" ToolTip="Parar a tarefa" Visibility="Collapsed">
            <Border Background="#DC2626" CornerRadius="3" Width="11" Height="11"/></Button>
          <Border Width="1" Height="20" Background="#E3E8E5" Margin="3,0"/>
          <Button x:Name="BMenu" Style="{StaticResource Bot}" ToolTip="Mais opções">
            <Path Data="M4,7 L10,13 L16,7" Stroke="#1F2A24" StrokeThickness="2" Width="16" Height="16" Stretch="Uniform"/></Button>
          <Button x:Name="BAbrir" Style="{StaticResource Bot}" Visibility="Collapsed" ToolTip="Abrir a $nomeX">
            <Path Data="M13,3 L19,3 L19,9 M19,3 L10,12 M16,13 L16,18 L4,18 L4,6 L9,6" Stroke="#1F2A24" StrokeThickness="2" Width="20" Height="20" Stretch="Uniform"/></Button>
        </StackPanel>
      </Border>
      <Border x:Name="Rapida" Background="#FFFFFF" CornerRadius="24" Padding="6,6,6,6" Margin="0,2,0,0" Width="300" BorderBrush="#E1E7E3" BorderThickness="1" Visibility="Collapsed">
        <Border.Effect><DropShadowEffect BlurRadius="18" ShadowDepth="3" Opacity="0.22"/></Border.Effect>
        <StackPanel>
          <Border x:Name="Chip" HorizontalAlignment="Left" Background="#E9F3EC" CornerRadius="11" Padding="9,3,5,3" Margin="38,0,0,5" Visibility="Collapsed">
            <StackPanel Orientation="Horizontal"><TextBlock x:Name="ChipTxt" FontSize="12" FontWeight="SemiBold" Foreground="#14532D" VerticalAlignment="Center"/>
              <Button x:Name="ChipX" Content="✕" Cursor="Hand" FontSize="11" Foreground="#14532D" Margin="5,0,0,0" Padding="3,0" Background="Transparent" BorderThickness="0" ToolTip="Tirar a função"/></StackPanel>
          </Border>
          <DockPanel LastChildFill="True">
            <Button x:Name="BMais" DockPanel.Dock="Left" Cursor="Hand" Width="32" Height="32" VerticalAlignment="Bottom" ToolTip="Funções: planilhas, documentos, Power BI, GitHub…">
              <Button.Template><ControlTemplate TargetType="Button">
                <Border x:Name="F" Background="#FFFFFF" BorderBrush="#D5DED9" BorderThickness="1" CornerRadius="16">
                  <Path Data="M10,3 L10,17 M3,10 L17,10" Stroke="#1F2A24" StrokeThickness="2" Width="13" Height="13" Stretch="Uniform" HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
                <ControlTemplate.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter TargetName="F" Property="Background" Value="#EEF5F1"/></Trigger></ControlTemplate.Triggers>
              </ControlTemplate></Button.Template></Button>
            <Button x:Name="BPararChat" DockPanel.Dock="Right" Cursor="Hand" Width="32" Height="32" Margin="0,0,6,0" VerticalAlignment="Bottom" ToolTip="Parar a tarefa" Visibility="Collapsed">
              <Button.Template><ControlTemplate TargetType="Button">
                <Border x:Name="F" Background="#1F2A24" CornerRadius="16"><Border Background="White" CornerRadius="2" Width="11" Height="11"/></Border>
                <ControlTemplate.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter TargetName="F" Property="Background" Value="#DC2626"/></Trigger></ControlTemplate.Triggers>
              </ControlTemplate></Button.Template></Button>
            <Button x:Name="BEnviar" DockPanel.Dock="Right" Cursor="Hand" Width="32" Height="32" VerticalAlignment="Bottom" ToolTip="Enviar (Enter)">
              <Button.Template><ControlTemplate TargetType="Button">
                <Border x:Name="F" Background="#1E8A4C" CornerRadius="16">
                  <Path Data="M10,16 L10,4 M4,9 L10,3 L16,9" Stroke="White" StrokeThickness="2.2" Width="13" Height="13" Stretch="Uniform" HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
                <ControlTemplate.Triggers>
                  <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="F" Property="Background" Value="#14532D"/></Trigger>
                  <Trigger Property="IsEnabled" Value="False"><Setter TargetName="F" Property="Background" Value="#C9D3CD"/></Trigger>
                </ControlTemplate.Triggers>
              </ControlTemplate></Button.Template></Button>
            <Grid Margin="8,0,6,0" VerticalAlignment="Center">
              <TextBlock x:Name="Dica" Text="Pergunte ou peça uma tarefa…" FontSize="13.5" Foreground="#8A958F" VerticalAlignment="Center" Margin="3,0,0,0" IsHitTestVisible="False"/>
              <TextBox x:Name="Txt" BorderThickness="0" FontSize="13.5" VerticalContentAlignment="Center" Padding="0,5" Background="Transparent" Foreground="#13261B" TextWrapping="Wrap" MaxHeight="96" VerticalScrollBarVisibility="Auto"/>
            </Grid>
          </DockPanel>
        </StackPanel>
      </Border>
    </StackPanel>
  </Grid>
</Window>
"@
$win = [System.Windows.Markup.XamlReader]::Load([System.Xml.XmlNodeReader]::new($xaml))
foreach ($n in "Balao", "BalaoTxt", "Alvo", "Pet", "Barra", "BLapis", "BMais", "BVoz", "BMenu", "BAbrir", "Rapida", "BEnviar", "Txt", "Chip", "ChipTxt", "ChipX", "Dica", "BParar", "BPararChat") { Set-Variable -Name $n -Value $win.FindName($n) }

$TAM = @{ P = 110; M = 150; G = 190 }
$S = @{ id = ""; tam = "M"; estado = "parado"; ocioso = 0; seq = -1; quadros = $null; ef = ""; i = 0; acc = 0; hover = $false; balaoAte = $null; oculto = $false; atalho = 0; textoDica = "" }
$PosF = Join-Path $Pasta "posicao.txt"

function Tamanho([string]$t) {
    if (-not $TAM.ContainsKey($t)) { $t = "M" }
    $S.tam = $t; $Pet.Width = $TAM[$t]; $Pet.Height = $TAM[$t]
}
function Mascote([string]$id) {
    if ($S.id -eq $id -and $S.quadros) { return }
    $q = Carregar $id
    if ($q["parado"].Count -eq 0) { Log "sem quadros para $id"; if (-not $S.quadros) { $q = Carregar "verdinho" } else { return } }
    $S.id = $id; $S.quadros = $q; $S.i = 0
}
function Falar([string]$t, [int]$seg = 5) {
    if (-not $t) { $Balao.Visibility = "Hidden"; return }
    $BalaoTxt.Text = $t; $Balao.Visibility = "Visible"
    $S.balaoAte = if ($seg -gt 0) { (Get-Date).AddSeconds($seg) } else { $null }
}
function Posicionar {
    $wa = [System.Windows.SystemParameters]::WorkArea
    $x = $wa.Right - $win.Width - 16; $y = $wa.Bottom - $win.Height + 10
    try {
        if (Test-Path -LiteralPath $PosF) {
            $v = (Get-Content -LiteralPath $PosF -Raw).Trim() -split ";"
            $px = [double]$v[0]; $py = [double]$v[1]; if ($v.Count -lt 3) { $py -= 180 }  # janela ficou 180 px mais alta (balão maior): o mascote fica no mesmo lugar
            $vl = [System.Windows.SystemParameters]::VirtualScreenLeft; $vt = [System.Windows.SystemParameters]::VirtualScreenTop
            $vw = [System.Windows.SystemParameters]::VirtualScreenWidth; $vh = [System.Windows.SystemParameters]::VirtualScreenHeight
            if ($px -gt $vl - 100 -and $px -lt $vl + $vw - 100 -and $py -gt $vt - 150 -and $py -lt $vt + $vh - 150) { $x = $px; $y = $py }
        }
    } catch {}
    $win.Left = $x; $win.Top = $y
}
function SalvarPos { try { Set-Content -LiteralPath $PosF -Value ("{0};{1};560" -f [int]$win.Left, [int]$win.Top) -Encoding ASCII } catch {} }

# com o chat aberto a barra sai do lugar (Collapsed) para o chat não ser empurrado e cortado; sem chat ela só some (Hidden)
function MostrarBarra([bool]$sim) { $Barra.Visibility = if ($Rapida.Visibility -eq "Visible") { "Collapsed" } elseif ($sim) { "Visible" } else { "Hidden" } }
function AbrirRapida([bool]$sim) {
    if ($sim) { $Rapida.Visibility = "Visible"; MostrarBarra $true; $win.Activate() | Out-Null; $Txt.Focus() | Out-Null }
    else { $Rapida.Visibility = "Collapsed"; $Txt.Text = ""; DefinirFuncao $null; MostrarBarra ([bool]$S.hover) }
}
function Focar {
    try { $sh = New-Object -ComObject WScript.Shell; return [bool]$sh.AppActivate($Nome) } catch { return $false }
}
function AbrirCentral([string]$tela = "") {
    if ($tela) { [void](Api "POST" "/api/mascote/abrir" @{ tela = $tela }) }
    if (-not (Focar)) { [void](Api "POST" "/api/mascote/abrir" @{}) ; Falar "Abrindo a $Nome…" 4 }
}
# Clicar no balão abre a Central (onde está a resposta inteira) e fecha o balão.
$Balao.Add_MouseLeftButtonUp({ param($remetente, $e) $S.balaoAte = $null; $Balao.Visibility = "Hidden"; AbrirCentral })
function EnviarTarefa {
    $t = $Txt.Text.Trim()
    if (-not $t) { AbrirRapida $false; return }
    if ($S.funcao) { $t = $S.funcao.i + " " + $S.funcao.n + ": " + $t }
    $r = Api "POST" "/api/mascote/tarefa" @{ texto = $t }
    AbrirRapida $false
    if ($r.erro) { Falar ("Não consegui mandar: " + $r.erro) 7 } else { Falar "Deixa comigo!" 4 }
}

# ---------- eventos ----------
$Alvo.Add_MouseEnter({ $S.hover = $true; MostrarBarra $true; $sair.Stop() })
$Barra.Add_MouseEnter({ $sair.Stop() })
$Rapida.Add_MouseEnter({ $sair.Stop() })
$win.Add_MouseLeave({ $S.hover = $false; $sair.Stop(); $sair.Start() })
$sair = New-Object System.Windows.Threading.DispatcherTimer
$sair.Interval = [TimeSpan]::FromMilliseconds(900)
$sair.Add_Tick({ $sair.Stop(); if (-not $win.IsMouseOver -and $Rapida.Visibility -ne "Visible") { MostrarBarra $false } })

# Arrastar: feito "na mão" (sem DragMove). O DragMove abre um laço próprio do Windows e, dentro dele,
# a animação do PowerShell rodava ao mesmo tempo que este evento — isso derrubava a janela (código 2).
$Arr = @{ ativo = $false; moveu = $false; ox = 0.0; oy = 0.0; x0 = 0.0; y0 = 0.0 }
function TelaDip($e) {
    $p = $win.PointToScreen($e.GetPosition($win))
    $src = [System.Windows.PresentationSource]::FromVisual($win)
    if ($src) { $p = $src.CompositionTarget.TransformFromDevice.Transform($p) }
    return $p
}
$Alvo.Add_MouseLeftButtonDown({
    param($remetente, $e)
    try {
        if ($e.ClickCount -ge 2) { $Arr.ativo = $false; AbrirCentral; return }
        $p = TelaDip $e
        $Arr.ox = $p.X - $win.Left; $Arr.oy = $p.Y - $win.Top; $Arr.x0 = $win.Left; $Arr.y0 = $win.Top
        $Arr.ativo = $true; $Arr.moveu = $false
        [void]$Alvo.CaptureMouse(); $e.Handled = $true
    } catch { Log ("ERRO ao começar a arrastar: " + $_) }
})
$Alvo.Add_MouseMove({
    param($remetente, $e)
    if (-not $Arr.ativo) { return }
    try {
        if ($e.LeftButton -ne [System.Windows.Input.MouseButtonState]::Pressed) { $Arr.ativo = $false; $Alvo.ReleaseMouseCapture(); return }
        $p = TelaDip $e
        $nx = $p.X - $Arr.ox; $ny = $p.Y - $Arr.oy
        if (-not $Arr.moveu -and [math]::Abs($nx - $Arr.x0) -le 3 -and [math]::Abs($ny - $Arr.y0) -le 3) { return }
        $Arr.moveu = $true; $win.Left = $nx; $win.Top = $ny
    } catch { Log ("ERRO ao arrastar: " + $_) }
})
$Alvo.Add_MouseLeftButtonUp({
    param($remetente, $e)
    if (-not $Arr.ativo) { return }
    $Arr.ativo = $false
    try { $Alvo.ReleaseMouseCapture() } catch {}
    try { if ($Arr.moveu) { SalvarPos } else { AbrirRapida ($Rapida.Visibility -ne "Visible") } } catch { Log ("ERRO ao soltar: " + $_) }
})
$Alvo.Add_LostMouseCapture({ $Arr.ativo = $false })
$BLapis.Add_Click({ AbrirRapida ($Rapida.Visibility -ne "Visible") })
$BVoz.Add_Click({ [void](Api "POST" "/api/mascote/voz" @{}); [void](Focar); Falar "Pode falar, estou ouvindo na $Nome." 5 })
$BAbrir.Add_Click({ AbrirCentral })
$BEnviar.Add_Click({ EnviarTarefa })
# texto de exemplo some ao digitar; a seta só fica verde com algo escrito
$BEnviar.IsEnabled = $false
$Txt.Add_TextChanged({ $tem = [bool]$Txt.Text.Trim(); $Dica.Visibility = $(if ($Txt.Text) { "Hidden" } else { "Visible" }); $BEnviar.IsEnabled = $tem })
$Txt.Add_PreviewKeyDown({
    param($remetente, $e)
    if ($e.Key -eq "Return" -and -not ([System.Windows.Input.Keyboard]::Modifiers -band [System.Windows.Input.ModifierKeys]::Shift)) { $e.Handled = $true; EnviarTarefa }
    elseif ($e.Key -eq "Escape") { $e.Handled = $true; AbrirRapida $false }
})

# ---------- menus (brancos, arredondados, com ícones — mesmo menu no "⌄" e no botão direito) ----------
$bc = New-Object System.Windows.Media.BrushConverter
$Pop = New-Object System.Windows.Controls.Primitives.Popup
$Pop.AllowsTransparency = $true; $Pop.StaysOpen = $false; $Pop.PopupAnimation = "Fade"; $Pop.Placement = "Bottom"
$PopCaixa = New-Object System.Windows.Controls.Border
$PopCaixa.Background = $bc.ConvertFromString("#FFFFFF"); $PopCaixa.CornerRadius = 14; $PopCaixa.Padding = 5; $PopCaixa.Margin = 10; $PopCaixa.MinWidth = 230
$sombra = New-Object System.Windows.Media.Effects.DropShadowEffect; $sombra.BlurRadius = 16; $sombra.ShadowDepth = 2; $sombra.Opacity = 0.25; $PopCaixa.Effect = $sombra
$PopRolar = New-Object System.Windows.Controls.ScrollViewer; $PopRolar.MaxHeight = 440; $PopRolar.VerticalScrollBarVisibility = "Auto"
$PopLista = New-Object System.Windows.Controls.StackPanel
$PopRolar.Content = $PopLista; $PopCaixa.Child = $PopRolar; $Pop.Child = $PopCaixa
$S.manter = $false; $S.funcao = $null

function MenuLimpar { $PopLista.Children.Clear() }
function MenuTitulo([string]$t) { $tb = New-Object System.Windows.Controls.TextBlock; $tb.Text = $t; $tb.FontSize = 11; $tb.Foreground = $bc.ConvertFromString("#7A857F"); $tb.Margin = "10,6,10,2"; [void]$PopLista.Children.Add($tb) }
function MenuSep { $b = New-Object System.Windows.Controls.Border; $b.Height = 1; $b.Background = $bc.ConvertFromString("#E8ECEA"); $b.Margin = "8,4"; [void]$PopLista.Children.Add($b) }
function MenuItem([string]$ic, [string]$tx, [string]$dica, [scriptblock]$acao, $dado = $null, [string]$dir = "") {
    $b = New-Object System.Windows.Controls.Button; $b.Style = $win.FindResource("ItemMenu"); $b.Tag = @{ a = $acao; d = $dado }
    $dp = New-Object System.Windows.Controls.DockPanel
    $i = New-Object System.Windows.Controls.TextBlock; $i.Text = $ic; $i.Width = 24; $i.FontSize = 14; $i.FontFamily = "Segoe UI Emoji"; $i.VerticalAlignment = "Center"
    [System.Windows.Controls.DockPanel]::SetDock($i, "Left"); [void]$dp.Children.Add($i)
    if ($dir) { $r = New-Object System.Windows.Controls.TextBlock; $r.Text = $dir; $r.Margin = "10,0,0,0"; $r.Foreground = $bc.ConvertFromString("#14532D"); $r.FontWeight = "SemiBold"; $r.VerticalAlignment = "Center"; [System.Windows.Controls.DockPanel]::SetDock($r, "Right"); [void]$dp.Children.Add($r) }
    $sp = New-Object System.Windows.Controls.StackPanel; $sp.Orientation = "Horizontal"; $sp.VerticalAlignment = "Center"
    $t = New-Object System.Windows.Controls.TextBlock; $t.Text = $tx; $t.FontSize = 13; $t.FontWeight = "SemiBold"; $t.Foreground = $bc.ConvertFromString("#1F2A24"); [void]$sp.Children.Add($t)
    if ($dica) { $d = New-Object System.Windows.Controls.TextBlock; $d.Text = $dica; $d.FontSize = 11.5; $d.Margin = "7,1,0,0"; $d.Foreground = $bc.ConvertFromString("#7A857F"); [void]$sp.Children.Add($d) }
    [void]$dp.Children.Add($sp); $b.Content = $dp
    # (atenção: no PowerShell $s e $S são a MESMA variável — por isso o botão clicado se chama $botao)
    $b.Add_Click({ param($botao, $ev) $t = $botao.Tag; $S.manter = $false; try { & $t.a $t.d } catch { Log ("menu: " + $_) }; if (-not $S.manter) { $Pop.IsOpen = $false } })
    [void]$PopLista.Children.Add($b)
}
function AbrirMenu($alvo) { $Pop.PlacementTarget = $alvo; $Pop.IsOpen = $false; $Pop.IsOpen = $true }

# Funções (as mesmas do "+" da Central): o pedido vai com a função na frente e o agente usa a ferramenta certa
$FUNC = @(
    @{ i = "📄"; n = "Documentos"; d = "Word e PDF" }, @{ i = "📕"; n = "PDF"; d = "Ler e criar PDFs" },
    @{ i = "📊"; n = "Planilhas"; d = "Excel por dentro" }, @{ i = "📽"; n = "Apresentações"; d = "PowerPoint" },
    @{ i = "📈"; n = "Power BI"; d = "Painéis prontos" }, @{ i = "🔎"; n = "Pesquisa"; d = "Fontes confiáveis" },
    @{ i = "💹"; n = "Indicadores"; d = "Dólar, Selic, diesel" }, @{ i = "✉"; n = "E-mail"; d = "Ler e responder" },
    @{ i = "📅"; n = "Agenda"; d = "Compromissos" }, @{ i = "🌐"; n = "Navegador"; d = "Sites e formulários" },
    @{ i = "🖥"; n = "Computador"; d = "Usa os programas"; vis = $true }, @{ i = "🐙"; n = "GitHub"; d = "Repos, PRs e CI" },
    @{ i = "⚡"; n = "Rotina"; d = "Automatizar tarefa" }
)
function DefinirFuncao($f) {
    $S.funcao = $f
    if ($f) { $ChipTxt.Text = $f.i + " " + $f.n; $Chip.Visibility = "Visible" } else { $Chip.Visibility = "Collapsed" }
}
function MenuFuncoes {
    MenuLimpar; MenuTitulo "Escolha a função e escreva o pedido"
    foreach ($f in $FUNC) { MenuItem $f.i $f.n $f.d { param($f) DefinirFuncao $f; if ($f.vis) { [void](Api "POST" "/api/modo-visivel" @{ ligado = $true }) }; AbrirRapida $true } $f }
    AbrirMenu $BMais
}
function MenuPrincipal($alvo) {
    MenuLimpar
    MenuItem "✏" "Mandar uma tarefa" "" { AbrirRapida $true }
    MenuItem "＋" "Funções" "" { $S.manter = $true; $Pop.IsOpen = $false; AbrirRapida $true; [void]$win.Dispatcher.BeginInvoke([Action]{ MenuFuncoes }, [System.Windows.Threading.DispatcherPriority]::Loaded) } $null "›"
    MenuItem "↗" "Abrir a $Nome" "" { AbrirCentral }
    MenuItem "⏹" "Parar a tarefa" "" { PararTarefa }
    MenuSep
    MenuItem "🐾" "Trocar mascote" "" { MenuMascotes; $S.manter = $true } $null "›"
    MenuItem "⤢" "Tamanho" "" { MenuTamanho; $S.manter = $true } $null "›"
    MenuItem "⚙" "Configurações" "" { AbrirCentral "mascote" }
    MenuSep
    MenuItem "🙈" "Ocultar" "Alt+Win+C mostra" { $S.oculto = $true; $win.Hide() }
    MenuItem "⏻" "Desligar o mascote" "" { [void](Api "POST" "/api/mascote/config" @{ on = $false }); Sair }
    AbrirMenu $alvo
}
function MenuMascotes {
    MenuLimpar; MenuItem "←" "Voltar" "" { MenuPrincipal $Pop.PlacementTarget; $S.manter = $true }; MenuSep
    foreach ($mm in $info.mascotes) { MenuItem "🐾" $mm.nome "" { param($id) Mascote $id; [void](Api "POST" "/api/mascote/config" @{ id = $id }) } $mm.id $(if ($mm.id -eq $S.id) { "✓" } else { "" }) }
}
function MenuTamanho {
    MenuLimpar; MenuItem "←" "Voltar" "" { MenuPrincipal $Pop.PlacementTarget; $S.manter = $true }; MenuSep
    foreach ($par in @(@("P", "Pequeno"), @("M", "Médio"), @("G", "Grande"))) { MenuItem "⤢" $par[1] "" { param($t) Tamanho $t; [void](Api "POST" "/api/mascote/config" @{ tamanho = $t }) } $par[0] $(if ($par[0] -eq $S.tam) { "✓" } else { "" }) }
}
$BMais.Add_Click({ MenuFuncoes })
# Parar a tarefa em andamento (aparece na barra e no chat enquanto o agente trabalha)
function PararTarefa { $r = Api "POST" "/api/mascote/pausar" @{}; if ($r.erro) { Falar ("Não consegui parar: " + $r.erro) 6 } }
$BParar.Add_Click({ PararTarefa })
$BPararChat.Add_Click({ PararTarefa })
$BMenu.Add_Click({ MenuPrincipal $BMenu })
$ChipX.Add_Click({ DefinirFuncao $null; $Txt.Focus() | Out-Null })
$Alvo.Add_MouseRightButtonUp({ param($remetente, $e) $e.Handled = $true; MenuPrincipal $Alvo })

function Sair {
    $sync.vivo = $false
    try { $anim.Stop(); $poll.Stop() } catch {}
    try { $win.Close() } catch {}
    [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown()
}

# ---------- passeio: à toa, de vez em quando anda um pouco, olha para cima/para os lados ou acena ----------
$Flip = New-Object System.Windows.Media.ScaleTransform 1, 1
# respiração (estica e encolhe a partir dos pés) e flutuação: o mascote parece vivo mesmo parado
$Resp = New-Object System.Windows.Media.ScaleTransform 1, 1, 75, 150
$Bob = New-Object System.Windows.Media.TranslateTransform 0, 0
$Grupo = New-Object System.Windows.Media.TransformGroup
$Grupo.Children.Add($Flip); $Grupo.Children.Add($Resp); $Grupo.Children.Add($Bob)
$Pet.RenderTransformOrigin = New-Object System.Windows.Point 0.5, 0.5
$Pet.RenderTransform = $Grupo
$Vida = @{ t0 = [DateTime]::Now; pulo = 0.0 }
$Rnd = New-Object System.Random
$Pas = @{ acao = $null; ate = [datetime]::MinValue; prox = (Get-Date).AddSeconds(12); alvo = 0.0; dir = 1; ligado = $true }
function PararPasseio { if ($Pas.acao) { if ($Pas.acao -eq "andando") { SalvarPos }; $Pas.acao = $null; $Pas.prox = (Get-Date).AddSeconds($Rnd.Next(15, 40)) }; $Flip.ScaleX = 1 }
function Passeio([string]$e, [bool]$aberto) {
    $tem = $S.quadros["andando"] -and $S.quadros["andando"].Count
    if (-not $Pas.ligado -or -not $tem -or $e -ne "parado" -or $aberto -or $S.hover -or $Arr.ativo) { PararPasseio; return $e }
    $agora = Get-Date
    if (-not $Pas.acao) {
        if ($agora -lt $Pas.prox -or $Balao.Visibility -eq "Visible") { return $e }
        $r = $Rnd.Next(100)
        if ($r -lt 45) {
            # anda até 300 pontos para um lado, sem sair da área da tela onde ele está
            $wa = [System.Windows.SystemParameters]::WorkArea
            $min = $win.Left - 300; $max = $win.Left + 300
            if ($win.Left -ge $wa.Left -and $win.Left -le $wa.Right) { $min = [math]::Max($min, $wa.Left); $max = [math]::Min($max, $wa.Right - $win.Width) }
            $Pas.alvo = $min + $Rnd.NextDouble() * ($max - $min)
            if ([math]::Abs($Pas.alvo - $win.Left) -lt 40) { $Pas.prox = $agora.AddSeconds(5); return $e }
            $Pas.dir = $(if ($Pas.alvo -gt $win.Left) { 1 } else { -1 }); $Pas.acao = "andando"; $Pas.ate = $agora.AddSeconds(20)
        }
        elseif ($r -lt 65) { $Pas.acao = "olhaCima"; $Pas.ate = $agora.AddMilliseconds(1800) }
        elseif ($r -lt 85) { $Pas.acao = "olhaLado"; $Pas.ate = $agora.AddMilliseconds(2040) }
        else { $Pas.acao = "acenando"; $Pas.ate = $agora.AddMilliseconds(1920) }
    }
    if ($Pas.acao -eq "andando") {
        $Flip.ScaleX = $Pas.dir
        $passo = 1.4 * $Pas.dir
        if ([math]::Abs($Pas.alvo - $win.Left) -le [math]::Abs($passo) -or $agora -gt $Pas.ate) { PararPasseio; return $e }
        $win.Left = $win.Left + $passo
        return "andando"
    }
    if ($agora -gt $Pas.ate) { PararPasseio; return $e }
    return $Pas.acao
}

# ---------- animação (a cada 40 ms) ----------
$anim = New-Object System.Windows.Threading.DispatcherTimer
$anim.Interval = [TimeSpan]::FromMilliseconds(40)
$anim.Add_Tick({
    if (-not $S.quadros) { return }
    $e = $S.estado
    # barra, chat ou menu abertos: o mascote olha para baixo, para eles (se ainda não tiver os quadros novos, acena)
    $aberto = $Rapida.Visibility -eq "Visible" -or $Barra.Visibility -eq "Visible" -or $Pop.IsOpen
    if (($aberto -or $S.hover) -and ($e -eq "parado" -or $e -eq "dormindo")) { $e = $(if ($S.quadros["olhando"] -and $S.quadros["olhando"].Count) { "olhando" } else { "mouse" }) }
    elseif ($e -eq "parado" -and $S.ocioso -gt 600) { $e = "dormindo" }
    $e = Passeio $e $aberto
    if ($e -ne $S.ef) { $S.ef = $e; $S.i = 0; $S.acc = 0 }
    $lista = $S.quadros[$e]; if (-not $lista -or $lista.Count -eq 0) { $lista = $S.quadros["parado"] }
    $S.acc += 40
    $ms = [int]$info.anim.$e.ms; if ($ms -lt 40) { $ms = 150 }
    if ($S.acc -ge $ms) { $S.acc = 0; $S.i = ($S.i + 1) % $lista.Count }
    if ($S.i -ge $lista.Count) { $S.i = 0 }
    $Pet.Source = $lista[$S.i]
    # movimento contínuo: período e altura mudam com o humor (trabalhando = rapidinho; dormindo = lento e baixo)
    $seg = ([DateTime]::Now - $Vida.t0).TotalSeconds
    $per = 2.6; $alt = 3.0
    if ($e -eq "trabalhando" -or $e -eq "mouse") { $per = 0.85; $alt = 1.2 } elseif ($e -eq "pensando") { $per = 3.2; $alt = 2.0 } elseif ($e -eq "dormindo") { $per = 5.0; $alt = 1.0 } elseif ($e -eq "andando") { $per = 0.5; $alt = 1.6 }
    $onda = [math]::Sin($seg * 2 * [math]::PI / $per)
    if ($e -eq "feito" -and $S.i -eq 0 -and $Vida.pulo -le 0) { $Vida.pulo = 1.0 }
    $saltinho = 0.0; if ($Vida.pulo -gt 0) { $saltinho = [math]::Sin($Vida.pulo * [math]::PI) * 14; $Vida.pulo -= 0.06 }
    $Bob.Y = -([math]::Abs($onda) * $alt) - $saltinho
    $Resp.ScaleY = 1 + 0.025 * $onda; $Resp.ScaleX = 1 - 0.012 * $onda
    if ($S.balaoAte -and (Get-Date) -gt $S.balaoAte) { $S.balaoAte = $null; $Balao.Visibility = "Hidden" }
})

# ---------- estado vindo da Central (a cada 500 ms) ----------
$ultimo = ""; $checaPai = 0
$poll = New-Object System.Windows.Threading.DispatcherTimer
$poll.Interval = [TimeSpan]::FromMilliseconds(500)
# Busca a fala pronta (a Central leva ~1-2 s para gerar) e toca. Arquivo pequeno e local: não trava a janela.
function TocarFala {
    if ($null -eq $S.falaSeq) { return }
    $S.falaTent++
    if ($S.falaTent -gt 40) { $S.falaSeq = $null; return }
    try {
        $r = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$Porta/mascote/fala/" + $S.falaSeq + ".mp3")
        $r.Timeout = 1500; $r.Proxy = $null
        $resp = $r.GetResponse()
        try {
            if ([int]$resp.StatusCode -ne 200) { return }
            $seqF = $S.falaSeq
            $arq = Join-Path ([System.IO.Path]::GetFullPath($env:TEMP)) ("cda-fala-" + $seqF + ".mp3")
            $fs = [System.IO.File]::Create($arq); try { $resp.GetResponseStream().CopyTo($fs) } finally { $fs.Close() }
            $S.falaSeq = $null
            Get-ChildItem $env:TEMP -Filter "cda-fala-*.mp3" -EA 0 | Where-Object { $_.Name -ne ("cda-fala-" + $seqF + ".mp3") } | Remove-Item -Force -EA 0
            $Voz.Stop(); $Voz.Open([Uri]$arq); $Voz.Play()
        } finally { $resp.Close() }
    } catch { if ($S.falaTent -gt 40) { $S.falaSeq = $null } }
}
$poll.Add_Tick({
    TocarFala
    if ([MascoteWin]::Atalho -ne $S.atalho) {
        $S.atalho = [MascoteWin]::Atalho
        if ($win.IsVisible) { $S.oculto = $true; $win.Hide() } else { $S.oculto = $false; $win.Show(); $win.Topmost = $true }
    }
    $script:checaPai++
    if ($Pai -gt 0 -and $script:checaPai % 10 -eq 0 -and -not (Get-Process -Id $Pai -ErrorAction SilentlyContinue)) { Log "a Central fechou"; Sair; return }
    if ($sync.falhas -gt 60) { Log "a Central não responde há muito tempo"; Sair; return }
    $j = $sync.json
    if (-not $j -or $j -eq $script:ultimo) { return }
    $script:ultimo = $j
    try { $d = $j | ConvertFrom-Json } catch { return }
    if ($d.cfg) {
        if ($d.cfg.on -eq $false) { Log "mascote desligado nas configurações"; Sair; return }
        if ($d.cfg.id -ne $S.id) { Mascote $d.cfg.id }
        if ($d.cfg.tamanho -ne $S.tam) { Tamanho $d.cfg.tamanho }
        $Pas.ligado = $d.cfg.passear -ne $false
    }
    $S.estado = [string]$d.estado; $S.ocioso = [int]$d.ocioso
    $ocupado = $S.estado -eq "pensando" -or $S.estado -eq "trabalhando"
    $vis = $(if ($ocupado) { "Visible" } else { "Collapsed" }); if ($BParar.Visibility -ne $vis) { $BParar.Visibility = $vis; $BPararChat.Visibility = $vis }
    if ($d.seq -ne $S.seq) {
        $S.seq = $d.seq
        if ($d.balao) {
            $seg = if ($S.estado -eq "pensando" -or $S.estado -eq "trabalhando") { 0 } elseif ([int]$d.seg -gt 0) { [int]$d.seg } else { 7 }
            Falar ([string]$d.balao) $seg
            # Mascote falante: toca a resposta em voz (a Central gera o áudio com a voz deste mascote).
            if ($d.cfg.fala -and ($S.estado -eq "feito" -or $S.estado -eq "erro")) {
                $S.falaSeq = [int]$d.seq; $S.falaTent = 0
            }
        } elseif ($S.estado -eq "parado" -or $S.estado -eq "trabalhando" -or $S.estado -eq "pensando") { if (-not $S.balaoAte) { $Balao.Visibility = "Hidden" } }
    }
})

$win.Add_SourceInitialized({
    $h = [System.Windows.Interop.WindowInteropHelper]::new($win).Handle
    try { if (-not [MascoteWin]::Preparar($h)) { Log "o atalho Alt+Win+C já é usado por outro programa" } } catch { Log ("atalho: " + $_) }
})
$win.Add_ContentRendered({ try { [void][MascoteWin]::ShowWindow([System.Windows.Interop.WindowInteropHelper]::new($win).Handle, 4) } catch {} })
$win.Add_Deactivated({ if ($Rapida.Visibility -eq "Visible" -and -not $Txt.Text) { AbrirRapida $false } })

Tamanho "M"
$cfg0 = Api "GET" "/api/mascote/estado" $null
if ($cfg0 -and $cfg0.cfg) { Tamanho $cfg0.cfg.tamanho; Mascote $cfg0.cfg.id } else { Mascote "verdinho" }
Posicionar
$anim.Start(); $poll.Start()
Log ("aberta: " + $S.id + " / " + $S.tam)
$nomeMasc = ($info.mascotes | Where-Object { $_.id -eq $S.id } | Select-Object -First 1).nome; if (-not $nomeMasc) { $nomeMasc = "seu assistente" }
$Pas.acao = "acenando"; $Pas.ate = (Get-Date).AddMilliseconds(2900)
Falar ("Oi, eu sou " + $nomeMasc + " • passe o mouse em mim para mandar uma tarefa.") 6
$Voz = New-Object System.Windows.Media.MediaPlayer
$Voz.Volume = 1.0
$Voz.Add_MediaFailed({ param($remetente, $e) try { Log ("fala não tocou: " + $e.ErrorException.Message) } catch {} })
$win.Dispatcher.Add_UnhandledException({ param($remetente, $e) try { Log ("ERRO na janela (o mascote continua aberto): " + $e.Exception.Message) } catch {}; $e.Handled = $true })
$win.ShowDialog() | Out-Null
$sync.vivo = $false
try { $bg.Stop(); $rs.Close() } catch {}
try { $mutex.ReleaseMutex() } catch {}
Log "fechada"
