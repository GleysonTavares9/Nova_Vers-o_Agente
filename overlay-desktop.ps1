# Overlay visual transparente de alta tecnologia para o Desktop fisico
# Central de Agentes - Borda verde neon e indicador de modo autonomo
param(
    [ValidateSet("show", "hide", "test")]
    [string]$Action = "show",
    [int]$DurationSec = 0
)

$LockFile = "$env:TEMP\cda_desktop_overlay.pid"

if ($Action -eq "hide") {
    if (Test-Path $LockFile) {
        $pidToKill = Get-Content $LockFile -ErrorAction SilentlyContinue
        if ($pidToKill) {
            Stop-Process -Id $pidToKill -Force -ErrorAction SilentlyContinue
        }
        Remove-Item $LockFile -Force -ErrorAction SilentlyContinue
    }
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
}
"@
Add-Type -TypeDefinition $win32 -ErrorAction SilentlyContinue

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
        <!-- Borda Translúcida Verde Neon com Glow -->
        <Border BorderBrush="#10b981" BorderThickness="5" CornerRadius="0">
            <Border.Effect>
                <DropShadowEffect Color="#10b981" BlurRadius="28" ShadowDepth="0" Opacity="0.85"/>
            </Border.Effect>
        </Border>

        <!-- Indicador Flutuante no Topo Central -->
        <Border HorizontalAlignment="Center" VerticalAlignment="Top" Margin="0,14,0,0"
                Background="#EE0F1117" BorderBrush="#10b981" BorderThickness="1.5" CornerRadius="22" Padding="18,7">
            <Border.Effect>
                <DropShadowEffect Color="#000000" BlurRadius="18" ShadowDepth="5" Opacity="0.7"/>
            </Border.Effect>
            <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
                <Ellipse Width="10" Height="10" Fill="#10b981" Margin="0,0,12,0">
                    <Ellipse.Effect>
                        <DropShadowEffect Color="#10b981" BlurRadius="8" ShadowDepth="0" Opacity="1"/>
                    </Ellipse.Effect>
                </Ellipse>
                <StackPanel VerticalAlignment="Center">
                    <TextBlock Text="⚡ CENTRAL DE AGENTES · MODO AUTÔNOMO ATIVO"
                               Foreground="#FFFFFF" FontWeight="Bold" FontSize="11" FontFamily="Segoe UI, system-ui"/>
                    <TextBlock Text="Executando em tempo real no seu computador"
                               Foreground="#94A3B8" FontSize="9.5" FontFamily="Segoe UI, system-ui" Margin="0,1,0,0"/>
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

$window.ShowDialog() | Out-Null
Remove-Item $LockFile -Force -ErrorAction SilentlyContinue

