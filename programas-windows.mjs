// Central de Agentes — PROGRAMAS DO WINDOWS sem print e sem posição fixa na tela.
// Lê a janela pela acessibilidade do Windows (os mesmos dados que leitores de tela usam) e devolve uma lista
// curta de texto com números: [1] Botão "Salvar", [2] Campo "Cliente" = "ACME"…
// O cérebro responde "clicar 1" / "digitar 2" e a ação é feita direto no controle (funciona com a janela em
// qualquer lugar ou tamanho). Antes de cada ação, uma moldura verde pisca no controle para o dono ver.
// Um único processo do PowerShell fica aberto enquanto há uso (rápido) e fecha sozinho depois de 10 min parado.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";

const WIN = process.platform === "win32";
// Botões que mudam algo fora do computador ou apagam: só com o SIM do dono.
const RISCO = /(excluir|apagar|deletar|remover|eliminar|enviar|transmitir|pagar|pagamento|transferir|transfer[êe]ncia|emitir|faturar|finalizar|confirmar|aprovar|autorizar|estornar|cancelar (a |o )?(nota|pedido|venda|t[íi]tulo)|baixar t[íi]tulo|liquidar|assinar|publicar|delete|remove|send|submit|pay|confirm|approve)/i;

const WORKER_PS1 = String.raw`
$ErrorActionPreference = "Stop"
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System; using System.Drawing; using System.Windows.Forms; using System.Runtime.InteropServices;
public static class W32 {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, int d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte sc, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  public static void Frente(IntPtr h) {
    if (IsIconic(h)) ShowWindow(h, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); // ALT: libera trazer a janela para frente
    SetForegroundWindow(h);
  }
  public static void Mover(int x, int y, bool devagar) {
    if (devagar) { POINT p; GetCursorPos(out p); for (int i = 1; i <= 15; i++) { SetCursorPos(p.X + (x - p.X) * i / 15, p.Y + (y - p.Y) * i / 15); System.Threading.Thread.Sleep(18); } }
    SetCursorPos(x, y);
  }
  public static void Clique(int x, int y, bool direito, bool duplo, bool devagar) {
    Mover(x, y, devagar); System.Threading.Thread.Sleep(60);
    uint d = direito ? 0x8u : 0x2u, u = direito ? 0x10u : 0x4u;
    mouse_event(d, 0, 0, 0, UIntPtr.Zero); mouse_event(u, 0, 0, 0, UIntPtr.Zero);
    if (duplo) { System.Threading.Thread.Sleep(80); mouse_event(d, 0, 0, 0, UIntPtr.Zero); mouse_event(u, 0, 0, 0, UIntPtr.Zero); }
  }
  public static void Roda(int x, int y, int passos) { SetCursorPos(x, y); mouse_event(0x800, 0, 0, -120 * passos, UIntPtr.Zero); }
}
public class Moldura : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams { get { CreateParams c = base.CreateParams; c.ExStyle |= 0x08000000 | 0x80 | 0x20 | 0x8; return c; } }
  public Moldura(Rectangle r) {
    FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true; StartPosition = FormStartPosition.Manual;
    BackColor = Color.FromArgb(0, 200, 110); int b = 4;
    Bounds = new Rectangle(r.X - b, r.Y - b, r.Width + 2 * b, r.Height + 2 * b);
    Region g = new Region(new Rectangle(0, 0, Bounds.Width, Bounds.Height)); g.Exclude(new Rectangle(b, b, r.Width, r.Height)); Region = g;
  }
  public static void Piscar(int x, int y, int w, int h) {
    if (w <= 0 || h <= 0) return;
    try {
      using (Moldura m = new Moldura(new Rectangle(x, y, w, h))) {
        for (int k = 0; k < 2; k++) {
          m.Show(); m.Refresh(); DateTime f = DateTime.Now.AddMilliseconds(260); while (DateTime.Now < f) { Application.DoEvents(); System.Threading.Thread.Sleep(15); }
          m.Hide(); Application.DoEvents(); System.Threading.Thread.Sleep(90);
        }
        m.Show(); m.Refresh(); DateTime g2 = DateTime.Now.AddMilliseconds(220); while (DateTime.Now < g2) { Application.DoEvents(); System.Threading.Thread.Sleep(15); }
        m.Close();
      }
    } catch { }
  }
}
"@
[W32]::SetProcessDPIAware() | Out-Null

$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$TS = [System.Windows.Automation.TreeScope]
$VP = [System.Windows.Automation.ValuePattern]
$TP = [System.Windows.Automation.TogglePattern]
$NOMES = @{ Button="Botão"; SplitButton="Botão"; Edit="Campo"; Document="Área de texto"; ComboBox="Lista"; CheckBox="Caixa"; RadioButton="Opção"; MenuItem="Menu"; TabItem="Aba"; ListItem="Item"; DataItem="Linha"; TreeItem="Pasta/Item"; Hyperlink="Link"; Spinner="Número"; Slider="Controle"; HeaderItem="Coluna"; Text="Texto"; Window="Janela"; Custom="Controle" }
$TIPOS = @($CT::Button,$CT::SplitButton,$CT::Edit,$CT::Document,$CT::ComboBox,$CT::CheckBox,$CT::RadioButton,$CT::MenuItem,$CT::TabItem,$CT::ListItem,$CT::DataItem,$CT::TreeItem,$CT::Hyperlink,$CT::Spinner,$CT::Slider,$CT::HeaderItem,$CT::Text,$CT::Window)
$conds = @(); foreach ($t in $TIPOS) { $conds += New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $t) }
$COND = New-Object System.Windows.Automation.OrCondition($conds)
$NL = [string][char]10
$global:mapa = @{}; $global:janela = $null; $global:nomeProc = @{}

function Cortar($s, $n) { $s = [string]$s; $s = ($s -replace '\s+', ' ').Trim(); if ($s.Length -gt $n) { $s.Substring(0, $n) + '…' } else { $s } }
function Proc($procId) {
  if (-not $global:nomeProc.ContainsKey($procId)) { try { $global:nomeProc[$procId] = (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch { $global:nomeProc[$procId] = '' } }
  $global:nomeProc[$procId]
}
function Viva($e) { try { $null = $e.Current.ControlType; $true } catch { $false } }
function Janelas() {
  $out = @()
  foreach ($w in $AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
    try { $c = $w.Current; if (-not $c.Name -or $c.IsOffscreen -or $c.Name -eq 'Program Manager') { continue }
      $out += [pscustomobject]@{ janela = $c.Name; programa = (Proc $c.ProcessId); id = $c.NativeWindowHandle } } catch {}
  }
  $out
}
function AcharJanela($q) {
  if ($q -and "$q" -match '^\d+$') { $e = $AE::FromHandle([IntPtr][long]$q); return $e }
  if ($q) {
    $q2 = "$q".ToLower(); $melhor = $null
    foreach ($w in $AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
      try { $c = $w.Current; if (-not $c.Name -or $c.IsOffscreen) { continue }
        if ($c.Name.ToLower().Contains($q2)) { return $w }
        if (-not $melhor -and (Proc $c.ProcessId).ToLower() -eq $q2.Replace('.exe','')) { $melhor = $w } } catch {}
    }
    if ($melhor) { return $melhor }
    throw "Não achei a janela '$q'. Use acao=janelas para ver as abertas (ou abra o programa com a ferramenta abrir)."
  }
  if ($global:janela -and (Viva $global:janela)) { return $global:janela }
  $AE::FromHandle([W32]::GetForegroundWindow())
}
function Valor($e) { try { $v = $e.GetCachedPropertyValue($VP::ValueProperty, $true); if ($v -is [string]) { return $v } } catch {} ; $null }
function Ler($q, $filtro, $inicio, $max) {
  $w = AcharJanela $q; $global:janela = $w; $global:mapa = @{}
  $cr = New-Object System.Windows.Automation.CacheRequest
  foreach ($p in @($AE::NameProperty, $AE::ControlTypeProperty, $AE::IsOffscreenProperty, $AE::IsEnabledProperty, $AE::IsPasswordProperty, $AE::HasKeyboardFocusProperty, $VP::ValueProperty, $TP::ToggleStateProperty)) { $cr.Add($p) }
  $cr.AutomationElementMode = [System.Windows.Automation.AutomationElementMode]::Full
  $h = $cr.Activate(); try { $els = $w.FindAll($TS::Descendants, $COND) } finally { $h.Dispose() }
  $c = $w.Current; $linhas = New-Object System.Collections.Generic.List[string]; $n = 0; $mostrados = 0; $textos = 0; $ultimoTexto = ''; $f = "$filtro".ToLower()
  foreach ($e in $els) {
    try {
      if ($e.Cached.IsOffscreen) { continue }
      $tipo = $e.Cached.ControlType.ProgrammaticName -replace '^ControlType\.', ''; $nome = Cortar $e.Cached.Name 70
      if ($tipo -eq 'Text') { if ($nome) { $ultimoTexto = $nome; if (-not $f -and $textos -lt 50 -and $n -ge $inicio) { $linhas.Add("  · $nome"); $textos++ } } ; continue }
      if ($tipo -eq 'Window') { if ($nome) { $linhas.Add("## Janela: $nome") } ; continue }
      $val = Valor $e
      if (-not $nome -and -not $val -and $tipo -notin @('Edit','ComboBox','Document','Spinner')) { continue }
      $n++; $global:mapa[$n] = $e
      if ($f -and -not ("$nome $val $ultimoTexto".ToLower().Contains($f))) { continue }
      if ($n -le $inicio) { continue }
      if ($mostrados -ge $max) { continue }
      $rot = $NOMES[$tipo]; if (-not $rot) { $rot = $tipo }
      if ($e.Cached.IsPassword) { $rot = 'Campo de SENHA' }
      $t = "[$n] $rot"
      if ($nome) { $t += " ""$nome""" } elseif ($ultimoTexto -and $tipo -in @('Edit','ComboBox','Spinner')) { $t += " (perto de ""$ultimoTexto"")" }
      if ($val -and -not $e.Cached.IsPassword -and $val -ne $nome) { $t += " = ""$(Cortar $val 80)""" }
      try { $ts = $e.GetCachedPropertyValue($TP::ToggleStateProperty, $true); if ($ts -is [System.Windows.Automation.ToggleState]) { $t += $(if ("$ts" -eq 'On') { ' ☑' } else { ' ☐' }) } } catch {}
      if (-not $e.Cached.IsEnabled) { $t += ' (desativado)' }
      if ($e.Cached.HasKeyboardFocus) { $t += ' ◀ foco' }
      $linhas.Add($t); $mostrados++
    } catch {}
  }
  $cab = "Janela: $($c.Name) — programa: $(Proc $c.ProcessId) (id $($c.NativeWindowHandle))"
  if ($n -eq 0) { $cab += "$NL(Este programa não mostra os controles ao Windows. Use atalhos de teclado (acao=tecla) ou, em último caso, o print com caixas numeradas (visao-som.ps1).)" }
  $resto = $n - $inicio - $mostrados
  $pe = if ($resto -gt 0 -and -not $f) { "$NL… mais $resto elementos: use inicio=$($inicio + $mostrados) ou um filtro (ex.: filtro=""relatório"")." } else { '' }
  "$cab$NL$($linhas -join "$NL")$pe"
}
function Elemento($ref) {
  $e = $global:mapa[[int]$ref]
  if (-not $e -or -not (Viva $e)) { throw "O elemento [$ref] não existe mais. Leia a janela de novo (os números mudam quando a janela muda)." }
  $e
}
function Ret($e) { $r = $e.Current.BoundingRectangle; if ($r.IsEmpty -or $r.Width -le 0) { return $null }; $r }
function Piscar($e) { $r = Ret $e; if ($r) { [Moldura]::Piscar([int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height) } }
function Pat($e, $p) { $o = $null; if ($e.TryGetCurrentPattern($p, [ref]$o)) { $o } else { $null } }
function Frente() { try { $h = [IntPtr]$global:janela.Current.NativeWindowHandle; if ($h -ne [IntPtr]::Zero) { [W32]::Frente($h); Start-Sleep -Milliseconds 150 } } catch {} }
function CliqueMouse($e, $a) {
  $r = Ret $e; if (-not $r) { throw "O elemento não está visível na tela. Role a janela (acao=rolar) e leia de novo." }
  Frente; [W32]::Clique([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2), [bool]$a.direito, [bool]$a.duplo, [bool]$a.mouse)
}
function Clicar($a) {
  $e = Elemento $a.ref; Piscar $e
  if ($a.mouse -or $a.duplo -or $a.direito) { CliqueMouse $e $a; return 'mouse' }
  $p = Pat $e ([System.Windows.Automation.InvokePattern]::Pattern); if ($p) { $p.Invoke(); return 'acionado' }
  $p = Pat $e ([System.Windows.Automation.TogglePattern]::Pattern); if ($p) { $p.Toggle(); return 'marcado/desmarcado' }
  $p = Pat $e ([System.Windows.Automation.SelectionItemPattern]::Pattern); if ($p) { $p.Select(); return 'selecionado' }
  $p = Pat $e ([System.Windows.Automation.ExpandCollapsePattern]::Pattern); if ($p) { if ("$($p.Current.ExpandCollapseState)" -eq 'Collapsed') { $p.Expand() } else { $p.Collapse() }; return 'aberto/fechado' }
  CliqueMouse $e $a; 'mouse'
}
function Escapar($t) { ([string]$t) -replace '([+^%~(){}\[\]])', '{$1}' -replace "\r?\n", '{ENTER}' }
function Digitar($a) {
  $e = Elemento $a.ref
  if ($e.Current.IsPassword) { throw "SENHA" }
  Piscar $e; $texto = [string]$a.texto; $limpar = $a.limpar -ne $false
  $p = Pat $e $VP::Pattern
  if ($p -and -not $p.Current.IsReadOnly -and -not $a.teclado) {
    if (-not $limpar) { $texto = $p.Current.Value + $texto }
    $p.SetValue($texto); try { $e.SetFocus() } catch {}
  } else {
    Frente; try { $e.SetFocus() } catch { CliqueMouse $e $a }
    Start-Sleep -Milliseconds 80
    if ($limpar) { [System.Windows.Forms.SendKeys]::SendWait('^a{DEL}') }
    [System.Windows.Forms.SendKeys]::SendWait((Escapar $texto))
  }
  if ($a.enter) { Frente; try { $e.SetFocus() } catch {}; [System.Windows.Forms.SendKeys]::SendWait('{ENTER}') }
}
function Escolher($a) {
  $e = Elemento $a.ref; Piscar $e; $op = ([string]$a.texto).ToLower()
  $ec = Pat $e ([System.Windows.Automation.ExpandCollapsePattern]::Pattern); if ($ec) { try { $ec.Expand(); Start-Sleep -Milliseconds 350 } catch {} }
  $cond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::ListItem)
  $itens = @($e.FindAll($TS::Descendants, $cond)); if (-not $itens.Count -and $global:janela) { $itens = @($global:janela.FindAll($TS::Descendants, $cond)) }
  $alvo = $itens | Where-Object { $_.Current.Name.ToLower() -eq $op } | Select-Object -First 1
  if (-not $alvo) { $alvo = $itens | Where-Object { $_.Current.Name.ToLower().Contains($op) } | Select-Object -First 1 }
  if ($alvo) {
    $s = Pat $alvo ([System.Windows.Automation.SelectionItemPattern]::Pattern); if ($s) { $s.Select() } else { $i = Pat $alvo ([System.Windows.Automation.InvokePattern]::Pattern); if ($i) { $i.Invoke() } else { CliqueMouse $alvo $a } }
    if ($ec) { try { $ec.Collapse() } catch {} }; return "Escolhi: $($alvo.Current.Name)"
  }
  $v = Pat $e $VP::Pattern; if ($v -and -not $v.Current.IsReadOnly) { $v.SetValue([string]$a.texto); return "Escrevi: $($a.texto)" }
  if ($ec) { try { $ec.Collapse() } catch {} }
  $ops = ($itens | Select-Object -First 25 | ForEach-Object { $_.Current.Name }) -join ' | '
  throw "Não achei a opção '$($a.texto)'. Opções: $ops"
}
$TECLAS = @{ enter='{ENTER}'; tab='{TAB}'; esc='{ESC}'; backspace='{BACKSPACE}'; delete='{DEL}'; del='{DEL}'; espaco=' '; 'seta-baixo'='{DOWN}'; 'seta-cima'='{UP}'; 'seta-esquerda'='{LEFT}'; 'seta-direita'='{RIGHT}'; pagedown='{PGDN}'; pageup='{PGUP}'; home='{HOME}'; end='{END}'; inicio='{HOME}'; fim='{END}' }
1..12 | ForEach-Object { $TECLAS["f$_"] = "{F$_}" }
function Tecla($a) {
  Frente
  $partes = ([string]$a.tecla).ToLower() -split '\+'; $mod = ''; $k = $partes[-1]
  foreach ($m in $partes[0..($partes.Count - 2)]) { if ($partes.Count -lt 2) { break }; switch ($m) { 'ctrl' { $mod += '^' } 'alt' { $mod += '%' } 'shift' { $mod += '+' } } }
  $s = $TECLAS[$k]; if (-not $s) { if ($k.Length -eq 1) { $s = Escapar $k } else { throw "Tecla desconhecida: $k" } }
  [System.Windows.Forms.SendKeys]::SendWait("$mod$s")
}
function Rolar($a) {
  $alvo = if ($a.ref) { Elemento $a.ref } else { $global:janela }
  $sc = $null; $x = $alvo
  while ($x -and -not $sc) { $sc = Pat $x ([System.Windows.Automation.ScrollPattern]::Pattern); if (-not $sc) { $x = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($x) } }
  if (-not $sc -and $global:janela) { $sc = @($global:janela.FindAll($TS::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { Pat $_ ([System.Windows.Automation.ScrollPattern]::Pattern) } | Where-Object { $_ -and $_.Current.VerticallyScrollable }) | Select-Object -First 1 }
  $SA = [System.Windows.Automation.ScrollAmount]
  if ($sc -and $sc.Current.VerticallyScrollable) {
    switch ("$($a.direcao)") { 'cima' { $sc.ScrollVertical($SA::LargeDecrement) } 'topo' { $sc.SetScrollPercent(-1, 0) } 'fim' { $sc.SetScrollPercent(-1, 100) } default { $sc.ScrollVertical($SA::LargeIncrement) } }
  } else { $r = Ret $alvo; if ($r) { Frente; [W32]::Roda([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2), $(if ("$($a.direcao)" -eq 'cima') { -5 } else { 5 })) } }
}
function DepoisDaAcao($a) {
  Start-Sleep -Milliseconds ([int]$(if ($a.esperar) { [math]::Min(30, [double]$a.esperar) * 1000 } else { 450 }))
  # se abriu uma janela nova do mesmo programa (ex.: uma caixa de diálogo), passa a ler ela
  try { $f = $AE::FromHandle([W32]::GetForegroundWindow()); if ($f -and $global:janela -and $f.Current.ProcessId -eq $global:janela.Current.ProcessId -and $f.Current.NativeWindowHandle -ne $global:janela.Current.NativeWindowHandle) { $global:janela = $f } } catch {}
  if (-not (Viva $global:janela)) { $global:janela = $AE::FromHandle([W32]::GetForegroundWindow()) }
  Ler $null $null 0 ([int]$(if ($a.max) { $a.max } else { 120 }))
}
function Info($a) { $e = Elemento $a.ref; $c = $e.Current; "$($c.ControlType.ProgrammaticName -replace '^ControlType\.', '')|$($c.Name)|$($global:janela.Current.Name)" }

while ($true) {
  $l = [Console]::In.ReadLine(); if ($null -eq $l) { break }
  try {
    $a = $l | ConvertFrom-Json
    $r = switch ("$($a.acao)") {
      'janelas' { (Janelas | ForEach-Object { "- $($_.janela) — $($_.programa) (id $($_.id))" }) -join "$NL" }
      'ler' { Ler $a.janela $a.filtro ([int]$a.inicio) ([int]$(if ($a.max) { $a.max } else { 150 })) }
      'info' { Info $a }
      'focar' { $global:janela = AcharJanela $a.janela; Frente; Ler $null $null 0 120 }
      'clicar' { $how = Clicar $a; "Cliquei em [$($a.ref)] ($how).$NL$NL" + (DepoisDaAcao $a) }
      'digitar' { Digitar $a; "Digitei em [$($a.ref)]$(if ($a.enter) { ' e apertei Enter' }).$NL$NL" + (DepoisDaAcao $a) }
      'escolher' { $m = Escolher $a; "$m$NL$NL" + (DepoisDaAcao $a) }
      'tecla' { if ($a.janela) { $global:janela = AcharJanela $a.janela }; Tecla $a; "Tecla $($a.tecla) enviada.$NL$NL" + (DepoisDaAcao $a) }
      'rolar' { Rolar $a; DepoisDaAcao $a }
      default { throw "Ação desconhecida: $($a.acao)" }
    }
    [Console]::Out.WriteLine((@{ ok = $true; r = [string]$r } | ConvertTo-Json -Compress))
  } catch {
    [Console]::Out.WriteLine((@{ ok = $false; r = [string]$_.Exception.Message } | ConvertTo-Json -Compress))
  }
  [Console]::Out.Flush()
}
`;

export function criarProgramas({ PASTA_TEMP = os.tmpdir(), log = () => {} } = {}) {
  let proc = null, buf = "", fila = Promise.resolve(), espera = null, ocioso = null;

  function iniciar() {
    if (proc && !proc.killed && proc.exitCode === null) return proc;
    fs.mkdirSync(PASTA_TEMP, { recursive: true });
    const arq = path.join(PASTA_TEMP, "programas-windows.ps1");
    fs.writeFileSync(arq, "﻿" + WORKER_PS1, "utf8"); // com BOM: o PowerShell 5.1 lê os acentos certo
    proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", arq], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    buf = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (d) => {
      buf += d; let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const linha = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!linha.startsWith("{")) continue;
        const e = espera; espera = null;
        try { const j = JSON.parse(linha); e?.res(j); } catch (err) { e?.rej(err); }
      }
    });
    proc.stderr.setEncoding("utf8"); proc.stderr.on("data", (d) => log("programas: " + String(d).slice(0, 300)));
    proc.on("exit", () => { const e = espera; espera = null; e?.rej(new Error("O leitor de programas fechou. Tente de novo.")); proc = null; });
    log("programas: leitor do Windows iniciado");
    return proc;
  }
  function fechar() { clearTimeout(ocioso); try { proc?.kill(); } catch {} proc = null; }
  function pedir(obj, ms = 45000) {
    const tarefa = fila.catch(() => {}).then(() => new Promise((res, rej) => {
      const p = iniciar();
      const t = setTimeout(() => { espera = null; fechar(); rej(new Error("O programa demorou demais para responder (pode estar travado ou com uma janela muito grande). Tente ler com um filtro.")); }, ms);
      espera = { res: (j) => { clearTimeout(t); res(j); }, rej: (e) => { clearTimeout(t); rej(e); } };
      p.stdin.write(JSON.stringify(obj) + "\n");
    }));
    fila = tarefa;
    clearTimeout(ocioso); ocioso = setTimeout(fechar, 10 * 60 * 1000);
    return tarefa.then((j) => { if (!j.ok) throw new Error(j.r); return j.r; });
  }

  // Espera um arquivo novo terminar de baixar (Downloads ou outra pasta).
  async function esperarDownload(a) {
    const pasta = a.pasta ? path.resolve(String(a.pasta)) : path.join(os.homedir(), "Downloads");
    const limite = Date.now() + Math.min(600, Math.max(5, Number(a.segundos) || 120)) * 1000;
    const desde = Date.now() - Math.max(0, Number(a.desde_segundos) || 60) * 1000;
    const parcial = /\.(crdownload|part|partial|tmp|download)$/i;
    const filtro = a.nome ? String(a.nome).toLowerCase() : "";
    let ultimo = null;
    while (Date.now() < limite) {
      let arqs = [];
      try { arqs = fs.readdirSync(pasta).map((n) => { try { const st = fs.statSync(path.join(pasta, n)); return st.isFile() ? { n, st } : null; } catch { return null; } }).filter(Boolean); } catch { return "Pasta não encontrada: " + pasta; }
      const baixando = arqs.some((x) => parcial.test(x.n) && x.st.mtimeMs >= desde);
      const novos = arqs.filter((x) => !parcial.test(x.n) && x.st.mtimeMs >= desde && (!filtro || x.n.toLowerCase().includes(filtro))).sort((x, y) => y.st.mtimeMs - x.st.mtimeMs);
      if (novos.length && !baixando) {
        const f = novos[0];
        if (ultimo && ultimo.n === f.n && ultimo.size === f.st.size) return `Download concluído: ${path.join(pasta, f.n)} (${(f.st.size / 1024).toFixed(0)} KB)`;
        ultimo = { n: f.n, size: f.st.size };
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return "Nenhum download novo terminou em " + pasta + " no tempo de espera.";
  }

  const ferramenta = {
    nome: "programa",
    descricao: "Usa PROGRAMAS INSTALADOS no Windows do dono (ERP de computador, Excel, Explorador de Arquivos, qualquer janela) sem print: lê a janela como lista de texto com números [n] e age direto no controle. Fluxo: abrir o programa (ferramenta abrir) → programa acao=janelas (ver as abertas) → acao=ler janela=\"parte do título ou nome do programa\" → clicar/digitar/escolher com o número → confira a lista que volta. Use filtro para ler só o que interessa (economiza). Para esperar um relatório baixar use acao=esperar_download. Se a janela vier sem elementos, use atalhos (acao=tecla) ou peça ajuda ao dono. Não use para sites (use navegador) nem para WhatsApp (use os conectores).",
    esquema: {
      type: "object",
      properties: {
        acao: { type: "string", enum: ["janelas", "ler", "focar", "clicar", "digitar", "escolher", "tecla", "rolar", "esperar_download"] },
        janela: { type: "string", description: "parte do título da janela, nome do programa (ex.: excel) ou id; vazio = a última usada" },
        ref: { type: "number", description: "número do elemento [n] da última leitura" },
        texto: { type: "string", description: "o que digitar, ou a opção a escolher" },
        enter: { type: "boolean", description: "apertar Enter depois de digitar" },
        limpar: { type: "boolean", description: "apagar o que já tinha no campo (padrão: sim)" },
        teclado: { type: "boolean", description: "digitar tecla por tecla (use se o programa não aceitar o texto colocado direto)" },
        tecla: { type: "string", description: "enter, tab, esc, f1…f12, seta-baixo, pagedown, ou combinação: ctrl+s, alt+f, ctrl+shift+n" },
        direcao: { type: "string", enum: ["baixo", "cima", "topo", "fim"] },
        filtro: { type: "string", description: "ler só elementos com este texto (ex.: relatório, salvar)" },
        inicio: { type: "number", description: "continuar a lista a partir deste número" },
        duplo: { type: "boolean", description: "clique duplo (abrir item de lista/pasta)" },
        direito: { type: "boolean", description: "clique com o botão direito" },
        esperar: { type: "number", description: "segundos para esperar depois da ação (programas lentos)" },
        mouse: { type: "boolean", description: "mostrar o mouse andando até o controle antes de agir (use quando o dono pedir para acompanhar/ver o mouse)" },
        pasta: { type: "string", description: "esperar_download: pasta a vigiar (padrão: Downloads)" },
        nome: { type: "string", description: "esperar_download: parte do nome do arquivo" },
        segundos: { type: "number", description: "esperar_download: tempo máximo (padrão 120)" },
      },
      required: ["acao"],
    },
  };

  // ctx: { aprovar, mostrarMouse }
  async function usar(a = {}, ctx = {}) {
    if (a.acao === "esperar_download") return esperarDownload(a);
    if (!WIN) return "Este computador fica na nuvem e não tem programas com tela. Use comando/codigo.";
    if (["clicar", "digitar", "escolher"].includes(a.acao) && !a.ref) return "Diga o número do elemento (ref). Leia a janela antes (acao=ler).";
    if (a.acao === "clicar") {
      const partes = String(await pedir({ acao: "info", ref: a.ref })).split("|");
      const tipo = partes[0], jan = partes[partes.length - 1], nome = partes.slice(1, -1).join("|");
      if (RISCO.test(nome) && !(await ctx.aprovar?.(`Clicar em "${nome}" no programa "${jan}".`))) return `O dono NÃO autorizou clicar em "${nome}". Não tente de outro jeito; explique e ofereça alternativa.`;
      log(`programas: clicar ${tipo} "${nome}" em "${jan}"`);
    }
    if (a.acao === "tecla" && /^(alt\+f4|ctrl\+w|ctrl\+q|delete|del|shift\+delete)$/i.test(String(a.tecla || "").trim()) && !(await ctx.aprovar?.(`Apertar ${a.tecla} no programa (fecha ou apaga algo).`))) return "O dono NÃO autorizou essa tecla.";
    try {
      return await pedir({ ...a, mouse: !!(a.mouse || ctx.mostrarMouse) }, a.acao === "ler" || a.acao === "janelas" ? 45000 : 60000 + (Number(a.esperar) || 0) * 1000);
    } catch (e) {
      if (e.message === "SENHA") return "Esse campo é de SENHA. Eu não digito senhas: peça para o dono digitar ele mesmo e avise quando terminar.";
      throw e;
    }
  }

  return { ferramenta, usar, fechar };
}
