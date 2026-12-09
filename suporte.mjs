// Suporte Remoto (acesso autônomo + agente híbrido) — estilo RustDesk/HopToDesk, dentro da Central.
// - Este computador: depois de vinculado a uma equipe (uma única vez, por quem usa o PC), fica disponível para
//   os técnicos da equipe a qualquer hora, sem ninguém precisar passar ID ou senha.
// - Técnico: vê a tela ao vivo, usa mouse e teclado, consulta o sistema, roda comandos e, se não resolver,
//   passa o chamado para o agente, que assume a tela enquanto o técnico assiste (pode pausar e retomar).
// - Segurança: chave longa por computador (só a equipe recebe), HTTPS pelo túnel, bloqueio após tentativas
//   erradas, registro de todos os acessos, aviso verde na tela durante o atendimento e botão de desligar.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn, exec } from "node:child_process";
import dgram from "node:dgram";

const AGENT_RULES = (problema, tentativas, extra) => `[SUPORTE TÉCNICO REMOTO — chamado passado pelo técnico]
Você é o técnico de TI (nível 2) atendendo ESTE computador. Um técnico humano está assistindo a tela ao vivo.
Problema relatado: ${problema || "(não informado)"}
O que o técnico já tentou: ${tentativas || "(nada informado)"}
${extra ? "Instrução adicional do técnico: " + extra + "\n" : ""}Como trabalhar:
1. O técnico está VENDO a tela: trabalhe de forma visível. Quando o pedido for fazer algo na tela (ex.: "abra o CMD", "abra o Painel de Controle", "veja a memória"), faça NA TELA com a ferramenta computer, como uma pessoa: captura → tecla Windows, digite o nome, Enter → captura para conferir. Ex.: abrir o CMD e digitar o comando lá.
2. Para diagnóstico, além da tela você pode coletar fatos com comandos rápidos (Get-Service, Get-Process, Get-PSDrive, ipconfig, Test-NetConnection, Get-Printer, Get-WinEvent). Use comandos curtos que terminam sozinhos.
3. Diga em uma linha o que vai fazer, faça UMA ação por vez e confira o resultado na tela.
4. Não reinicie o computador, não desinstale programas, não apague dados e não mexa em contas ou senhas sem o técnico pedir. Se for preciso, pare e explique por quê.
5. Faça exatamente o que o técnico pediu (não troque por outro diagnóstico). Termine com um RELATÓRIO curto: Causa provável · O que foi feito · Resultado (verificado) · Próximos passos.
6. Se a tela estiver BLOQUEADA (tela de PIN/senha do Windows): você não consegue digitar nela e nunca deve tentar adivinhar PIN ou senha. Diga ao técnico para clicar em "🔓 Desbloquear PC" no console e digitar o PIN ele mesmo; se o console avisar que o acesso com PC bloqueado não está ligado/atualizado, ele precisa ser ligado no próprio computador (Suporte remoto → Este computador).`;

// Componente opcional "Acesso com o PC bloqueado" (só na versão do site — a da Microsoft Store não permite serviço do sistema).
const ACESSO_CS = "// Central de Agentes — Acesso com o PC bloqueado (versão do site).\n//\n// O Windows protege a tela de senha: programas do usuário (como a Central) não conseguem clicar nem digitar nela.\n// Este componente roda como serviço do sistema e abre um \"ajudante\" na sessão de quem está no PC, com permissão\n// para ver e usar a tela que estiver ativa — inclusive a de senha. Assim o dono consegue desbloquear pelo acesso remoto.\n//\n// Segurança:\n//  - O ajudante só escuta em 127.0.0.1 (nada de fora da máquina chega nele) e exige um token secreto,\n//    guardado em %ProgramData%\\CentralAgentes\\acesso.token, legível só pelo sistema, administradores e usuários locais.\n//  - Quem fala com ele é a Central do próprio PC, que já exige a chave do acesso remoto.\n//\n// Modos:  CentralAcesso.exe            → serviço (instalado pelo instalar-acesso-bloqueado.ps1)\n//         CentralAcesso.exe ajudante   → ajudante (o serviço abre sozinho na sessão ativa)\nusing System;\nusing System.Collections.Generic;\nusing System.Diagnostics;\nusing System.Drawing;\nusing System.Drawing.Imaging;\nusing System.IO;\nusing System.Linq;\nusing System.Net;\nusing System.Net.Sockets;\nusing System.Runtime.InteropServices;\nusing System.ServiceProcess;\nusing System.Text;\nusing System.Threading;\n\nstatic class Comum {\n    public const int PORTA = 4190;\n    public const string VERSAO = \"2026.11.19\";\n    public const string EVENTO_SAS = \"Global\\\\CentralAcessoSAS\";\n    public static readonly string PASTA = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), \"CentralAgentes\");\n    public static string Log(string s) {\n        try { Directory.CreateDirectory(PASTA); File.AppendAllText(Path.Combine(PASTA, \"acesso.log\"), DateTime.Now.ToString(\"yyyy-MM-dd HH:mm:ss \") + s + Environment.NewLine); } catch { }\n        return s;\n    }\n}\n\n// ============================ SERVIÇO ============================\nclass Servico : ServiceBase {\n    [DllImport(\"kernel32.dll\")] static extern uint WTSGetActiveConsoleSessionId();\n    [DllImport(\"advapi32.dll\", SetLastError = true)] static extern bool OpenProcessToken(IntPtr h, uint acc, out IntPtr tok);\n    [DllImport(\"advapi32.dll\", SetLastError = true)] static extern bool DuplicateTokenEx(IntPtr tok, uint acc, IntPtr attr, int lvl, int type, out IntPtr novo);\n    [DllImport(\"advapi32.dll\", SetLastError = true)] static extern bool SetTokenInformation(IntPtr tok, int cls, ref uint info, int len);\n    [DllImport(\"advapi32.dll\", SetLastError = true, CharSet = CharSet.Unicode)]\n    static extern bool CreateProcessAsUser(IntPtr tok, string app, string cmd, IntPtr pa, IntPtr ta, bool inh, uint flags, IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);\n    [DllImport(\"kernel32.dll\")] static extern bool CloseHandle(IntPtr h);\n    [DllImport(\"kernel32.dll\")] static extern IntPtr GetCurrentProcess();\n    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]\n    struct STARTUPINFO { public int cb; public string r; public string desk; public string title; public int x, y, w, h, cx, cy, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }\n    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hp, ht; public int pid, tid; }\n\n    [DllImport(\"sas.dll\", SetLastError = true)] static extern void SendSAS(bool asUser);\n\n    Thread t, tSas; volatile bool parar; Process filho; uint sessaoFilho = 0xFFFFFFFF;\n    public Servico() { ServiceName = \"CentralAcesso\"; CanStop = true; }\n    protected override void OnStart(string[] a) {\n        parar = false;\n        t = new Thread(Laco) { IsBackground = true }; t.Start();\n        tSas = new Thread(LacoSas) { IsBackground = true }; tSas.Start();\n        Comum.Log(\"serviço iniciado (versão \" + Comum.VERSAO + \")\");\n    }\n    // O ajudante não é serviço, então pede o Ctrl+Alt+Del para cá por um evento do sistema.\n    void LacoSas() {\n        try {\n            using (var ev = new EventWaitHandle(false, EventResetMode.AutoReset, Comum.EVENTO_SAS)) {\n                while (!parar) {\n                    if (!ev.WaitOne(1000)) continue;\n                    try { SendSAS(false); Comum.Log(\"Ctrl+Alt+Del enviado pelo serviço\"); } catch (Exception e) { Comum.Log(\"SendSAS: \" + e.Message); }\n                }\n            }\n        } catch (Exception e) { Comum.Log(\"evento SAS: \" + e.Message); }\n    }\n    protected override void OnStop() { parar = true; MatarFilho(); Comum.Log(\"serviço parado\"); }\n    void MatarFilho() { try { if (filho != null && !filho.HasExited) filho.Kill(); } catch { } filho = null; }\n    void Laco() {\n        while (!parar) {\n            try {\n                uint s = WTSGetActiveConsoleSessionId();\n                bool vivo = filho != null && !filho.HasExited;\n                if (s != 0xFFFFFFFF && s != 0 && (!vivo || s != sessaoFilho)) { MatarFilho(); Abrir(s); }\n            } catch (Exception e) { Comum.Log(\"laço: \" + e.Message); }\n            for (int i = 0; i < 30 && !parar; i++) Thread.Sleep(100);\n        }\n    }\n    void Abrir(uint sessao) {\n        IntPtr tok, dup;\n        if (!OpenProcessToken(GetCurrentProcess(), 0x0002 | 0x0008 | 0x0001 | 0x0100 | 0x0080, out tok)) { Comum.Log(\"OpenProcessToken \" + Marshal.GetLastWin32Error()); return; }\n        if (!DuplicateTokenEx(tok, 0x02000000, IntPtr.Zero, 2, 1, out dup)) { CloseHandle(tok); Comum.Log(\"DuplicateTokenEx \" + Marshal.GetLastWin32Error()); return; }\n        CloseHandle(tok);\n        if (!SetTokenInformation(dup, 12 /*TokenSessionId*/, ref sessao, 4)) { CloseHandle(dup); Comum.Log(\"SetTokenInformation \" + Marshal.GetLastWin32Error()); return; }\n        var si = new STARTUPINFO(); si.cb = Marshal.SizeOf(si); si.desk = \"winsta0\\\\winlogon\";\n        PROCESS_INFORMATION pi;\n        string exe = Process.GetCurrentProcess().MainModule.FileName;\n        if (!CreateProcessAsUser(dup, exe, \"\\\"\" + exe + \"\\\" ajudante\", IntPtr.Zero, IntPtr.Zero, false, 0x08000000 /*CREATE_NO_WINDOW*/, IntPtr.Zero, Path.GetDirectoryName(exe), ref si, out pi)) {\n            Comum.Log(\"CreateProcessAsUser \" + Marshal.GetLastWin32Error()); CloseHandle(dup); return;\n        }\n        CloseHandle(pi.ht); CloseHandle(pi.hp); CloseHandle(dup);\n        try { filho = Process.GetProcessById(pi.pid); sessaoFilho = sessao; Comum.Log(\"ajudante aberto na sessão \" + sessao + \" (pid \" + pi.pid + \")\"); } catch { }\n    }\n}\n\n// ============================ AJUDANTE ============================\nstatic class Ajudante {\n    [DllImport(\"user32.dll\", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);\n    [DllImport(\"user32.dll\", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr h);\n    [DllImport(\"user32.dll\")] static extern bool CloseDesktop(IntPtr h);\n    [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h, int idx, StringBuilder buf, int len, out int need);\n    [DllImport(\"user32.dll\")] static extern int GetSystemMetrics(int i);\n    [DllImport(\"user32.dll\")] static extern bool SetProcessDPIAware();\n    [DllImport(\"user32.dll\")] static extern bool SetCursorPos(int x, int y);\n    [DllImport(\"user32.dll\")] static extern bool GetCursorPos(out POINT p);\n    [DllImport(\"user32.dll\", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);\n    [DllImport(\"user32.dll\")] static extern IntPtr GetDC(IntPtr h);\n    [DllImport(\"user32.dll\")] static extern int ReleaseDC(IntPtr h, IntPtr dc);\n    [DllImport(\"gdi32.dll\")] static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, int rop);\n    [DllImport(\"user32.dll\")] static extern short VkKeyScanEx(char ch, IntPtr layout);\n    [DllImport(\"user32.dll\")] static extern uint MapVirtualKey(uint code, uint type);\n    [DllImport(\"user32.dll\")] static extern short GetKeyState(int vk);\n    [DllImport(\"user32.dll\")] static extern IntPtr GetForegroundWindow();\n    [DllImport(\"user32.dll\")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);\n    [DllImport(\"user32.dll\")] static extern IntPtr GetKeyboardLayout(uint thread);\n\n    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }\n    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint data, flags, time; public IntPtr extra; }\n    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }\n    [StructLayout(LayoutKind.Explicit)] struct UNI { [FieldOffset(0)] public MOUSEINPUT m; [FieldOffset(0)] public KEYBDINPUT k; }\n    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNI u; }\n\n    static string TOKEN = \"\";\n    const uint DESK_ALL = 0x01FF;\n\n    // Cada operação roda numa thread nova presa à tela ativa (Default ou a de senha \"Winlogon\").\n    static T NaTelaAtiva<T>(Func<string, T> f) {\n        T r = default(T); Exception erro = null;\n        var th = new Thread(() => {\n            IntPtr d = OpenInputDesktop(0, false, DESK_ALL);\n            string nome = \"?\";\n            try {\n                if (d != IntPtr.Zero) { SetThreadDesktop(d); var sb = new StringBuilder(256); int need; GetUserObjectInformation(d, 2, sb, 512, out need); nome = sb.ToString(); }\n                r = f(nome);\n            } catch (Exception e) { erro = e; } finally { if (d != IntPtr.Zero) CloseDesktop(d); }\n        });\n        th.Start(); th.Join(15000);\n        if (erro != null) throw erro;\n        return r;\n    }\n    static byte[] Tela(int larg, int qual, out string nome, out string cursor) {\n        string n = \"\", c = \"\";\n        var bytes = NaTelaAtiva(desk => {\n            n = desk;\n            int w = GetSystemMetrics(0), h = GetSystemMetrics(1);\n            using (var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {\n                using (var g = Graphics.FromImage(bmp)) { IntPtr dst = g.GetHdc(); IntPtr src = GetDC(IntPtr.Zero); BitBlt(dst, 0, 0, w, h, src, 0, 0, 0x00CC0020 | 0x40000000); ReleaseDC(IntPtr.Zero, src); g.ReleaseHdc(dst); }\n                POINT p; if (GetCursorPos(out p)) c = ((double)p.X / w).ToString(\"0.0000\", System.Globalization.CultureInfo.InvariantCulture) + \",\" + ((double)p.Y / h).ToString(\"0.0000\", System.Globalization.CultureInfo.InvariantCulture);\n                Bitmap final = bmp;\n                if (larg > 0 && w > larg) { final = new Bitmap(bmp, new Size(larg, (int)((long)h * larg / w))); }\n                try {\n                    var enc = ImageCodecInfo.GetImageEncoders().First(e => e.MimeType == \"image/jpeg\");\n                    var ps = new EncoderParameters(1); ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(15, Math.Min(90, qual)));\n                    using (var ms = new MemoryStream()) { final.Save(ms, enc, ps); return ms.ToArray(); }\n                } finally { if (!ReferenceEquals(final, bmp)) final.Dispose(); }\n            }\n        });\n        nome = n; cursor = c; return bytes;\n    }\n    static ushort Vk(string k) {\n        var m = new Dictionary<string, ushort> { { \"enter\", 0x0D }, { \"tab\", 0x09 }, { \"escape\", 0x1B }, { \"space\", 0x20 }, { \"backspace\", 0x08 }, { \"delete\", 0x2E }, { \"insert\", 0x2D }, { \"home\", 0x24 }, { \"end\", 0x23 }, { \"pageup\", 0x21 }, { \"pagedown\", 0x22 }, { \"up\", 0x26 }, { \"down\", 0x28 }, { \"left\", 0x25 }, { \"right\", 0x27 }, { \"capslock\", 0x14 }, { \"numlock\", 0x90 }, { \"ctrl\", 0x11 }, { \"shift\", 0x10 }, { \"alt\", 0x12 }, { \"meta\", 0x5B } };\n        if (m.ContainsKey(k)) return m[k];\n        if (k.Length == 1 && k[0] >= 'a' && k[0] <= 'z') return (ushort)char.ToUpper(k[0]);\n        if (k.Length == 1 && k[0] >= '0' && k[0] <= '9') return (ushort)k[0];\n        if (k.Length >= 2 && k[0] == 'f') { int f; if (int.TryParse(k.Substring(1), out f) && f >= 1 && f <= 12) return (ushort)(0x6F + f); };\n        return 0;\n    }\n    // Tecla \"de verdade\": código virtual + scan code. A caixa de PIN/senha do Windows Hello ignora caracteres Unicode soltos.\n    static INPUT Tecla(ushort vk, bool solta, bool ext = false) { var i = new INPUT { type = 1 }; i.u.k.vk = vk; i.u.k.scan = (ushort)MapVirtualKey(vk, 0); i.u.k.flags = (solta ? 2u : 0u) | (ext ? 1u : 0u); return i; }\n    static INPUT Unicode(char ch, bool solta) { var i = new INPUT { type = 1 }; i.u.k.scan = ch; i.u.k.flags = 4u | (solta ? 2u : 0u); return i; }\n    static INPUT Mouse(uint flags, int dx = 0, int dy = 0, uint data = 0) { var i = new INPUT { type = 0 }; i.u.m.dx = dx; i.u.m.dy = dy; i.u.m.flags = flags; i.u.m.data = data; return i; }\n    static void Enviar(params INPUT[] l) {\n        if (l.Length == 0) return;\n        uint n = SendInput((uint)l.Length, l, Marshal.SizeOf(typeof(INPUT)));\n        if (n != l.Length) Comum.Log(\"SendInput enviou \" + n + \"/\" + l.Length + \" (erro \" + Marshal.GetLastWin32Error() + \")\");\n    }\n    // Digita um caractere como uma pessoa: letras, números e símbolos do teclado viram teclas reais (com Shift se precisar);\n    // só o que não existe no teclado (emoji, acentos compostos com AltGr) vai como Unicode.\n    static void DigitarChar(char ch, IntPtr layout) {\n        if (ch == '\\n' || ch == '\\r') { if (ch == '\\n') Enviar(Tecla(0x0D, false), Tecla(0x0D, true)); return; }\n        if (ch == '\\t') { Enviar(Tecla(0x09, false), Tecla(0x09, true)); return; }\n        ushort vk = 0; bool shift = false;\n        if (ch >= '0' && ch <= '9') vk = (ushort)ch;\n        else if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {\n            vk = (ushort)char.ToUpperInvariant(ch);\n            bool caps = (GetKeyState(0x14) & 1) != 0;\n            shift = char.IsUpper(ch) != caps;\n        } else {\n            short r = VkKeyScanEx(ch, layout);\n            int st = r == -1 ? -1 : (r >> 8) & 0xFF;\n            if (r != -1 && (st & ~1) == 0) { vk = (ushort)(r & 0xFF); shift = (st & 1) != 0; }\n        }\n        if (vk == 0) { Enviar(Unicode(ch, false), Unicode(ch, true)); return; }\n        if (shift) Enviar(Tecla(0x10, false), Tecla(vk, false), Tecla(vk, true), Tecla(0x10, true));\n        else Enviar(Tecla(vk, false), Tecla(vk, true));\n    }\n    static IntPtr LayoutAtivo() { try { return GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero)); } catch { return IntPtr.Zero; } }\n\n    static string DesbloquearTela(bool sas) {\n        string tela = NaTelaAtiva(d => d);\n        bool bloq = !string.Equals(tela, \"Default\", StringComparison.OrdinalIgnoreCase);\n        Comum.Log(\"desbloquear pedido (tela \" + tela + (sas ? \", com Ctrl+Alt+Del\" : \"\") + \")\");\n        if (!bloq && !sas) return tela;                       // já está desbloqueado: não mexe em nada\n        if (sas) { try { using (var ev = EventWaitHandle.OpenExisting(Comum.EVENTO_SAS)) ev.Set(); Thread.Sleep(600); } catch (Exception e) { Comum.Log(\"pedido de Ctrl+Alt+Del falhou: \" + e.Message); } }\n        // Levanta a cortina da tela de bloqueio (foto/relógio) e põe o foco no campo de PIN/senha.\n        try {\n            NaTelaAtiva<int>(desk => {\n                int w = GetSystemMetrics(0), h = GetSystemMetrics(1);\n                SetCursorPos(w / 2, h / 2 + 10); Thread.Sleep(30); SetCursorPos(w / 2, h / 2);\n                Enviar(Tecla(0x20, false), Tecla(0x20, true));   // Espaço\n                return 0;\n            });\n        } catch (Exception e) { Comum.Log(\"acordar tela: \" + e.Message); }\n        return tela;\n    }\n\n    // Mesmo formato que a Central usa: [{t:\"move|click|wheel|key|text\", x, y, b, n, d, key, mods, s}]\n    static void Entrada(string json) {\n        var itens = Json.Lista(json);\n        NaTelaAtiva<int>(desk => {\n            int w = GetSystemMetrics(0), h = GetSystemMetrics(1);\n            foreach (var c in itens.Take(100)) {\n                string t = Json.Txt(c, \"t\");\n                Func<POINT> pt = () => new POINT { X = Math.Max(0, Math.Min(w - 1, (int)Math.Round(Json.Num(c, \"x\") * w))), Y = Math.Max(0, Math.Min(h - 1, (int)Math.Round(Json.Num(c, \"y\") * h))) };\n                if (t == \"move\") { var p = pt(); SetCursorPos(p.X, p.Y); }\n                else if (t == \"click\") {\n                    var p = pt(); SetCursorPos(p.X, p.Y); Thread.Sleep(30);\n                    string b = Json.Txt(c, \"b\"); uint dn = b == \"right\" ? 0x0008u : b == \"middle\" ? 0x0020u : 0x0002u, up = b == \"right\" ? 0x0010u : b == \"middle\" ? 0x0040u : 0x0004u;\n                    int n = Math.Max(1, Math.Min(3, (int)Json.Num(c, \"n\", 1)));\n                    for (int i = 0; i < n; i++) { Enviar(Mouse(dn), Mouse(up)); Thread.Sleep(40); }\n                }\n                else if (t == \"wheel\") { var p = pt(); SetCursorPos(p.X, p.Y); int d = (int)Json.Num(c, \"d\", 120); Enviar(Mouse(0x0800, 0, 0, (uint)(d > 0 ? 120 : -120))); }\n                else if (t == \"key\") {\n                    ushort vk = Vk(Json.Txt(c, \"key\").ToLowerInvariant()); if (vk == 0) continue;\n                    var mods = Json.Lista2(c, \"mods\").Select(x => Vk(x)).Where(x => x != 0).ToList();\n                    var l = new List<INPUT>(); foreach (var m in mods) l.Add(Tecla(m, false));\n                    bool ext = vk >= 0x21 && vk <= 0x2E; l.Add(Tecla(vk, false, ext)); l.Add(Tecla(vk, true, ext));\n                    for (int i = mods.Count - 1; i >= 0; i--) l.Add(Tecla(mods[i], true));\n                    Enviar(l.ToArray());\n                }\n                else if (t == \"text\") {\n                    string s = Json.Txt(c, \"s\"); if (s.Length > 4000) s = s.Substring(0, 4000);\n                    var lay = LayoutAtivo();\n                    foreach (char ch in s) { DigitarChar(ch, lay); Thread.Sleep(12); }\n                }\n            }\n            return 0;\n        });\n    }\n\n    public static void Rodar() {\n        SetProcessDPIAware();\n        try { TOKEN = File.ReadAllText(Path.Combine(Comum.PASTA, \"acesso.token\")).Trim(); } catch (Exception e) { Comum.Log(\"sem token: \" + e.Message); return; }\n        if (TOKEN.Length < 32) { Comum.Log(\"token inválido\"); return; }\n        var l = new TcpListener(IPAddress.Loopback, Comum.PORTA);\n        try { l.Start(); } catch (Exception e) { Comum.Log(\"porta ocupada: \" + e.Message); return; }\n        Comum.Log(\"ajudante escutando em 127.0.0.1:\" + Comum.PORTA + \" (versão \" + Comum.VERSAO + \")\");\n        while (true) { var c = l.AcceptTcpClient(); ThreadPool.QueueUserWorkItem(_ => Atender(c)); }\n    }\n    static void Atender(TcpClient cli) {\n        using (cli) using (var ns = cli.GetStream()) {\n            try {\n                ns.ReadTimeout = 15000;\n                var cab = new StringBuilder(); var buf = new byte[1];\n                while (cab.Length < 16384) { if (ns.Read(buf, 0, 1) <= 0) return; cab.Append((char)buf[0]); if (cab.Length >= 4 && cab.ToString(cab.Length - 4, 4) == \"\\r\\n\\r\\n\") break; }\n                var linhas = cab.ToString().Split(new[] { \"\\r\\n\" }, StringSplitOptions.None);\n                var req = linhas[0].Split(' '); if (req.Length < 2) return;\n                var h = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);\n                foreach (var x in linhas.Skip(1)) { int i = x.IndexOf(':'); if (i > 0) h[x.Substring(0, i).Trim()] = x.Substring(i + 1).Trim(); }\n                string tk; h.TryGetValue(\"x-token\", out tk);\n                if (!Igual(tk ?? \"\", TOKEN)) { Resp(ns, 401, \"application/json\", Encoding.UTF8.GetBytes(\"{\\\"error\\\":\\\"token\\\"}\")); return; }\n                int len = 0; string cl; if (h.TryGetValue(\"content-length\", out cl)) int.TryParse(cl, out len);\n                var corpo = new byte[Math.Min(len, 1 << 20)]; int lido = 0; while (lido < corpo.Length) { int r = ns.Read(corpo, lido, corpo.Length - lido); if (r <= 0) break; lido += r; }\n                string caminho = req[1]; string qs = \"\"; int q = caminho.IndexOf('?'); if (q >= 0) { qs = caminho.Substring(q + 1); caminho = caminho.Substring(0, q); }\n                var p = qs.Split('&').Where(x => x.Contains(\"=\")).ToDictionary(x => x.Split('=')[0], x => Uri.UnescapeDataString(x.Split('=')[1]));\n                if (caminho == \"/estado\") {\n                    string nome = NaTelaAtiva(d => d);\n                    bool bloq = !string.Equals(nome, \"Default\", StringComparison.OrdinalIgnoreCase);\n                    Resp(ns, 200, \"application/json\", Encoding.UTF8.GetBytes(\"{\\\"ok\\\":true,\\\"tela\\\":\\\"\" + nome + \"\\\",\\\"bloqueado\\\":\" + (bloq ? \"true\" : \"false\") + \"}\"));\n                } else if (caminho == \"/tela\") {\n                    int w = 1280, ql = 55; string v; if (p.TryGetValue(\"w\", out v)) int.TryParse(v, out w); if (p.TryGetValue(\"q\", out v)) int.TryParse(v, out ql);\n                    string nome, cur; var img = Tela(Math.Max(320, Math.Min(3840, w)), ql, out nome, out cur);\n                    Resp(ns, 200, \"image/jpeg\", img, \"x-cursor: \" + cur + \"\\r\\nx-tela: \" + nome + \"\\r\\n\");\n                } else if (caminho == \"/entrada\" && req[0] == \"POST\") {\n                    Entrada(Encoding.UTF8.GetString(corpo, 0, lido));\n                    Resp(ns, 200, \"application/json\", Encoding.UTF8.GetBytes(\"{\\\"ok\\\":true}\"));\n                } else if (caminho == \"/desbloquear\" || caminho == \"/sas\") {\n                    string tela = DesbloquearTela(caminho == \"/sas\" || p.ContainsKey(\"sas\"));\n                    Resp(ns, 200, \"application/json\", Encoding.UTF8.GetBytes(\"{\\\"ok\\\":true,\\\"tela\\\":\\\"\" + tela + \"\\\",\\\"versao\\\":\\\"\" + Comum.VERSAO + \"\\\"}\"));\n                } else if (caminho == \"/versao\") {\n                    Resp(ns, 200, \"application/json\", Encoding.UTF8.GetBytes(\"{\\\"ok\\\":true,\\\"versao\\\":\\\"\" + Comum.VERSAO + \"\\\"}\"));\n                } else Resp(ns, 404, \"application/json\", Encoding.UTF8.GetBytes(\"{\\\"error\\\":\\\"?\\\"}\"));\n            } catch (Exception e) { try { Resp(ns, 500, \"application/json\", Encoding.UTF8.GetBytes(\"{\\\"error\\\":\\\"\" + e.Message.Replace(\"\\\"\", \"'\").Replace(\"\\\\\", \"/\") + \"\\\"}\")); } catch { } }\n        }\n    }\n    static bool Igual(string a, string b) { if (a.Length != b.Length) return false; int d = 0; for (int i = 0; i < a.Length; i++) d |= a[i] ^ b[i]; return d == 0; }\n    static void Resp(Stream s, int cod, string tipo, byte[] dados, string extra = \"\") {\n        var c = Encoding.ASCII.GetBytes(\"HTTP/1.1 \" + cod + \" X\\r\\nContent-Type: \" + tipo + \"\\r\\nContent-Length: \" + dados.Length + \"\\r\\nCache-Control: no-store\\r\\nConnection: close\\r\\n\" + extra + \"\\r\\n\");\n        s.Write(c, 0, c.Length); s.Write(dados, 0, dados.Length);\n    }\n}\n\n// JSON mínimo (só o que a Central manda: lista de objetos com números, textos e lista de textos)\nstatic class Json {\n    public static List<Dictionary<string, object>> Lista(string s) {\n        var r = new List<Dictionary<string, object>>(); int i = 0; Pula(s, ref i);\n        if (i < s.Length && s[i] == '{') { r.Add(Obj(s, ref i)); return r; }\n        if (i >= s.Length || s[i] != '[') return r; i++;\n        while (true) { Pula(s, ref i); if (i >= s.Length || s[i] == ']') break; if (s[i] == ',') { i++; continue; } r.Add(Obj(s, ref i)); }\n        return r;\n    }\n    static void Pula(string s, ref int i) { while (i < s.Length && char.IsWhiteSpace(s[i])) i++; }\n    static Dictionary<string, object> Obj(string s, ref int i) {\n        var o = new Dictionary<string, object>(); Pula(s, ref i); if (s[i] != '{') throw new Exception(\"json\"); i++;\n        while (true) {\n            Pula(s, ref i); if (s[i] == '}') { i++; break; } if (s[i] == ',') { i++; continue; }\n            string k = Str(s, ref i); Pula(s, ref i); i++; /* : */ Pula(s, ref i); o[k] = Val(s, ref i);\n        }\n        return o;\n    }\n    static object Val(string s, ref int i) {\n        Pula(s, ref i);\n        if (s[i] == '\"') return Str(s, ref i);\n        if (s[i] == '[') { var l = new List<object>(); i++; while (true) { Pula(s, ref i); if (s[i] == ']') { i++; break; } if (s[i] == ',') { i++; continue; } l.Add(Val(s, ref i)); } return l; }\n        if (s[i] == '{') return Obj(s, ref i);\n        int a = i; while (i < s.Length && \"+-0123456789.eEtruefalsn\".IndexOf(s[i]) >= 0) i++;\n        string t = s.Substring(a, i - a); double d; if (double.TryParse(t, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out d)) return d; return t;\n    }\n    static string Str(string s, ref int i) {\n        var sb = new StringBuilder(); i++;\n        while (s[i] != '\"') {\n            if (s[i] == '\\\\') { i++; char c = s[i]; if (c == 'n') sb.Append('\\n'); else if (c == 't') sb.Append('\\t'); else if (c == 'r') sb.Append('\\r'); else if (c == 'u') { sb.Append((char)Convert.ToInt32(s.Substring(i + 1, 4), 16)); i += 4; } else sb.Append(c); }\n            else sb.Append(s[i]);\n            i++;\n        }\n        i++; return sb.ToString();\n    }\n    public static string Txt(Dictionary<string, object> o, string k) { object v; return o.TryGetValue(k, out v) && v != null ? Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture) : \"\"; }\n    public static double Num(Dictionary<string, object> o, string k, double pad = 0) { object v; if (o.TryGetValue(k, out v) && v is double) return (double)v; double d; return o.TryGetValue(k, out v) && double.TryParse(Convert.ToString(v), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out d) ? d : pad; }\n    public static List<string> Lista2(Dictionary<string, object> o, string k) { object v; return o.TryGetValue(k, out v) && v is List<object> ? ((List<object>)v).Select(x => Convert.ToString(x)).ToList() : new List<string>(); }\n}\n\nstatic class Programa {\n    static void Main(string[] a) {\n        if (a.Length > 0 && a[0] == \"ajudante\") { Ajudante.Rodar(); return; }\n        ServiceBase.Run(new Servico());\n    }\n}\n";
const ACESSO_PS1 = "# Central de Agentes — liga/desliga o \"Acesso com o PC bloqueado\" (versão do site).\n# Uso:  instalar-acesso-bloqueado.ps1 [-Fonte <pasta>] [-Usuario <SID>]\n#       instalar-acesso-bloqueado.ps1 -Remover\nparam(\n  [string]$Fonte = $PSScriptRoot,\n  [string]$Usuario = \"\",\n  [switch]$Remover\n)\n\n# Sanitizar caminho de entrada (remove aspas residuais de chamadas batch/powershell)\nif (-not [string]::IsNullOrWhiteSpace($Fonte)) {\n  $Fonte = $Fonte.Trim('\"', \"'\", ' ').TrimEnd('\\', '/')\n}\nif ([string]::IsNullOrWhiteSpace($Fonte) -or -not (Test-Path $Fonte)) {\n  $Fonte = $PSScriptRoot\n}\nif (-not [string]::IsNullOrWhiteSpace($Fonte)) {\n  $Fonte = $Fonte.Trim('\"', \"'\", ' ').TrimEnd('\\', '/')\n}\n\n$ErrorActionPreference = 'Stop'\n$nome = 'CentralAcesso'\n$destino = Join-Path $env:ProgramFiles 'Central de Agentes Acesso'\n$dados = Join-Path $env:ProgramData 'CentralAgentes'\n$log = Join-Path $dados 'acesso-instalacao.log'\n\ntry { New-Item -ItemType Directory -Force -Path $dados | Out-Null } catch {}\n\nfunction L($t) {\n  Write-Host $t\n  try { Add-Content -Path $log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss ') + $t) -Encoding UTF8 } catch {}\n}\n\n# Verifica privilégios de Administrador\n$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)\nif (-not $isAdmin) {\n  L 'ERRO: Este script precisa de permissão de Administrador. Execute como Administrador.'\n  Write-Host 'Pressione qualquer tecla para sair...'\n  $null = [Console]::ReadKey()\n  exit 1\n}\n\ntry {\n  L '=== Central de Agentes: Configurando Acesso com PC Bloqueado ==='\n\n  # Parar e remover serviço existente\n  $svc = Get-Service -Name $nome -ErrorAction SilentlyContinue\n  if ($svc) {\n    L 'Parando servico anterior...'\n    if ($svc.Status -ne 'Stopped') {\n      Stop-Service $nome -Force -ErrorAction SilentlyContinue\n      Start-Sleep 2\n    }\n    & sc.exe delete $nome | Out-Null\n    Start-Sleep 1\n  }\n  Get-Process CentralAcesso -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue\n\n  if ($Remover) {\n    Remove-Item -Recurse -Force $destino -ErrorAction SilentlyContinue\n    Remove-Item -Force (Join-Path $dados 'acesso.token') -ErrorAction SilentlyContinue\n    L 'Acesso com PC bloqueado DESLIGADO com sucesso.'\n    exit 0\n  }\n\n  # Habilitar SoftwareSASGeneration no Windows para permitir desbloqueio via Ctrl+Alt+Del / SAS\n  try {\n    $polPath = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System'\n    if (Test-Path $polPath) {\n      Set-ItemProperty -Path $polPath -Name 'SoftwareSASGeneration' -Value 3 -Type DWord -Force -ErrorAction SilentlyContinue\n      L 'Politica de desbloqueio SAS habilitada.'\n    }\n  } catch {}\n\n  # Criar pasta de destino\n  New-Item -ItemType Directory -Force -Path $destino | Out-Null\n  $exeDestino = Join-Path $destino 'CentralAcesso.exe'\n\n  # Usa o CentralAcesso.exe pronto (compilado e, se houver certificado, assinado no PC de quem gera a versão)\n  # quando a versão dele (CentralAcesso.versao) é a mesma do codigo-fonte. Só compila neste PC se faltar ou estiver velho.\n  $preCompilado = Join-Path $Fonte 'CentralAcesso.exe'\n  $verArq = Join-Path $Fonte 'CentralAcesso.versao'\n  $src = Join-Path $Fonte 'central-acesso.cs'\n  $verFonte = ''\n  if (Test-Path $src) { $m = [regex]::Match((Get-Content -Raw -Encoding UTF8 $src), 'VERSAO\\s*=\\s*\"([^\"]+)\"'); if ($m.Success) { $verFonte = $m.Groups[1].Value } }\n  $verPronto = if (Test-Path $verArq) { (Get-Content -Raw $verArq).Trim() } else { '' }\n  $pronto = (Test-Path $preCompilado) -and ($verPronto -ne '') -and (($verFonte -eq '') -or ($verPronto -eq $verFonte))\n  $instalou = $false\n  if ($pronto) {\n    L ('Usando o executavel pronto (versao ' + $verPronto + ')...')\n    Copy-Item $preCompilado $exeDestino -Force\n    $instalou = $true\n  } else {\n    $csc = Join-Path $env:WINDIR 'Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'\n    if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\\Framework\\v4.0.30319\\csc.exe' }\n    if ((Test-Path $csc) -and (Test-Path $src)) {\n      L ('Executavel pronto ausente ou desatualizado (' + $verPronto + ' x ' + $verFonte + '): compilando a partir do codigo-fonte...')\n      $tmp = Join-Path $env:TEMP ('cda-acesso-' + [guid]::NewGuid().ToString('N'))\n      New-Item -ItemType Directory -Force -Path $tmp | Out-Null\n      $exeTmp = Join-Path $tmp 'CentralAcesso.exe'\n      $saida = & $csc /nologo /optimize+ /target:exe /platform:anycpu /out:$exeTmp /r:System.ServiceProcess.dll /r:System.Drawing.dll $src 2>&1\n      if (Test-Path $exeTmp) { Copy-Item $exeTmp $exeDestino -Force; $instalou = $true }\n      else { L ('AVISO: falha ao compilar: ' + ($saida -join ' ')) }\n      Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue\n    }\n    if (-not $instalou -and (Test-Path $preCompilado)) {\n      L 'AVISO: usando o executavel pronto mesmo sem conferir a versao.'\n      Copy-Item $preCompilado $exeDestino -Force\n      $instalou = $true\n    }\n  }\n  if (-not $instalou) { throw 'Nao ha CentralAcesso.exe pronto nem compilador do .NET Framework 4 neste Windows.' }\n\n  if (-not (Test-Path $exeDestino)) {\n    throw 'Executavel nao foi criado no destino.'\n  }\n\n  # Gerar token secreto (64 hexadecimais)\n  L 'Gerando token de autenticacao seguro...'\n  $tokFile = Join-Path $dados 'acesso.token'\n  $bytes = New-Object byte[] 32\n  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)\n  $tokHex = ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''\n  [System.IO.File]::WriteAllText($tokFile, $tokHex)\n\n  # Configurar permissoes do token: SYSTEM, Administradores, Usuarios Autenticados\n  $acl = New-Object Security.AccessControl.FileSecurity\n  $acl.SetAccessRuleProtection($true, $false)\n  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier('S-1-5-18')), 'FullControl', 'Allow')))\n  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')), 'FullControl', 'Allow')))\n  $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier('S-1-5-11')), 'Read', 'Allow')))\n  if ($Usuario) {\n    try {\n      $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier($Usuario)), 'Read', 'Allow')))\n    } catch {}\n  }\n  Set-Acl -Path $tokFile -AclObject $acl\n\n  # Criar servico do Windows\n  L 'Registrando servico do sistema CentralAcesso...'\n  $binPathArg = \"`\"$exeDestino`\"\"\n  & sc.exe create $nome binPath= $binPathArg start= auto obj= LocalSystem DisplayName= 'Central de Agentes - Acesso com PC bloqueado' | Out-Null\n  & sc.exe description $nome 'Permite ver a tela e desbloquear este computador pelo suporte remoto da Central de Agentes (so aceita pedidos da propria Central).' | Out-Null\n  & sc.exe failure $nome reset= 86400 actions= restart/5000/restart/5000/restart/30000 | Out-Null\n\n  L 'Iniciando servico...'\n  Start-Service $nome\n  Start-Sleep 3\n\n  # Testar porta do ajudante\n  L 'Verificando ajudante na porta 4190...'\n  $portOk = $false\n  for ($i = 0; $i -lt 10; $i++) {\n    $t = Test-NetConnection -ComputerName 127.0.0.1 -Port 4190 -WarningAction SilentlyContinue\n    if ($t.TcpTestSucceeded) { $portOk = $true; break }\n    Start-Sleep 1\n  }\n\n  if ($portOk) {\n    L 'SUCESSO: Acesso com PC bloqueado instalado e ativo!'\n  } else {\n    L 'AVISO: O servico foi iniciado, mas o ajudante pode levar mais alguns segundos para escutar na porta 4190.'\n  }\n\n  Write-Output 'OK ligado'\n  exit 0\n} catch {\n  L ('ERRO FATAL: ' + $_.Exception.Message)\n  Write-Output ('ERRO ' + $_.Exception.Message)\n  exit 1\n}\n";
const AJ_VERSAO = "2026.11.19"; // tem que ser igual a Comum.VERSAO do central-acesso.cs

export function createSupport({ dir, dataDir, cfg, saveConfig, server, appName, version, remote, agent, overlay, bearer = () => "", log = () => {} }) {
  cfg.support ||= {};
  const C = cfg.support;            // C.machine = { team, key, name, enabled } ; C.team = { id, secret, vinculo, name }
  const LOGF = path.join(dataDir, "suporte-acessos.log");
  const fails = new Map();
  const S = { kickUntil: 0, localKey: null, lastTech: 0, lastIp: "", sentUrl: "", sentAt: 0, agentKey: "", agentStart: 0, beat: null, ovTimer: null };
  const isWin = process.platform === "win32";
  // ---------- PC bloqueado: o ajudante do sistema (se o dono ligou) mostra e usa a tela de senha ----------
  const NA_LOJA = process.env.CDA_MSIX === "1";
  const AJ_TOKEN = path.join(process.env.ProgramData || "C:\\ProgramData", "CentralAgentes", "acesso.token");
  const AJ_EXE = path.join(process.env.ProgramFiles || "C:\\Program Files", "Central de Agentes Acesso", "CentralAcesso.exe");
  const AJ = { bloqueado: false, at: 0, ok: false, okAt: 0, versao: "", versaoAt: 0 };
  const ajToken = () => { try { return fs.readFileSync(AJ_TOKEN, "utf8").trim(); } catch { return ""; } };
  function ajHttp(p, opts = {}) {
    return new Promise((resolve, reject) => {
      const body = opts.body == null ? null : Buffer.from(String(opts.body));
      const req = http.request({ host: "127.0.0.1", port: 4190, path: p, method: opts.method || "GET", timeout: 12000,
        headers: { ...(opts.headers || {}), ...(body ? { "content-length": body.length } : {}) } }, (res) => {
        const parts = []; res.on("data", (c) => parts.push(c)); res.on("error", reject);
        res.on("end", () => {
          const buf = Buffer.concat(parts);
          resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode,
            headers: { get: (k) => { const v = res.headers[String(k).toLowerCase()]; return v == null ? null : String(v); } },
            text: async () => buf.toString("utf8"), json: async () => JSON.parse(buf.toString("utf8")),
            arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) });
        });
      });
      req.on("timeout", () => req.destroy(new Error("ajudante não respondeu em 12s")));
      req.on("error", (e) => reject(new Error(e.code === "ECONNREFUSED" ? "ajudante não está rodando (porta 4190 fechada)" : e.message)));
      if (body) req.write(body);
      req.end();
    });
  }
  async function aj(p, opts = {}) {
    const tk = ajToken(); if (!tk) throw new Error("acesso com PC bloqueado não está ligado");
    // Não usar fetch(): a porta 4190 está na lista de "portas proibidas" do fetch e ele recusa ("bad port").
    const r = await ajHttp(p, { ...opts, headers: { ...(opts.headers || {}), "x-token": tk } });
    if (!r.ok) throw new Error("ajudante respondeu " + r.status);
    AJ.ok = true; AJ.okAt = Date.now(); return r;
  }
  // Confere a versão do ajudante instalado (versões antigas não digitam na caixa de PIN do Windows Hello).
  function conferirVersaoAj() {
    if (!isWin || NA_LOJA || !fs.existsSync(AJ_TOKEN) || Date.now() - AJ.versaoAt < 30000) return;
    AJ.versaoAt = Date.now();
    // Ajudante antigo não conhece /versao: responde erro, outra coisa (ex.: imagem) ou JSON sem versão → "antiga".
    aj("/versao").then(r => r.text()).then(t => { let v = ""; try { v = String(JSON.parse(t).versao || ""); } catch {} AJ.versao = v || "antiga"; })
      .catch(e => { AJ.versao = /ajudante respondeu/.test(e.message) ? "antiga" : ""; });
  }
  async function telaBloqueada() {
    if (!isWin || NA_LOJA || !fs.existsSync(AJ_TOKEN)) return false;
    if (Date.now() - AJ.at < 1500) return AJ.bloqueado;
    AJ.at = Date.now();
    try { AJ.bloqueado = !!(await (await aj("/estado")).json()).bloqueado; AJ.erro = ""; }
    catch (e) { AJ.bloqueado = false; AJ.ok = false; if (AJ.erro !== e.message) { AJ.erro = e.message; audit("local", "ajudante do PC bloqueado não respondeu: " + e.message); } }
    return AJ.bloqueado;
  }
  // ---------- PC acordado enquanto alguém usa o acesso remoto (não dorme nem bloqueia por inatividade) ----------
  let acordado = null;
  function manterAcordado(sim) {
    if (!isWin) return;
    if (sim && !acordado) {
      const ps = "Add-Type -Name P -Namespace W -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);';" +
        "while ($true) { [W.P]::SetThreadExecutionState(0x80000003) | Out-Null; if (-not (Get-Process -Id " + process.pid + " -ErrorAction SilentlyContinue)) { break }; Start-Sleep 20 }";
      try { acordado = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps], { windowsHide: true, stdio: "ignore" }); acordado.on("exit", () => { acordado = null; }); } catch { acordado = null; }
    } else if (!sim && acordado) { try { acordado.kill(); } catch {} acordado = null; }
  }
  const srv = () => String(server() || "").replace(/\/+$/, "");

  // ---------- registro de acessos ----------
  function audit(ip, what) {
    try {
      const line = `${new Date().toISOString()} ${ip} ${what}\n`;
      fs.appendFileSync(LOGF, line);
      const st = fs.statSync(LOGF); if (st.size > 2e6) { const t = fs.readFileSync(LOGF, "utf8"); fs.writeFileSync(LOGF, t.slice(-1e6)); }
    } catch {}
  }
  function recentAccess(n = 30) {
    try { return fs.readFileSync(LOGF, "utf8").trim().split(/\r?\n/).slice(-n).reverse(); } catch { return []; }
  }

  // ---------- tela e entrada: componente nativo de controle do computador que já vem no motor ----------
  // (o mesmo que o agente usa para ver a tela e clicar; é assinado e aceito pelo antivírus do Windows)
  const D = { sdk: null, rt: null, sess: null, name: "", target: null, started: null, img: null, size: null, sizeAt: 0, idle: null, loading: null };
  // Componentes próprios da Central primeiro; instalações antigas ainda têm na pasta do agente anterior.
  const MOTOR_NM = fs.existsSync(path.join(dataDir, "componentes", "node_modules", "@trycua", "cua-driver")) ? path.join(dataDir, "componentes", "node_modules") : path.join(dataDir, "motor", "node_modules");
  async function driver() {
    if (D.sess) { clearTimeout(D.idle); D.idle = setTimeout(closeDriver, 5 * 60000); return D; }
    if (D.loading) return D.loading;
    D.loading = (async () => {
      const { pathToFileURL } = await import("node:url");
      const sdk = await import(pathToFileURL(path.join(MOTOR_NM, "@trycua", "cua-driver", "dist", "index.js")).href);
      const un = sdk.SessionPermissionMode.Unrestricted;
      const authorization = { allowedModes: [un], compatibilityMode: un, unrestrictedAcknowledged: true, maxSessionTtlSeconds: 3600n, maxIdleTtlSeconds: 600n };
      const rt = sdk.CuaDriver.createConfigured({ claudeCodeCompatibility: false, authorization });
      const name = "suporte-" + crypto.randomUUID();
      const sess = sdk.createTrustedSession(rt, { mode: un, ttlSeconds: 3600n, idleTtlSeconds: 600n, publicSession: name });
      await sess.startSession({ session: name });
      Object.assign(D, { sdk, rt, sess, name, target: sdk.ActionTarget.Desktop.new({ displayId: "primary" }), started: Date.now() });
      try {
        const { createRastermill } = await import(pathToFileURL(path.join(MOTOR_NM, "rastermill", "dist", "index.js")).href).catch(async () => await import(pathToFileURL(path.join(MOTOR_NM, "rastermill", "index.js")).href));
        D.img = createRastermill({ execution: "auto", limits: { inputPixels: 40e6, outputPixels: 40e6 }, temp: { rootDir: os.tmpdir(), prefix: "central-suporte-" } });
      } catch (e) { D.img = null; log("Suporte: sem compressor de imagem (" + e.message + "); usando PNG."); }
      clearTimeout(D.idle); D.idle = setTimeout(closeDriver, 5 * 60000);
      return D;
    })();
    try { return await D.loading; } catch (e) { closeDriver(); throw new Error("Controle da tela indisponível: " + e.message); } finally { D.loading = null; }
  }
  async function closeDriver() {
    const { sess, rt, name } = D; Object.assign(D, { sess: null, rt: null, size: null });
    try { await sess?.endSession({ session: name }); } catch {}
    try { sess?.close?.(); } catch {}
    try { await rt?.shutdown(); } catch {}
    try { rt?.uniffiDestroy?.(); } catch {}
  }
  const okRes = (r, tool) => { if (r?.isError) throw new Error((r.text || tool + " falhou").slice(0, 300)); return r; };
  async function screen() {
    const d = await driver();
    if (D.size && Date.now() - D.sizeAt < 5000) return D.size;
    const r = okRes(await d.sess.getScreenSize({}), "tamanho da tela");
    const j = JSON.parse(r.structuredJson || "{}");
    D.size = { w: Number(j.width) || 1920, h: Number(j.height) || 1080 }; D.sizeAt = Date.now();
    return D.size;
  }
  async function frame(w, q) {
    w = Math.max(320, Math.min(3840, Number(w) || 1280)); q = Math.max(15, Math.min(90, Number(q) || 55));
    if (await telaBloqueada()) {
      const r = await aj(`/tela?w=${w}&q=${q}`);
      const data = Buffer.from(await r.arrayBuffer());
      return { type: "image/jpeg", data, cur: r.headers.get("x-cursor") || "", hash: crypto.createHash("md5").update(data).digest("hex").slice(0, 16) + "-b" };
    }
    const d = await driver();
    const r = okRes(await d.sess.getDesktopState({}), "captura");
    const im = (r.images || []).find(x => x.mimeType === "image/png") || (r.images || [])[0];
    if (!im) throw new Error("A captura não trouxe imagem.");
    const png = Buffer.from(String(im.dataBase64 || "").replace(/\s+/g, ""), "base64");
    try { const j = JSON.parse(r.structuredJson || "{}"); if (j.screen_width) { D.size = { w: j.screen_width, h: j.screen_height }; D.sizeAt = Date.now(); } } catch {}
    let cur = "";
    try {
      const cp = JSON.parse((await d.sess.getCursorPosition({ session: D.name })).structuredJson || "{}"); const sz = D.size || await screen();
      if (cp.x != null && sz.w) cur = (Number(cp.x) / sz.w).toFixed(4) + "," + (Number(cp.y) / sz.h).toFixed(4);
    } catch {}
    const hash = crypto.createHash("md5").update(png).digest("hex").slice(0, 16) + "-" + w + "-" + q;
    if (D.img) {
      try { const out = await D.img.encode(png, { format: "jpeg", quality: q, resize: { maxSide: w, enlarge: false } }); return { type: "image/jpeg", data: Buffer.from(out.data), cur, hash }; } catch (e) { log("Suporte: compressão: " + e.message); }
    }
    return { type: "image/png", data: png, cur, hash };
  }
  const MODS = new Set(["ctrl", "shift", "alt", "meta"]);
  async function input(list) {
    if (await telaBloqueada()) { await aj("/entrada", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Array.isArray(list) ? list.slice(0, 100) : [list]) }); return; }
    const d = await driver(); const sdk = d.sdk;
    for (const c of (Array.isArray(list) ? list : [list]).slice(0, 100)) {
      const t = String(c?.t || "");
      const pt = async () => { const S2 = await screen(); return { x: Math.min(S2.w - 1, Math.max(0, Math.round((Number(c.x) || 0) * S2.w))), y: Math.min(S2.h - 1, Math.max(0, Math.round((Number(c.y) || 0) * S2.h))) }; };
      if (t === "move") { const p = await pt(); okRes(await d.sess.moveCursor({ ...p, target: d.target }), "mover"); }
      else if (t === "click") {
        const p = await pt(); const btn = { left: sdk.ClickButton.Left, right: sdk.ClickButton.Right, middle: sdk.ClickButton.Middle }[c.b] ?? sdk.ClickButton.Left;
        await d.sess.click({ position: sdk.ClickPosition.Coordinates.new(p), deliveryMode: sdk.InputDeliveryMode.Foreground, button: btn, count: Math.min(3, Math.max(1, Number(c.n) || 1)), target: d.target });
      }
      else if (t === "drag") {
        const S2 = await screen(); const P = (x, y) => [Math.round(Math.max(0, Math.min(1, x)) * (S2.w - 1)), Math.round(Math.max(0, Math.min(1, y)) * (S2.h - 1))];
        const [fx, fy] = P(+c.x, +c.y), [tx, ty] = P(+c.x2, +c.y2);
        okRes(await d.sess.drag({ fromX: fx, fromY: fy, toX: tx, toY: ty, target: d.target }), "arrastar");
      }
      else if (t === "wheel") {
        const p = await pt(); const dir = Number(c.d) > 0 ? sdk.ScrollDirection.Up : sdk.ScrollDirection.Down;
        okRes(await d.sess.scroll({ ...p, direction: dir, by: sdk.ScrollBy.Line, amount: BigInt(Math.min(15, Math.max(1, Math.round(Math.abs(Number(c.d) || 120) / 40)))), target: d.target }), "rolar");
      }
      else if (t === "key") {
        const key = String(c.key || "").toLowerCase();
        const mods = (Array.isArray(c.mods) ? c.mods : []).map(String).filter(m => MODS.has(m));
        if (!/^([a-z]|f([1-9]|1[0-2])|enter|tab|escape|space|backspace|delete|insert|home|end|pageup|pagedown|up|down|left|right|capslock|numlock|ctrl|shift|alt|meta)$/.test(key)) continue;
        okRes(await d.sess.pressKey({ key, modifiers: mods, target: d.target }), "tecla");
      }
      else if (t === "text") { const s2 = String(c.s || "").slice(0, 4000); if (s2) okRes(await d.sess.typeText({ text: s2, target: d.target }), "digitar"); }
    }
  }
  function psRun(script, ms = 60000) {
    return new Promise((res) => {
      if (!isWin) return res({ code: -1, out: "Disponível só no Windows." });
      const enc = Buffer.from("$ProgressPreference='SilentlyContinue'\n" + script, "utf16le").toString("base64");
      exec(`powershell.exe -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${enc}`, { windowsHide: true, timeout: ms, maxBuffer: 8 * 1048576 }, (err, out, er) => {
        const errTxt = String(er || "").replace(/#< CLIXML[\s\S]*$/, "").trim();
        let t = String(out || "") + (errTxt ? "\n" + errTxt : "");
        if (err && err.killed) t += "\n[tempo esgotado]";
        res({ code: err ? (err.code ?? 1) : 0, out: t.length > 200000 ? t.slice(0, 200000) + "\n[saída cortada]" : t });
      });
    });
  }
  async function sysInfo() {
    const r = await psRun(`$ErrorActionPreference='SilentlyContinue'
$cs=Get-CimInstance Win32_ComputerSystem; $os=Get-CimInstance Win32_OperatingSystem; $cpu=(Get-CimInstance Win32_Processor | Select-Object -First 1)
$disks=@(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { [ordered]@{ unidade=$_.DeviceID; totalGB=[math]::Round($_.Size/1GB,1); livreGB=[math]::Round($_.FreeSpace/1GB,1) } })
$ips=@(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254*' } | ForEach-Object { $_.InterfaceAlias + ': ' + $_.IPAddress })
$up=(Get-Date) - $os.LastBootUpTime
[ordered]@{ computador=$env:COMPUTERNAME; usuario=$env:USERNAME; dominio=$cs.Domain; fabricante=$cs.Manufacturer; modelo=$cs.Model; sistema=$os.Caption + ' ' + $os.Version; ligadoHa=('{0}d {1}h {2}min' -f $up.Days,$up.Hours,$up.Minutes); processador=$cpu.Name; memoriaGB=[math]::Round($cs.TotalPhysicalMemory/1GB,1); memoriaLivreGB=[math]::Round($os.FreePhysicalMemory/1MB,1); discos=$disks; ips=$ips } | ConvertTo-Json -Depth 4 -Compress`, 40000);
    try { return JSON.parse(r.out.trim().split(/\r?\n/).filter(Boolean).pop()); } catch { return { erro: r.out.slice(0, 500) || "não consegui ler" }; }
  }

  // ---------- aviso na tela enquanto há técnico conectado ----------
  function touchTech(ip) {
    const first = Date.now() - S.lastTech > 60000;
    S.lastTech = Date.now(); S.lastIp = ip;
    if (first) audit(ip, "conectou");
    overlay(true); manterAcordado(true);
    clearTimeout(S.ovTimer);
    S.ovTimer = setTimeout(() => { overlay(false); manterAcordado(false); audit(ip, "desconectou"); }, 20000);
  }

  // ---------- servidor de vínculo (equipe ↔ computadores) ----------
  async function call(p, body) {
    if (!srv()) throw new Error("Servidor da Central não configurado.");
    const headers = { "content-type": "application/json" }; const bt = bearer(); if (bt) headers.authorization = "Bearer " + bt;
    const r = await fetch(srv() + p, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(j.error || ("Servidor respondeu " + r.status));
    return j;
  }
  async function ensureTunnel() {
    let st = remote.status();
    if (st.state === "on" && st.url) return st.url;
    if (!st.hasPassword) remote.setPassword(crypto.randomBytes(24).toString("base64url")); // senha forte só para o túnel (o suporte usa a chave)
    try { st = await remote.start(); } catch (e) { log("Suporte: túnel: " + e.message); }
    return remote.status().url || "";
  }
  // ---------- Acordar computadores (Wake-on-LAN) ----------
  // Cada PC informa as placas de rede (MAC) e o endereço de "todos" da rede local; quando o técnico pede para acordar
  // um PC desligado, os outros PCs ligados da MESMA rede mandam o "pacote mágico" para ele.
  function rede() {
    const macs = new Set(), bc = new Set();
    for (const [nome, lista] of Object.entries(os.networkInterfaces())) {
      if (/loopback|vethernet|virtualbox|vmware|hyper-v|wsl|bluetooth|tailscale|zerotier|vpn/i.test(nome)) continue;
      for (const a of lista || []) {
        if (a.internal || a.family !== "IPv4" || !a.mac || /^(00:){5}00$/.test(a.mac) || a.address.startsWith("169.254.")) continue;
        macs.add(a.mac.toUpperCase());
        const ip = a.address.split(".").map(Number), m = (a.netmask || "255.255.255.0").split(".").map(Number);
        if (ip.length === 4 && m.length === 4) bc.add(ip.map((x, i) => (x | (~m[i] & 255)) & 255).join("."));
      }
    }
    return { macs: [...macs].slice(0, 6), bc: [...bc].slice(0, 6) };
  }
  function pacoteMagico(mac) {
    const hex = String(mac).replace(/[^0-9a-f]/gi, "");
    if (hex.length !== 12) return null;
    const m = Buffer.from(hex, "hex"); const b = Buffer.alloc(102, 0xff);
    for (let i = 0; i < 16; i++) m.copy(b, 6 + i * 6);
    return b;
  }
  function enviarAcordar(macs, bcs) {
    return new Promise((resolve) => {
      const sock = dgram.createSocket("udp4"); let n = 0;
      sock.on("error", () => { try { sock.close(); } catch {} resolve(n); });
      sock.bind(() => {
        try { sock.setBroadcast(true); } catch {}
        const alvos = [...new Set([...(bcs || []), ...rede().bc, "255.255.255.255"])];
        const envios = [];
        for (let r = 0; r < 3; r++) for (const mac of macs || []) { const pk = pacoteMagico(mac); if (!pk) continue; for (const ip of alvos) for (const porta of [9, 7]) envios.push([pk, porta, ip]); }
        let falta = envios.length; if (!falta) { sock.close(); return resolve(0); }
        for (const [pk, porta, ip] of envios) sock.send(pk, porta, ip, (e) => { if (!e) n++; if (--falta === 0) { try { sock.close(); } catch {} resolve(n); } });
      });
    });
  }
  async function verAcordar() {
    const M = C.machine; if (!M?.enabled || S.acordando) return;
    S.acordando = true;
    try {
      const j = await call("/suporte/acordar/pendentes", { team: M.team, machine: cfg.machineId, chave: M.key });
      for (const o of j.ordens || []) {
        const n = await enviarAcordar(o.macs, o.bc);
        audit("local", `sinal para ACORDAR enviado ao computador ${o.nome || ""} (${n} pacotes)`);
      }
    } catch {} finally { S.acordando = false; }
  }
  async function heartbeat(force = false) {
    const M = C.machine; if (!M?.enabled) return;
    try {
      const url = await ensureTunnel();
      if (!url) return;
      const rd = rede(), sigRede = JSON.stringify(rd);
      if (!force && url === S.sentUrl && sigRede === S.sentRede && Date.now() - S.sentAt < 3 * 3600e3) return;
      await call("/suporte/ping", { team: M.team, machine: cfg.machineId, chave: M.key, url, nome: M.name, so: `${os.type()} ${os.release()}`, versao: version, rede: rd });
      S.sentUrl = url; S.sentAt = Date.now(); S.sentRede = sigRede;
    } catch (e) { log("Suporte: aviso ao servidor: " + e.message); }
  }
  function boot() {
    clearInterval(S.beat);
    S.beat = setInterval(() => heartbeat(false), 5 * 60000);
    clearInterval(S.wake); S.wake = setInterval(verAcordar, 90000); S.wake.unref?.();
    if (C.machine?.enabled) setTimeout(() => heartbeat(true), 15000);
  }

  // ---------- ações do painel local ----------
  async function action(b) {
    switch (b.acao) {
      case "ativar": {
        const vinculo = String(b.vinculo || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (vinculo.length < 10) throw new Error("Digite o código de vínculo que o técnico passou.");
        const name = String(b.nome || os.hostname()).slice(0, 60);
        if (!cfg.machineId) { cfg.machineId = crypto.randomBytes(12).toString("hex"); saveConfig(); }
        const url = await ensureTunnel();
        const j = await call("/suporte/registrar", { vinculo, machine: cfg.machineId, nome: name, url, so: `${os.type()} ${os.release()}`, versao: version, rede: rede() });
        C.machine = { team: j.team, teamName: j.teamName || "", key: j.chave, name, enabled: true, since: Date.now() }; saveConfig();
        S.sentUrl = url; S.sentAt = Date.now();
        fails.clear(); audit("local", "acesso autônomo ATIVADO para a equipe " + (j.teamName || j.team));
        return status();
      }
      case "desativar": {
        const M = C.machine;
        if (M) { try { await call("/suporte/sair", { team: M.team, machine: cfg.machineId, chave: M.key }); } catch {} }
        C.machine = null; saveConfig(); fails.clear(); audit("local", "acesso autônomo DESATIVADO");
        return status();
      }
      case "criar-equipe": {
        const j = await call("/suporte/equipe/nova", { nome: String(b.nome || "Suporte").slice(0, 60) });
        C.team = { id: j.team, secret: j.secret, vinculo: j.vinculo, name: j.nome }; saveConfig();
        return status();
      }
      case "novo-vinculo": {
        const T = C.team; if (!T) throw new Error("Crie a equipe primeiro.");
        const j = await call("/suporte/equipe/vinculo", { team: T.id, secret: T.secret });
        T.vinculo = j.vinculo; saveConfig(); return status();
      }
      case "maquinas": {
        const T = C.team; if (!T) return { maquinas: [] };
        const j = await call("/suporte/maquinas", { team: T.id, secret: T.secret });
        const list = await Promise.all((j.maquinas || []).map(async (m) => {
          let online = false;
          if (m.url) { try { const r = await fetch(m.url + "/suporte-remoto/api/ping", { headers: { "x-suporte-chave": m.chave }, signal: AbortSignal.timeout(6000) }); online = r.ok; } catch {} }
          return { ...m, online };
        }));
        return { maquinas: list, plano: j.plano, limite: j.limite, usados: j.usados };
      }
      case "remover": {
        const T = C.team; if (!T) throw new Error("Sem equipe.");
        await call("/suporte/remover", { team: T.id, secret: T.secret, machine: String(b.machine || "") });
        return { ok: true };
      }
      case "sair-equipe": { C.team = null; saveConfig(); return status(); }
      case "senha-portal": {
        const T = C.team; if (!T) throw new Error("Crie a equipe primeiro.");
        const senha = String(b.senha || "");
        if (senha.length < 8) throw new Error("A senha precisa de pelo menos 8 caracteres.");
        await call("/suporte/equipe/senha", { team: T.id, secret: T.secret, senha });
        T.portal = Date.now(); saveConfig(); return status();
      }
      case "encerrar": {
        // Quem usa o PC encerra o atendimento na hora: derruba o técnico (2 min), para o agente e tira o aviso verde.
        S.kickUntil = Date.now() + 2 * 60000; S.localKey = null; S.lastTech = 0;
        if (S.agentKey) { try { await agent.abort(S.agentKey); } catch {} }
        clearTimeout(S.ovTimer); overlay(false); audit("local", "atendimento ENCERRADO pelo usuário do computador");
        return status();
      }
      case "teste-local": {
        // Chave temporária (10 min) para abrir o console neste próprio computador e conferir o que o técnico vê.
        S.localKey = { k: crypto.randomBytes(24).toString("base64url"), exp: Date.now() + 60 * 60000 };
        return { url: "/suporte-remoto/console#k=" + encodeURIComponent(S.localKey.k) + "&n=" + encodeURIComponent("Teste neste computador") };
      }
      case "bloqueio-ligar":
      case "bloqueio-desligar": {
        if (!isWin) throw new Error("Disponível só no Windows.");
        if (NA_LOJA) throw new Error("Na versão da Microsoft Store isto não está disponível. Instale a Central pelo site para ter o acesso com o PC bloqueado.");
        const pasta = path.join(os.tmpdir(), "cda-acesso-src"); fs.mkdirSync(pasta, { recursive: true });
        fs.writeFileSync(path.join(pasta, "central-acesso.cs"), ACESSO_CS, "utf8");
        fs.writeFileSync(path.join(pasta, "instalar-acesso-bloqueado.ps1"), "\ufeff" + ACESSO_PS1, "utf8");
        const exeFonte = path.join(dir, "CentralAcesso.exe");
        for (const f of ["CentralAcesso.exe", "CentralAcesso.versao"]) { try { fs.rmSync(path.join(pasta, f), { force: true }); } catch {} }
        if (fs.existsSync(exeFonte)) {
          try { fs.copyFileSync(exeFonte, path.join(pasta, "CentralAcesso.exe")); } catch {}
          try { fs.copyFileSync(path.join(dir, "CentralAcesso.versao"), path.join(pasta, "CentralAcesso.versao")); } catch {}
        }
        const liga = b.acao === "bloqueio-ligar";
        const script = path.join(pasta, "instalar-acesso-bloqueado.ps1");

        // Grava também na pasta do programa para permitir que o usuário execute diretamente se precisar
        try {
          fs.writeFileSync(path.join(dir, "central-acesso.cs"), ACESSO_CS, "utf8");
          fs.writeFileSync(path.join(dir, "instalar-acesso-bloqueado.ps1"), "\ufeff" + ACESSO_PS1, "utf8");
          const cmdBatch = `@echo off\r\nsetlocal\r\ncd /d "%~dp0"\r\nset "RAIZ=%~dp0"\r\nif "%RAIZ:~-1%"=="\\" set "RAIZ=%RAIZ:~0,-1%"\r\nnet session >nul 2>&1\r\nif %errorlevel% neq 0 (\r\n  powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process cmd.exe -ArgumentList '/c \\"\\"%RAIZ%\\instalar-acesso-bloqueado.cmd\\"\\"' -Verb RunAs"\r\n  exit /b\r\n)\r\npowershell -NoProfile -ExecutionPolicy Bypass -File "%RAIZ%\\instalar-acesso-bloqueado.ps1" -Fonte "%RAIZ%"\r\npause\r\n`;
          fs.writeFileSync(path.join(dir, "instalar-acesso-bloqueado.cmd"), cmdBatch, "utf8");
        } catch {}

        const cmd = "$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;" +
          "$sc = '" + script.replace(/'/g, "''") + "';" +
          "$fo = '" + pasta.replace(/'/g, "''") + "';" +
          "$arg = if ('" + (liga ? "1" : "0") + "' -eq '1') { '-NoProfile -ExecutionPolicy Bypass -File \"' + $sc + '\" -Fonte \"' + $fo + '\" -Usuario ' + $sid } else { '-NoProfile -ExecutionPolicy Bypass -File \"' + $sc + '\" -Remover' };" +
          "Start-Process powershell.exe -Verb RunAs -ArgumentList $arg";
        const r = await psRun(cmd, 30000);
        if (/cancel|operação foi cancelada|was canceled/i.test(r.out)) throw new Error("A permissão de administrador foi recusada no Windows.");
        if (r.code !== 0 && /não há suporte|not supported/i.test(r.out)) {
          const cmd2 = `cmd.exe /c start "" "${path.join(dir, "instalar-acesso-bloqueado.cmd")}"`;
          try { exec(cmd2, { windowsHide: false }); } catch {}
        }
        audit("local", liga ? "pediu para LIGAR o acesso com PC bloqueado" : "pediu para DESLIGAR o acesso com PC bloqueado");
        return {
          ...status(),
          aviso: liga
            ? "Confirme a permissão na janela do Windows. Em alguns segundos o acesso com PC bloqueado fica ligado. Se a janela não aparecer, execute 'instalar-acesso-bloqueado.cmd' como Administrador."
            : "Confirme a permissão na janela do Windows. O acesso com PC bloqueado será desligado."
        };
      }
      default: throw new Error("ação desconhecida");
    }
  }
  function status() {
    const M = C.machine, T = C.team, st = remote.status();
    return {
      maquina: M ? { ativo: !!M.enabled, equipe: M.teamName || M.team, nome: M.name, desde: M.since, endereco: st.url || "", tunel: st.state, conectadoAgora: Date.now() - S.lastTech < 20000 } : null,
      equipe: T ? { id: T.id, nome: T.name, vinculo: T.vinculo, portal: !!T.portal, site: srv() ? srv() + "/suporte" : "" } : null,
      acessos: recentAccess(20),
      conectadoAgora: Date.now() - S.lastTech < 20000,
      windows: isWin,
      bloqueio: (conferirVersaoAj(), { disponivel: isWin && !NA_LOJA, instalado: isWin && fs.existsSync(AJ_EXE) && fs.existsSync(AJ_TOKEN), ativo: AJ.ok && Date.now() - AJ.okAt < 60000, versao: AJ.versao, desatualizado: !!AJ.versao && AJ.versao !== AJ_VERSAO }),
    };
  }

  // ---------- rotas do técnico (pelo endereço do túnel, protegidas pela chave) ----------
  const ip = (req) => String(req.headers["cf-connecting-ip"] || req.socket.remoteAddress || "?");
  function authed(req, res) {
    const who = ip(req); const f = fails.get(who);
    if (f && f.until > Date.now()) { res.writeHead(429, { "content-type": "application/json" }); res.end('{"error":"Muitas tentativas. Aguarde."}'); return false; }
    const M = C.machine; const got = String(req.headers["x-suporte-chave"] || "");
    const local = !!(S.localKey && S.localKey.exp > Date.now() && got && got === S.localKey.k && !req.headers["cf-connecting-ip"]);
    const ok = local || !!(M?.enabled && M.key && got && crypto.timingSafeEqual(crypto.createHash("sha256").update(got).digest(), crypto.createHash("sha256").update(M.key).digest()));
    if (!ok) {
      // Só conta como tentativa errada uma chave DIFERENTE vinda de fora com o suporte ligado.
      // Uma aba antiga repetindo a mesma chave velha (a tela pede imagem toda hora) não é alguém adivinhando senha.
      const remoteReq = !!req.headers["cf-connecting-ip"];
      const hk = crypto.createHash("sha256").update(got).digest("hex").slice(0, 16);
      const vistas = f?.vistas || new Set();
      const nova = remoteReq && M?.enabled && got && !vistas.has(hk);
      if (nova) vistas.add(hk);
      const n = (f?.n || 0) + (nova ? 1 : 0);
      if (remoteReq) fails.set(who, { n, vistas, until: n >= 8 ? Date.now() + 15 * 60000 : 0 });
      if (nova && n >= 8) audit(who, "bloqueado por tentativas erradas");
      res.writeHead(M?.enabled ? 401 : 403, { "content-type": "application/json" }); res.end(JSON.stringify({ error: M?.enabled ? "Chave inválida." : "O suporte remoto está desligado neste computador." }));
      return false;
    }
    fails.delete(who);
    return true;
  }
  const jsonOut = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
  async function body(req, max = 1048576) {
    let n = 0; const chunks = [];
    for await (const c of req) { n += c.length; if (n > max) throw new Error("grande demais"); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { return {}; }
  }
  function mapSteps(msgs) {
    const out = []; let final = "";
    for (const m of msgs) {
      const parts = Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content || "") }];
      if (m.role === "user") continue;
      for (const x of parts) {
        if (m.role === "assistant" && x.type === "text" && x.text?.trim()) { final = x.text.trim(); out.push({ k: "fala", t: x.text.trim().slice(0, 1500) }); }
        if (x.type === "toolCall") {
          const a = x.arguments || x.input || {};
          let t = x.name;
          if (x.name === "computer") t = { screenshot: "📸 Olhou a tela", left_click: `🖱 Clicou (${a.coordinate || ""})`, double_click: `🖱 Clique duplo (${a.coordinate || ""})`, right_click: `🖱 Botão direito (${a.coordinate || ""})`, type: `⌨ Digitou: ${String(a.text || "").slice(0, 80)}`, key: `⌨ Tecla ${a.text || ""}`, scroll: "🖱 Rolou a tela", mouse_move: "🖱 Moveu o mouse" }[a.action] || "🖥 " + (a.action || "tela");
          else if (x.name === "exec") t = "▶ Comando: " + String(a.command || "").slice(0, 160);
          else if (x.name === "write") t = "📝 Escreveu arquivo " + String(a.path || "").slice(-80);
          else if (x.name === "read") t = "📄 Leu arquivo " + String(a.path || "").slice(-80);
          else if (/browser/.test(x.name)) t = "🌐 Navegador: " + (a.action || a.url || "");
          out.push({ k: "acao", t });
        }
        if (m.role === "toolResult" && x.type === "text" && /error|erro/i.test(x.text || "")) out.push({ k: "erro", t: String(x.text).slice(0, 300) });
      }
    }
    return { passos: out.slice(-80), resposta: final };
  }

  async function handle(req, res, u) {
    if (!u.pathname.startsWith("/suporte-remoto/")) return false;
    const p = u.pathname.slice("/suporte-remoto".length);
    if (req.method === "GET" && (p === "/" || p === "/console")) { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY" }); res.end(consoleHtml(appName())); return true; }
    if (S.kickUntil > Date.now()) { res.writeHead(403, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "O usuário deste computador encerrou o atendimento." })); return true; }
    if (!authed(req, res)) return true;
    const who = ip(req);
    try {
      if (p === "/api/ping") { return jsonOut(res, 200, { ok: true, nome: C.machine?.name || os.hostname(), versao: version, windows: isWin }), true; }
      touchTech(who);
      if (p === "/api/tela") {
        const img = await frame(u.searchParams.get("w"), u.searchParams.get("q"));
        const hdr = { "cache-control": "no-store", "x-cursor": img.cur || "", "x-quadro": img.hash, "access-control-expose-headers": "x-cursor, x-quadro" };
        if (u.searchParams.get("h") === img.hash) { res.writeHead(204, hdr); res.end(); return true; }   // tela igual: não reenvia (economiza internet)
        res.writeHead(200, { ...hdr, "content-type": img.type, "content-length": img.data.length }); res.end(img.data); return true;
      }
      if (p === "/api/entrada" && req.method === "POST") {
        try { await input(await body(req)); } catch (e) { audit(who, "digitação FALHOU: " + e.message); return jsonOut(res, 500, { error: e.message }), true; }
        return jsonOut(res, 200, { ok: true }), true;
      }
      if (p === "/api/desbloquear" && req.method === "POST") {
        audit(who, "pediu para DESBLOQUEAR a tela do computador");
        const b = await body(req).catch(() => ({}));
        const comSas = !!b.sas;
        let ajOk = false, tela = "", erro = "";
        if (isWin && !NA_LOJA && fs.existsSync(AJ_TOKEN)) {
          try { const j = await (await aj(comSas ? "/sas" : "/desbloquear", { method: "POST" })).json(); ajOk = true; tela = j.tela || ""; if (j.versao) AJ.versao = j.versao; }
          catch (e) { erro = e.message; }
          AJ.at = 0; // força reler se a tela está bloqueada
        } else {
          erro = "O acesso com o PC bloqueado não está ligado neste computador (Suporte remoto → Este computador → Ligar).";
          // Sem o ajudante só dá para acordar o protetor de tela comum. Nunca aperta Enter: com o PIN vazio isso conta como tentativa.
          try { await input([{ t: "key", key: "space" }]); } catch {}
        }
        audit(who, ajOk ? `desbloqueio enviado ao ajudante (tela ${tela || "?"}, versão ${AJ.versao || "?"})` : "desbloqueio FALHOU: " + erro);
        return jsonOut(res, 200, { ok: ajOk, ajudante: ajOk, tela, versao: AJ.versao, erro }), true;
      }
      if (p === "/api/info") return jsonOut(res, 200, await sysInfo()), true;
      if (p === "/api/terminal" && req.method === "POST") {
        const b = await body(req); const cmd = String(b.cmd || "").slice(0, 20000);
        if (!cmd.trim()) return jsonOut(res, 400, { error: "comando vazio" }), true;
        audit(who, "terminal: " + cmd.replace(/\s+/g, " ").slice(0, 300));
        return jsonOut(res, 200, await psRun(cmd, Math.min(300000, Number(b.timeout) || 60000))), true;
      }
      if (p === "/api/agente" && req.method === "GET") {
        if (!S.agentKey) return jsonOut(res, 200, { sessao: "", rodando: false, passos: [], resposta: "" }), true;
        const [msgs, rodando] = await Promise.all([agent.history(S.agentKey).catch(() => []), agent.running(S.agentKey).catch(() => false)]);
        return jsonOut(res, 200, { sessao: S.agentKey, desde: S.agentStart, rodando, ...mapSteps(msgs) }), true;
      }
      if (p === "/api/agente" && req.method === "POST") {
        const b = await body(req);
        if (b.acao === "parar") { if (S.agentKey) await agent.abort(S.agentKey).catch(() => {}); audit(who, "pausou o agente"); return jsonOut(res, 200, { ok: true }), true; }
        if (b.acao === "continuar" && S.agentKey) {
          const msg = String(b.mensagem || "Continue o atendimento.").slice(0, 4000);
          await agent.send(S.agentKey, AGENT_RULES(S.agentProblem, S.agentTried, msg)); audit(who, "instrução ao agente: " + msg.slice(0, 200));
          return jsonOut(res, 200, { ok: true, sessao: S.agentKey }), true;
        }
        // iniciar
        S.agentKey = "agent:main:dashboard:suporte-" + Date.now().toString(36); S.agentStart = Date.now();
        const problema = String(b.problema || "").slice(0, 4000), tentativas = String(b.tentativas || "").slice(0, 4000);
        S.agentProblem = problema; S.agentTried = tentativas;
        await agent.send(S.agentKey, AGENT_RULES(problema, tentativas, ""));
        audit(who, "passou o chamado para o agente: " + problema.replace(/\s+/g, " ").slice(0, 200));
        return jsonOut(res, 200, { ok: true, sessao: S.agentKey }), true;
      }
      return jsonOut(res, 404, { error: "não encontrado" }), true;
    } catch (e) {
      const msg = /openclaw|desconectado|gateway|tempo esgotado em/i.test(e.message) ? "O agente deste computador está ligando. Tente de novo em alguns segundos." : e.message;
      return jsonOut(res, 500, { error: msg }), true;
    }
  }

  function shutdown() { clearInterval(S.beat); closeDriver(); }
  return { handle, action, status, boot, shutdown, panelHtml: () => panelHtml(appName()) };
}

// =====================================================================================================
// Páginas
// =====================================================================================================
const CSS = `/* mesmas cores do painel do PC (tema claro) */
:root{--bg:#f5f8f6;--bg2:#eef4f0;--card:#ffffff;--line:#d7e2dc;--tx:#12211b;--mut:#4e665c;--ac:#1F8F5F;--ac2:#1F8F5F;--red:#c2372b;--yel:#b26b00}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:14px/1.45 "Inter",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
button,input,textarea,select{font:inherit;color:inherit}button{cursor:pointer;border:1px solid var(--line);background:var(--card);border-radius:8px;padding:7px 12px}
button.pri{background:var(--ac);border-color:var(--ac);color:#fff;font-weight:600}button.pri:hover{background:#187a50}button.dan{border-color:#e7b3ae;color:#c2372b}
button:disabled{opacity:.5;cursor:default}input,textarea,select{background:var(--bg2);border:1px solid var(--line);border-radius:8px;padding:8px 10px;width:100%}
textarea{min-height:70px;resize:vertical}label{display:block;color:var(--mut);font-size:12px;margin:10px 0 4px}.mut{color:var(--mut)}.ok{color:var(--ac2)}.bad{color:#c2372b}
.pill{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:99px;background:var(--bg2);border:1px solid var(--line);font-size:12px}
.dot{width:8px;height:8px;border-radius:50%;background:#c7d6ce;display:inline-block}.dot.on{background:var(--ac2);box-shadow:0 0 8px var(--ac2)}`;

function panelHtml(app) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Suporte remoto · ${app.replace(/</g, "")}</title>
<style>${CSS}
main{max-width:980px;margin:0 auto;padding:24px 16px 60px}h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:0 0 6px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:18px}
@media(max-width:820px){.grid{grid-template-columns:1fr}}.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:12px}.code{font:600 22px/1.2 ui-monospace,Consolas,monospace;letter-spacing:2px;background:var(--bg2);border:1px dashed var(--ac);border-radius:10px;padding:10px 14px;display:inline-block}
table{width:100%;border-collapse:collapse;margin-top:10px}td,th{padding:8px 6px;border-bottom:1px solid var(--line);text-align:left;font-size:13px}th{color:var(--mut);font-weight:500}
.log{max-height:180px;overflow:auto;font:12px ui-monospace,Consolas,monospace;background:var(--bg2);border-radius:8px;padding:8px;margin-top:10px;white-space:pre-wrap}
.msg{margin-top:10px;font-size:13px}</style></head><body><main>
<h1>Suporte remoto</h1><p class="mut">Acesso autônomo para TI: os técnicos da sua equipe entram nos computadores vinculados quando precisarem, sem ninguém passar ID ou senha. Se não resolverem, passam o chamado para o agente, que assume a tela enquanto o técnico assiste.</p>
<div class="grid">
<section class="card" id="cMaq"><h2>Este computador</h2><div id="maq" class="mut">Carregando…</div></section>
<section class="card" id="cEq"><h2>Minha equipe de suporte (técnico)</h2><div id="eq" class="mut">Carregando…</div></section>
</div>
<section class="card" style="margin-top:16px"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><h2 style="margin:0">Computadores da equipe</h2><button id="refresh">Atualizar</button></div><div id="list" class="mut" style="margin-top:8px">—</div></section>
</main>
<script>
const $=id=>document.getElementById(id);const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
async function api(b){const r=await fetch("/api/suporte",{method:b?"POST":"GET",headers:{"x-central":"1","content-type":"application/json"},body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok||j.error)throw new Error(j.error||("erro "+r.status));return j}
let ST=null;
function blq(s){const b=s.bloqueio;if(!b||!b.disponivel)return "";return '<label>Acesso com o PC bloqueado</label>'+(b.instalado&&b.desatualizado?'<p><span class="bad">● Ligado, mas desatualizado</span> — esta versão não consegue digitar o PIN/senha na tela de bloqueio. Clique em Atualizar e confirme a permissão do Windows.</p><div class="row"><button class="pri" id="blqOn">Atualizar acesso com PC bloqueado</button><button id="blqOff">Desligar</button></div>':b.instalado?'<p><span class="ok">● Ligado</span> — dá para desbloquear o Windows pelo acesso remoto (digite a senha do Windows na tela de bloqueio ou use o botão 🔓 Desbloquear PC no console).</p><div class="row"><button id="blqOff">Desligar</button></div>':'<p class="mut">Sem isto, se o PC bloquear, o técnico vê a tela preta ou de senha e não consegue digitar nela. Ao ligar, o Windows pede permissão de administrador.</p><div class="row"><button class="pri" id="blqOn">Ligar acesso com PC bloqueado</button></div><p class="mut" style="font-size:11px;margin-top:4px">Se a janela do Windows não abrir, execute como Administrador o arquivo <code>instalar-acesso-bloqueado.cmd</code> na pasta da Central.</p>')+'<div class="msg" id="bMsg"></div>'}
function render(){const s=ST;const m=s.maquina;
 const kick=s.conectadoAgora?'<div class="row" style="margin:0 0 12px"><button class="dan" id="kick" style="width:100%;font-weight:600">⛔ Encerrar atendimento agora</button></div>':"";
 $("maq").innerHTML=kick+(!s.windows?'<p>Disponível no Windows.</p>':m&&m.ativo?\`<p><span class="pill"><i class="dot on"></i>Acesso autônomo LIGADO — a equipe pode entrar neste PC</span></p>
 <p>Equipe: <b>\${esc(m.equipe)}</b><br>Nome: <b>\${esc(m.nome)}</b><br>Conexão: <span class="\${m.tunel==="on"?"ok":"bad"}">\${m.tunel==="on"?"online":"conectando…"}</span>\${m.conectadoAgora?' · <b class="ok">técnico conectado agora</b>':""}</p>
 <div class="row"><button id="tst">Testar: ver o que o técnico vê</button><button class="dan" id="off">Desligar o acesso</button></div><label>Últimos acessos</label><div class="log">\${esc((s.acessos||[]).join("\\n")||"Nenhum acesso ainda.")}</div>\${blq(s)}\`
 :\`<p><span class="pill"><i class="dot"></i>Acesso autônomo DESLIGADO — nenhum técnico consegue entrar</span></p><p class="mut">Para receber suporte, vincule este computador à equipe. Depois disso, os técnicos dela podem acessar este PC a qualquer hora. Durante o atendimento aparece uma borda verde na tela, e você pode desligar o acesso aqui quando quiser.</p>
 <label>Código de vínculo (o técnico passa)</label><input id="vinc" placeholder="XXXX-XXXX-XXXX" autocomplete="off">
 <label>Nome deste computador</label><input id="nome" placeholder="Ex.: Financeiro - Maria">
 <div class="row"><button class="pri" id="on">Permitir acesso autônomo</button><button id="tst">Testar: ver o que o técnico vê</button></div><div class="msg" id="mMsg"></div>\`);
 const e=s.equipe;
 $("eq").innerHTML=e?\`<p>Equipe <b>\${esc(e.nome)}</b></p><label>Código de vínculo para os computadores</label><div class="code" id="code">\${esc(e.vinculo)}</div>
 <div class="row"><button id="copy">Copiar código</button><button id="newv">Gerar novo código</button></div><p class="mut" style="font-size:12px">Digite este código em cada computador que a equipe vai atender (em Suporte remoto → Este computador). Gerar um novo código não desconecta os computadores já vinculados.</p>
 <label>Acesso pelo site (de qualquer navegador, sem a Central ligada)</label>
 <p style="margin:4px 0">\${e.site?'<a href="'+esc(e.site)+'" target="_blank" style="color:var(--ac2)">'+esc(e.site)+'</a>':""}<br><span class="mut">Código da equipe:</span> <b class="code" style="font-size:15px;padding:2px 8px">\${esc(e.id)}</b></p>
 <label>\${e.portal?"Trocar a senha do site":"Crie a senha para entrar pelo site"}</label><div class="row" style="margin-top:4px"><input id="psw" type="password" placeholder="mínimo 8 caracteres" autocomplete="new-password" style="flex:1;min-width:160px"><button class="pri" id="psave">Salvar senha</button></div><div class="msg" id="pMsg">\${e.portal?'<span class="ok">Senha do site criada.</span>':""}</div>\`
 :\`<p class="mut">Crie a sua equipe para atender computadores. Você recebe um código de vínculo para cadastrar os PCs.</p><label>Nome da equipe</label><input id="tnome" placeholder="Ex.: TI Serquip"><div class="row"><button class="pri" id="mk">Criar equipe</button></div><div class="msg" id="eMsg"></div>\`;
 if($("on"))$("on").onclick=async()=>{const b=$("on");b.disabled=true;$("mMsg").textContent="Vinculando… (abre a conexão segura, pode levar até 1 minuto)";try{ST=await api({acao:"ativar",vinculo:$("vinc").value,nome:$("nome").value});render()}catch(e){$("mMsg").innerHTML='<span class="bad">'+esc(e.message)+'</span>';b.disabled=false}};
 const bq=async(acao)=>{try{const j=await api({acao});$("bMsg").textContent=j.aviso||"";setTimeout(async()=>{ST=await api();render()},20000)}catch(e){$("bMsg").innerHTML='<span class="bad">'+esc(e.message)+'</span>'}};
 if($("blqOn"))$("blqOn").onclick=()=>bq("bloqueio-ligar");
 if($("blqOff"))$("blqOff").onclick=()=>{if(confirm("Desligar o acesso com o PC bloqueado?"))bq("bloqueio-desligar")};
 if($("kick"))$("kick").onclick=async()=>{ST=await api({acao:"encerrar"});render()};
 if($("tst"))$("tst").onclick=async()=>{try{const j=await api({acao:"teste-local"});window.open(j.url,"_blank")}catch(e){alert(e.message)}};
 if($("off"))$("off").onclick=async()=>{if(!confirm("Desligar o acesso de suporte remoto deste computador?"))return;ST=await api({acao:"desativar"});render()};
 if($("mk"))$("mk").onclick=async()=>{try{ST=await api({acao:"criar-equipe",nome:$("tnome").value||"Suporte"});render();load()}catch(e){$("eMsg").innerHTML='<span class="bad">'+esc(e.message)+'</span>'}};
 if($("copy"))$("copy").onclick=()=>{navigator.clipboard.writeText($("code").textContent);$("copy").textContent="Copiado"};
 if($("psave"))$("psave").onclick=async()=>{try{ST=await api({acao:"senha-portal",senha:$("psw").value});render();$("pMsg").innerHTML='<span class="ok">Senha salva. Entre pelo site com o código da equipe e essa senha.</span>'}catch(e){$("pMsg").innerHTML='<span class="bad">'+esc(e.message)+'</span>'}};
 if($("newv"))$("newv").onclick=async()=>{if(!confirm("Gerar um novo código de vínculo? O código atual deixa de funcionar para novos computadores."))return;ST=await api({acao:"novo-vinculo"});render()};
}
async function load(){if(!ST?.equipe){$("list").textContent="Crie a equipe para ver os computadores.";return}$("list").textContent="Verificando os computadores…";
 try{const j=await api({acao:"maquinas"});const L=j.maquinas||[];const lim=j.limite&&j.limite<100000?'<p class="mut" style="margin:0 0 6px">'+j.usados+' de '+j.limite+' computadores do plano '+esc(j.plano)+(j.usados>=j.limite?' — <b class="bad">limite atingido</b> (remova um computador ou faça upgrade)':'')+'</p>':"";if(!L.length){$("list").innerHTML='<p class="mut">Nenhum computador vinculado ainda. Passe o código de vínculo para quem usa o PC.</p>';return}
 $("list").innerHTML=lim+'<table><tr><th></th><th>Computador</th><th>Sistema</th><th>Último aviso</th><th></th></tr>'+L.map((m,i)=>\`<tr><td><i class="dot \${m.online?"on":""}"></i></td><td><b>\${esc(m.nome)}</b></td><td class="mut">\${esc(m.so||"")}</td><td class="mut">\${m.last?new Date(m.last).toLocaleString("pt-BR"):"—"}</td><td style="text-align:right;white-space:nowrap"><button class="pri" data-c="\${i}" \${m.online?"":"disabled"}>Conectar</button> <button class="dan" data-r="\${i}">Remover</button></td></tr>\`).join("")+'</table>';
 document.querySelectorAll("[data-c]").forEach(b=>b.onclick=()=>{const m=L[+b.dataset.c];window.open(m.url+"/suporte-remoto/console#k="+encodeURIComponent(m.chave)+"&n="+encodeURIComponent(m.nome),"_blank","noopener")});
 document.querySelectorAll("[data-r]").forEach(b=>b.onclick=async()=>{const m=L[+b.dataset.r];if(!confirm("Remover "+m.nome+" da equipe? A equipe deixa de ver este computador."))return;await api({acao:"remover",machine:m.machine});load()});
 }catch(e){$("list").innerHTML='<span class="bad">'+esc(e.message)+'</span>'}}
$("refresh").onclick=load;
(async()=>{try{ST=await api();render();load()}catch(e){$("maq").textContent=e.message}setInterval(async()=>{try{const s=await api();if(ST?.conectadoAgora!==s.conectadoAgora||ST?.maquina?.conectadoAgora!==s.maquina?.conectadoAgora||ST?.maquina?.tunel!==s.maquina?.tunel){ST=s;if(!document.activeElement||document.activeElement.tagName!=="INPUT")render()}}catch{}},5000)})();
</script></body></html>`;
}

function consoleHtml(app) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Atendimento remoto · ${app.replace(/</g, "")}</title>
<style>${CSS}
html,body{height:100%}body{display:flex;flex-direction:column;overflow:hidden}
header{display:flex;align-items:center;gap:8px;padding:8px 12px;background:var(--bg2);border-bottom:1px solid var(--line);flex-wrap:wrap}
header b{font-size:15px}header .sp{flex:1}header button,header select{padding:5px 10px;font-size:13px;width:auto;max-width:190px}
button.tog[aria-pressed=true]{background:var(--ac);border-color:var(--ac);color:#fff}
.wrap{flex:1;display:flex;min-height:0}#scr{flex:1;display:flex;align-items:center;justify-content:center;background:#05080a;min-width:0;position:relative;outline:none}
#scr img{max-width:100%;max-height:calc(100dvh - 64px);display:block;user-select:none;-webkit-user-drag:none}#scr.ctl img{cursor:none}#scr.ctl{box-shadow:inset 0 0 0 3px var(--ac2)}
#ov{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#9cb7ac;pointer-events:none;text-align:center;padding:20px}
aside{width:380px;border-left:1px solid var(--line);display:flex;flex-direction:column;background:var(--bg)}@media(max-width:900px){#scr img{max-height:calc(100dvh - 110px)}aside{display:none}aside.show{display:flex;position:fixed;right:0;top:52px;bottom:0;z-index:5;width:min(380px,100%)}}
.tabs{display:flex;border-bottom:1px solid var(--line)}.tabs button{flex:1;border:0;border-radius:0;background:none;padding:10px;color:var(--mut)}.tabs button[aria-selected=true]{color:var(--tx);box-shadow:inset 0 -2px 0 var(--ac2)}
.pane{flex:1;overflow:auto;padding:12px;display:none}.pane.on{display:block}
.steps{margin-top:10px;display:flex;flex-direction:column;gap:6px}.st{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 9px;font-size:12.5px;white-space:pre-wrap;word-break:break-word}.st.fala{border-color:#2d5a47}.st.erro{border-color:#6b2a2c;color:#ffb4b6}
pre{background:var(--bg2);border:1px solid var(--line);border-radius:8px;padding:10px;font:12px/1.4 ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-word;max-height:55vh;overflow:auto}
.kv{width:100%;border-collapse:collapse}.kv td{padding:5px 4px;border-bottom:1px solid var(--line);font-size:13px;vertical-align:top}.kv td:first-child{color:var(--mut);width:38%}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.row button{flex:1}</style></head><body>
<header><i class="dot" id="live"></i><b id="nm">Computador</b><span class="mut" id="fps"></span><span class="sp"></span>
<button class="tog" id="ctl" aria-pressed="false" title="Ligar/desligar o controle de mouse e teclado">🖱 Controlar</button>
<button id="btnUnlock" style="background:#1b4d3e;color:#fff;border-color:#2a7b63;font-weight:600" title="Desbloquear tela / levantar protetor da tela de senha (Ctrl+Alt+Del ou Espaço)">🔓 Desbloquear PC</button>
<select id="ql" title="Qualidade da imagem"><option value="960,45">Rápida</option><option value="1280,55" selected>Normal</option><option value="1920,70">Nítida</option></select>
<select id="keys" title="Teclas especiais"><option value="">Teclas…</option><option value="unlock">🔓 Desbloquear PC</option><option value="sas">🔐 Ctrl+Alt+Del</option><option value="91">Tecla Windows</option><option value="18,9">Alt+Tab</option><option value="17,16,27">Ctrl+Shift+Esc (Gerenciador)</option><option value="91,68">Win+D (área de trabalho)</option><option value="91,82">Win+R (Executar)</option><option value="91,69">Win+E (Explorador)</option><option value="91,76">Win+L (bloquear)</option><option value="17,67">Ctrl+C</option><option value="17,86">Ctrl+V</option><option value="18,115">Alt+F4</option></select>
<button id="txt" title="Digitar um texto no computador">Enviar texto</button><button id="fs" title="Tela cheia">⛶</button><button id="side">Painel</button></header>
<div class="wrap"><div id="scr" tabindex="0"><div id="box" style="position:relative;max-width:100%;max-height:100%;display:flex"><img id="img" alt="" style="visibility:hidden"><svg id="cur" width="18" height="26" viewBox="0 0 18 26" style="position:absolute;left:0;top:0;display:none;pointer-events:none;filter:drop-shadow(0 0 2px #000)"><path d="M1 1 L1 21 L6 16 L10 25 L13 24 L9 15 L16 15 Z" fill="#fff" stroke="#000" stroke-width="1.5"/></svg></div><div id="ov">Conectando…</div></div>
<aside id="aside"><div class="tabs"><button aria-selected="true" data-t="ag">Agente</button><button aria-selected="false" data-t="si">Sistema</button><button aria-selected="false" data-t="te">Terminal</button></div>
<div class="pane on" id="p-ag"><div id="agForm"><label>Qual é o problema?</label><textarea id="prob" placeholder="Ex.: a impressora do financeiro não imprime, fica na fila"></textarea><label>O que você já tentou?</label><textarea id="tent" placeholder="Ex.: reiniciei o spooler, removi e adicionei a impressora"></textarea>
<div class="row"><button class="pri" id="agGo">🤖 Passar para o agente</button></div><p class="mut" style="font-size:12px">O agente assume a tela deste computador. Você assiste ao vivo e pode pausar a qualquer momento para retomar o controle.</p></div>
<div id="agRun" hidden><p><span class="pill" id="agSt"><i class="dot on"></i>Agente trabalhando</span></p><div class="row"><button class="dan" id="agStop">⏸ Pausar e retomar o controle</button></div>
<label>Mandar instrução ao agente</label><textarea id="agMsg" placeholder="Ex.: verifique também o driver da impressora"></textarea><div class="row"><button id="agCont">▶ Continuar com esta instrução</button><button id="agNew">Novo chamado</button></div></div>
<div class="steps" id="steps"></div></div>
<div class="pane" id="p-si"><div class="row"><button id="siGo">Atualizar informações</button></div><div id="si" class="mut" style="margin-top:10px">—</div></div>
<div class="pane" id="p-te"><label>Comando PowerShell (roda como o usuário logado)</label><textarea id="cmd" placeholder="Ex.: Get-Service Spooler | Restart-Service -PassThru" style="font-family:ui-monospace,Consolas,monospace"></textarea><div class="row"><button class="pri" id="run">Executar</button></div><pre id="out" hidden></pre></div>
</aside></div>
<script>
const $=id=>document.getElementById(id);const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
let KEY="",NAME="";try{const h=new URLSearchParams(location.hash.slice(1));KEY=h.get("k")||"";NAME=h.get("n")||"";if(KEY){sessionStorage.setItem("sk",KEY);sessionStorage.setItem("sn",NAME);history.replaceState(null,"",location.pathname)}else{KEY=sessionStorage.getItem("sk")||"";NAME=sessionStorage.getItem("sn")||""}}catch{}
if(NAME){$("nm").textContent=NAME;document.title=NAME+" · Atendimento remoto"}
const H=()=>({"x-suporte-chave":KEY,"content-type":"application/json"});
async function api(p,b,m){const r=await fetch("/suporte-remoto/api/"+p,{method:m||(b?"POST":"GET"),headers:H(),body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||("erro "+r.status));return j}
// ---- tela ao vivo ----
const img=$("img"),scr=$("scr"),cur=$("cur");let url0="",frames=0,t0=Date.now(),alive=true,lastH="";
function drawCur(v){if(!v){cur.style.display="none";return}const [x,y]=v.split(",").map(Number);cur.style.display="block";cur.style.left=(x*img.clientWidth)+"px";cur.style.top=(y*img.clientHeight)+"px"}
async function loop(){while(alive){if(document.hidden){await new Promise(r=>setTimeout(r,500));continue}
 const [w,q]=$("ql").value.split(",");try{const r=await fetch("/suporte-remoto/api/tela?w="+w+"&q="+q+"&h="+lastH+"&_="+Date.now(),{headers:H()});
 if(r.status===401||r.status===403||r.status===429){const j=await r.json().catch(()=>({}));$("ov").textContent=(j.error||"Acesso negado.")+" Abra o atendimento de novo pela lista de computadores.";$("live").className="dot";img.style.visibility="hidden";alive=false;break}
 if(r.status===204){drawCur(r.headers.get("x-cursor"));$("live").className="dot on";await new Promise(r=>setTimeout(r,350));continue}
 lastH=r.headers.get("x-quadro")||"";const cv=r.headers.get("x-cursor");
 if(!r.ok)throw new Error("erro "+r.status);const b=await r.blob();const u=URL.createObjectURL(b);await new Promise(ok=>{img.onload=ok;img.onerror=ok;img.src=u});if(url0)URL.revokeObjectURL(url0);url0=u;
 img.style.visibility="visible";drawCur(cv);$("ov").textContent="";$("live").className="dot on";frames++;const dt=(Date.now()-t0)/1000;if(dt>=2){$("fps").textContent=(frames/dt).toFixed(1)+" qps";frames=0;t0=Date.now()}}
 catch(e){$("ov").textContent="Reconectando…";$("live").className="dot";await new Promise(r=>setTimeout(r,1500))}}}
loop();
// ---- controle (mouse e teclado) ----
let CTL=false,Q=[],lastMove=0;
function setCtl(on){CTL=on;$("ctl").setAttribute("aria-pressed",on);scr.classList.toggle("ctl",on);if(on)scr.focus()}
$("ctl").onclick=()=>setCtl(!CTL);
function pos(e){const r=img.getBoundingClientRect();return{x:Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),y:Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))}}
const BTN=["left","middle","right"];
function q(c){Q.push(c)}
setInterval(async()=>{if(!Q.length)return;const b=Q;Q=[];try{await api("entrada",b)}catch{}},50);
let DN=null;
img.addEventListener("mousemove",e=>{if(!CTL||DN)return;const n=Date.now();if(n-lastMove<120)return;lastMove=n;q({t:"move",...pos(e)})});
img.addEventListener("mousedown",e=>{if(!CTL)return;e.preventDefault();scr.focus();DN={...pos(e),b:BTN[e.button]||"left",cx:e.clientX,cy:e.clientY}});
img.addEventListener("mouseup",e=>{if(!CTL||!DN)return;e.preventDefault();const p=pos(e);const moved=Math.hypot(e.clientX-DN.cx,e.clientY-DN.cy)>6;
 if(moved&&DN.b==="left")q({t:"drag",x:DN.x,y:DN.y,x2:p.x,y2:p.y});else q({t:"click",b:DN.b,x:DN.x,y:DN.y,n:Math.min(2,e.detail||1)>1?2:1});DN=null});
img.addEventListener("dblclick",e=>{if(CTL)e.preventDefault()});
img.addEventListener("contextmenu",e=>{if(CTL)e.preventDefault()});
scr.addEventListener("wheel",e=>{if(!CTL)return;e.preventDefault();q({t:"wheel",d:e.deltaY>0?-120:120,...pos(e)})},{passive:false});
const NK={Enter:"enter",NumpadEnter:"enter",Tab:"tab",Escape:"escape",Backspace:"backspace",Delete:"delete",Insert:"insert",Home:"home",End:"end",PageUp:"pageup",PageDown:"pagedown",ArrowUp:"up",ArrowDown:"down",ArrowLeft:"left",ArrowRight:"right",CapsLock:"capslock",NumLock:"numlock",MetaLeft:"meta",MetaRight:"meta"};
function mods(e){const m=[];if(e.ctrlKey)m.push("ctrl");if(e.altKey)m.push("alt");if(e.shiftKey)m.push("shift");if(e.metaKey&&!/^Meta/.test(e.code))m.push("meta");return m}
scr.addEventListener("keydown",e=>{if(!CTL)return;
 if(/^(Shift|Control|Alt)(Left|Right)$/.test(e.code)){e.preventDefault();return}
 let m;const ms=mods(e);
 if(NK[e.code]){e.preventDefault();q({t:"key",key:NK[e.code],mods:ms.filter(x=>x!=="meta"||!/^Meta/.test(e.code))});return}
 if(m=e.code.match(/^F(\\d{1,2})$/)){e.preventDefault();q({t:"key",key:"f"+m[1],mods:ms});return}
 const hot=ms.filter(x=>x!=="shift");
 if(hot.length&&(m=e.code.match(/^Key([A-Z])$/))){e.preventDefault();q({t:"key",key:m[1].toLowerCase(),mods:ms});return}
 if(e.key.length===1&&!hot.length){e.preventDefault();q({t:"text",s:e.key});return}
 if(e.code==="Space"){e.preventDefault();q({t:"text",s:" "})}
});
scr.addEventListener("keyup",e=>{if(CTL)e.preventDefault()});
const COMBO={"91":["meta",[]],"18,9":["tab",["alt"]],"17,16,27":["escape",["ctrl","shift"]],"91,68":["d",["meta"]],"91,82":["r",["meta"]],"91,69":["e",["meta"]],"91,76":["l",["meta"]],"17,67":["c",["ctrl"]],"17,86":["v",["ctrl"]],"18,115":["f4",["alt"]]};
async function doUnlock(sas){setCtl(true);try{const j=await api("desbloquear",{sas:!!sas},"POST");if(!j.ajudante&&j.erro)alert(j.erro)}catch(e){alert("Não consegui desbloquear: "+e.message)}scr.focus()}
if($("btnUnlock"))$("btnUnlock").onclick=()=>doUnlock(false);
$("keys").onchange=()=>{const v=$("keys").value;$("keys").value="";if(v==="unlock"||v==="sas"){doUnlock(v==="sas");return}const c=COMBO[v];if(!c)return;q({t:"key",key:c[0],mods:c[1]});scr.focus()};
$("txt").onclick=()=>{const s=prompt("Texto para digitar no computador:");if(s)q({t:"text",s})};
$("fs").onclick=()=>{document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen().catch(()=>{})};
$("side").onclick=()=>$("aside").classList.toggle("show");
document.querySelectorAll(".tabs button").forEach(b=>b.onclick=()=>{document.querySelectorAll(".tabs button").forEach(x=>x.setAttribute("aria-selected",x===b));document.querySelectorAll(".pane").forEach(p=>p.classList.toggle("on",p.id==="p-"+b.dataset.t));if(b.dataset.t==="si"&&$("si").textContent==="—")info()});
// ---- agente ----
let agTimer=null;
async function agPoll(){try{const j=await api("agente");const run=!!j.sessao;$("agForm").hidden=run;$("agRun").hidden=!run;
 $("agSt").innerHTML=j.rodando?'<i class="dot on"></i>Agente trabalhando':'<i class="dot"></i>Agente parado';$("agStop").disabled=!j.rodando;
 $("steps").innerHTML=(j.passos||[]).map(s=>'<div class="st '+s.k+'">'+esc(s.t)+'</div>').join("");if(j.rodando)$("steps").lastElementChild?.scrollIntoView({block:"nearest"})}catch{}}
function agStart(){clearInterval(agTimer);agTimer=setInterval(agPoll,2000);agPoll()}
$("agGo").onclick=async()=>{const p=$("prob").value.trim();if(!p){$("prob").focus();return}setCtl(false);$("agGo").disabled=true;try{await api("agente",{acao:"iniciar",problema:p,tentativas:$("tent").value});agStart()}catch(e){alert(e.message)}$("agGo").disabled=false};
$("agStop").onclick=async()=>{await api("agente",{acao:"parar"}).catch(()=>{});setCtl(true);agPoll()};
$("agCont").onclick=async()=>{setCtl(false);await api("agente",{acao:"continuar",mensagem:$("agMsg").value}).catch(e=>alert(e.message));$("agMsg").value="";agPoll()};
$("agNew").onclick=()=>{$("agForm").hidden=false;$("agRun").hidden=true;$("steps").innerHTML="";$("prob").value="";$("tent").value="";clearInterval(agTimer)};
agStart();
// ---- sistema e terminal ----
async function info(){$("si").textContent="Lendo…";try{const j=await api("info");const row=(k,v)=>'<tr><td>'+esc(k)+'</td><td>'+v+'</td></tr>';
 $("si").innerHTML='<table class="kv">'+row("Computador",esc(j.computador))+row("Usuário",esc(j.usuario))+row("Domínio",esc(j.dominio))+row("Modelo",esc((j.fabricante||"")+" "+(j.modelo||"")))+row("Sistema",esc(j.sistema))+row("Ligado há",esc(j.ligadoHa))+row("Processador",esc(j.processador))+row("Memória",esc(j.memoriaLivreGB+" GB livres de "+j.memoriaGB+" GB"))+row("Discos",(j.discos||[]).map(d=>esc(d.unidade+" "+d.livreGB+" GB livres de "+d.totalGB+" GB")).join("<br>"))+row("Rede",(j.ips||[]).map(esc).join("<br>"))+'</table>'+(j.erro?'<p class="bad">'+esc(j.erro)+'</p>':"")}catch(e){$("si").innerHTML='<span class="bad">'+esc(e.message)+'</span>'}}
$("siGo").onclick=info;
$("run").onclick=async()=>{const c=$("cmd").value.trim();if(!c)return;$("run").disabled=true;$("out").hidden=false;$("out").textContent="Executando…";try{const j=await api("terminal",{cmd:c});$("out").textContent=(j.out||"(sem saída)")+"\\n[código "+j.code+"]"}catch(e){$("out").textContent=e.message}$("run").disabled=false};
$("cmd").addEventListener("keydown",e=>{if(e.key==="Enter"&&(e.ctrlKey||e.metaKey))$("run").click()});
api("ping").then(j=>{if(!NAME){$("nm").textContent=j.nome;document.title=j.nome+" · Atendimento remoto"}}).catch(e=>{$("ov").textContent=e.message});
</script></body></html>`;
}
