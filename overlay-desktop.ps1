# Aviso na tela enquanto o agente controla o computador: borda verde + faixa no topo.
# Nao bloqueia o mouse (os cliques passam pela janela).
param(
    [ValidateSet("show", "hide", "test")]
    [string]$Action = "show",
    [int]$DurationSec = 0,
    [string]$Name = "Central de Agentes"
)

$LockFile = "$env:TEMP\cda_desktop_overlay.pid"
trap { try { [Console]::Out.WriteLine((Get-Date -Format s) + " aviso ERRO: " + $_); [Console]::Out.Flush() } catch {}; continue }
try { [Console]::Out.WriteLine((Get-Date -Format s) + " aviso: " + $Action + " (pid " + $PID + ")"); [Console]::Out.Flush() } catch {}

if ($Action -eq "hide") {
    if (Test-Path $LockFile) {
        $pidToKill = Get-Content $LockFile -ErrorAction SilentlyContinue
        if ($pidToKill) {
            Stop-Process -Id $pidToKill -Force -ErrorAction SilentlyContinue
        }
        Remove-Item $LockFile -Force -ErrorAction SilentlyContinue
    }
    # Garante: fecha qualquer aviso que ainda esteja abrindo.
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like '*overlay-desktop.ps1*-Action show*' -and $_.ProcessId -ne $PID } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    exit 0
}

# Se ja esta rodando, nao duplica
if (Test-Path $LockFile) {
    $existingPid = Get-Content $LockFile -ErrorAction SilentlyContinue
    if ($existingPid -and (Get-Process -Id $existingPid -ErrorAction SilentlyContinue)) {
        exit 0
    }
}

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

$win32 = @"
using System;
using System.Runtime.InteropServices;
public class Win32Helper {
    public const int GWL_EXSTYLE = -20;
    public const int WS_EX_TRANSPARENT = 0x00000020;
    public const int WS_EX_LAYERED = 0x00080000;
    public const int WS_EX_TOOLWINDOW = 0x00000080;

    [DllImport("user32.dll")]
    public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll")]
    public static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("kernel32.dll")]
    public static extern IntPtr GetConsoleWindow();
}
"@
Add-Type -TypeDefinition $win32 -ErrorAction SilentlyContinue
# Quando a Central abre este script escondido, o Windows esconde tambem a primeira janela que aparecer.
# Gasta essa "primeira vez" com a janela do console (que ja fica escondida), para o aviso aparecer.
try { [void][Win32Helper]::ShowWindow([Win32Helper]::GetConsoleWindow(), 0) } catch {}

$safeName = [System.Security.SecurityElement]::Escape($Name)
[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="CentralDeAgentesDesktopOverlay"
        WindowStyle="None"
        AllowsTransparency="True"
        Background="Transparent"
        Topmost="True"
        ShowInTaskbar="False"
        WindowState="Maximized">
    <Grid>
        <Border x:Name="Frame" BorderBrush="#22E08A" BorderThickness="14" CornerRadius="0">
            <Border.Effect>
                <DropShadowEffect Color="#3DDC97" BlurRadius="45" ShadowDepth="0" Opacity="1"/>
            </Border.Effect>
        </Border>
        <Border HorizontalAlignment="Center" VerticalAlignment="Top" Margin="0,14,0,0"
                Background="#F21F4E3D" BorderBrush="#3DDC97" BorderThickness="1.5" CornerRadius="22" Padding="20,8">
            <Border.Effect>
                <DropShadowEffect Color="#000000" BlurRadius="18" ShadowDepth="5" Opacity="0.6"/>
            </Border.Effect>
            <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
                <Ellipse x:Name="Dot" Width="11" Height="11" Fill="#3DDC97" Margin="0,0,12,0">
                    <Ellipse.Effect>
                        <DropShadowEffect Color="#3DDC97" BlurRadius="10" ShadowDepth="0" Opacity="1"/>
                    </Ellipse.Effect>
                </Ellipse>
                <StackPanel VerticalAlignment="Center">
                    <TextBlock Text="$safeName est&#225; controlando este computador"
                               Foreground="#FFFFFF" FontWeight="Bold" FontSize="13" FontFamily="Segoe UI"/>
                    <TextBlock Text="Tarefa em andamento &#8212; evite usar o mouse e o teclado at&#233; terminar"
                               Foreground="#C9F5DF" FontSize="10.5" FontFamily="Segoe UI" Margin="0,1,0,0"/>
                </StackPanel>
            </StackPanel>
        </Border>
    </Grid>
</Window>
"@

$reader = [System.Xml.XmlNodeReader]::new($xaml)
$window = [System.Windows.Markup.XamlReader]::Load($reader)

# Registra PID para fechar quando o agente terminar
$pid | Set-Content $LockFile

$window.Add_SourceInitialized({
    $helper = [System.Windows.Interop.WindowInteropHelper]::new($window)
    $hwnd = $helper.Handle
    $style = [Win32Helper]::GetWindowLong($hwnd, [Win32Helper]::GWL_EXSTYLE)
    [void][Win32Helper]::SetWindowLong($hwnd, [Win32Helper]::GWL_EXSTYLE, ($style -bor [Win32Helper]::WS_EX_TRANSPARENT -bor [Win32Helper]::WS_EX_LAYERED -bor [Win32Helper]::WS_EX_TOOLWINDOW))
})

# Ponto verde pulsando (mostra que esta ativo).
# Borda verde forte piscando (some e volta a cada 0,7 s).
$frame = $window.FindName("Frame")
if ($frame) {
    $blink = New-Object System.Windows.Media.Animation.DoubleAnimation(1.0, 0.15, [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(700)))
    $blink.AutoReverse = $true
    $blink.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever
    $frame.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $blink)
}
$dot = $window.FindName("Dot")
if ($dot) {
    $anim = New-Object System.Windows.Media.Animation.DoubleAnimation(1.0, 0.25, [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(800)))
    $anim.AutoReverse = $true
    $anim.RepeatBehavior = [System.Windows.Media.Animation.RepeatBehavior]::Forever
    $dot.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $anim)
}

if ($DurationSec -gt 0) {
    $timer = [System.Windows.Threading.DispatcherTimer]::new()
    $timer.Interval = [TimeSpan]::FromSeconds($DurationSec)
    $timer.Add_Tick({
        $window.Close()
        Remove-Item $LockFile -Force -ErrorAction SilentlyContinue
        [System.Windows.Threading.Dispatcher]::CurrentDispatcher.InvokeShutdown()
    })
    $timer.Start()
}

$window.WindowState = "Maximized"
$window.Add_ContentRendered({ try { [Console]::Out.WriteLine((Get-Date -Format s) + " aviso: visivel"); [Console]::Out.Flush() } catch {} })
$window.ShowDialog() | Out-Null
Remove-Item $LockFile -Force -ErrorAction SilentlyContinue

