// Central de Agentes — Acesso com o PC bloqueado (versão do site).
//
// O Windows protege a tela de senha: programas do usuário (como a Central) não conseguem clicar nem digitar nela.
// Este componente roda como serviço do sistema e abre um "ajudante" na sessão de quem está no PC, com permissão
// para ver e usar a tela que estiver ativa — inclusive a de senha. Assim o dono consegue desbloquear pelo acesso remoto.
//
// Segurança:
//  - O ajudante só escuta em 127.0.0.1 (nada de fora da máquina chega nele) e exige um token secreto,
//    guardado em %ProgramData%\CentralAgentes\acesso.token, legível só pelo sistema, administradores e usuários locais.
//  - Quem fala com ele é a Central do próprio PC, que já exige a chave do acesso remoto.
//
// Modos:  CentralAcesso.exe            → serviço (instalado pelo instalar-acesso-bloqueado.ps1)
//         CentralAcesso.exe ajudante   → ajudante (o serviço abre sozinho na sessão ativa)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.ServiceProcess;
using System.Text;
using System.Threading;

static class Comum {
    public const int PORTA = 4190;
    public const string VERSAO = "2026.11.19";
    public const string EVENTO_SAS = "Global\\CentralAcessoSAS";
    public static readonly string PASTA = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "CentralAgentes");
    public static string Log(string s) {
        try { Directory.CreateDirectory(PASTA); File.AppendAllText(Path.Combine(PASTA, "acesso.log"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + s + Environment.NewLine); } catch { }
        return s;
    }
}

// ============================ SERVIÇO ============================
class Servico : ServiceBase {
    [DllImport("kernel32.dll")] static extern uint WTSGetActiveConsoleSessionId();
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr h, uint acc, out IntPtr tok);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool DuplicateTokenEx(IntPtr tok, uint acc, IntPtr attr, int lvl, int type, out IntPtr novo);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr tok, int cls, ref uint info, int len);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessAsUser(IntPtr tok, string app, string cmd, IntPtr pa, IntPtr ta, bool inh, uint flags, IntPtr env, string dir, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO { public int cb; public string r; public string desk; public string title; public int x, y, w, h, cx, cy, fill, flags; public short show, r2; public IntPtr r3, i, o, e; }
    [StructLayout(LayoutKind.Sequential)] struct PROCESS_INFORMATION { public IntPtr hp, ht; public int pid, tid; }

    [DllImport("sas.dll", SetLastError = true)] static extern void SendSAS(bool asUser);

    Thread t, tSas; volatile bool parar; Process filho; uint sessaoFilho = 0xFFFFFFFF;
    public Servico() { ServiceName = "CentralAcesso"; CanStop = true; }
    protected override void OnStart(string[] a) {
        parar = false;
        t = new Thread(Laco) { IsBackground = true }; t.Start();
        tSas = new Thread(LacoSas) { IsBackground = true }; tSas.Start();
        Comum.Log("serviço iniciado (versão " + Comum.VERSAO + ")");
    }
    // O ajudante não é serviço, então pede o Ctrl+Alt+Del para cá por um evento do sistema.
    void LacoSas() {
        try {
            using (var ev = new EventWaitHandle(false, EventResetMode.AutoReset, Comum.EVENTO_SAS)) {
                while (!parar) {
                    if (!ev.WaitOne(1000)) continue;
                    try { SendSAS(false); Comum.Log("Ctrl+Alt+Del enviado pelo serviço"); } catch (Exception e) { Comum.Log("SendSAS: " + e.Message); }
                }
            }
        } catch (Exception e) { Comum.Log("evento SAS: " + e.Message); }
    }
    protected override void OnStop() { parar = true; MatarFilho(); Comum.Log("serviço parado"); }
    void MatarFilho() { try { if (filho != null && !filho.HasExited) filho.Kill(); } catch { } filho = null; }
    void Laco() {
        while (!parar) {
            try {
                uint s = WTSGetActiveConsoleSessionId();
                bool vivo = filho != null && !filho.HasExited;
                if (s != 0xFFFFFFFF && s != 0 && (!vivo || s != sessaoFilho)) { MatarFilho(); Abrir(s); }
            } catch (Exception e) { Comum.Log("laço: " + e.Message); }
            for (int i = 0; i < 30 && !parar; i++) Thread.Sleep(100);
        }
    }
    void Abrir(uint sessao) {
        IntPtr tok, dup;
        if (!OpenProcessToken(GetCurrentProcess(), 0x0002 | 0x0008 | 0x0001 | 0x0100 | 0x0080, out tok)) { Comum.Log("OpenProcessToken " + Marshal.GetLastWin32Error()); return; }
        if (!DuplicateTokenEx(tok, 0x02000000, IntPtr.Zero, 2, 1, out dup)) { CloseHandle(tok); Comum.Log("DuplicateTokenEx " + Marshal.GetLastWin32Error()); return; }
        CloseHandle(tok);
        if (!SetTokenInformation(dup, 12 /*TokenSessionId*/, ref sessao, 4)) { CloseHandle(dup); Comum.Log("SetTokenInformation " + Marshal.GetLastWin32Error()); return; }
        var si = new STARTUPINFO(); si.cb = Marshal.SizeOf(si); si.desk = "winsta0\\winlogon";
        PROCESS_INFORMATION pi;
        string exe = Process.GetCurrentProcess().MainModule.FileName;
        if (!CreateProcessAsUser(dup, exe, "\"" + exe + "\" ajudante", IntPtr.Zero, IntPtr.Zero, false, 0x08000000 /*CREATE_NO_WINDOW*/, IntPtr.Zero, Path.GetDirectoryName(exe), ref si, out pi)) {
            Comum.Log("CreateProcessAsUser " + Marshal.GetLastWin32Error()); CloseHandle(dup); return;
        }
        CloseHandle(pi.ht); CloseHandle(pi.hp); CloseHandle(dup);
        try { filho = Process.GetProcessById(pi.pid); sessaoFilho = sessao; Comum.Log("ajudante aberto na sessão " + sessao + " (pid " + pi.pid + ")"); } catch { }
    }
}

// ============================ AJUDANTE ============================
static class Ajudante {
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll", SetLastError = true)] static extern bool SetThreadDesktop(IntPtr h);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr h, int idx, StringBuilder buf, int len, out int need);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
    [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
    [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr d, int x, int y, int w, int h, IntPtr s, int sx, int sy, int rop);
    [DllImport("user32.dll")] static extern short VkKeyScanEx(char ch, IntPtr layout);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll")] static extern short GetKeyState(int vk);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
    [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);

    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct UNI { [FieldOffset(0)] public MOUSEINPUT m; [FieldOffset(0)] public KEYBDINPUT k; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNI u; }

    static string TOKEN = "";
    const uint DESK_ALL = 0x01FF;

    // Cada operação roda numa thread nova presa à tela ativa (Default ou a de senha "Winlogon").
    static T NaTelaAtiva<T>(Func<string, T> f) {
        T r = default(T); Exception erro = null;
        var th = new Thread(() => {
            IntPtr d = OpenInputDesktop(0, false, DESK_ALL);
            string nome = "?";
            try {
                if (d != IntPtr.Zero) { SetThreadDesktop(d); var sb = new StringBuilder(256); int need; GetUserObjectInformation(d, 2, sb, 512, out need); nome = sb.ToString(); }
                r = f(nome);
            } catch (Exception e) { erro = e; } finally { if (d != IntPtr.Zero) CloseDesktop(d); }
        });
        th.Start(); th.Join(15000);
        if (erro != null) throw erro;
        return r;
    }
    static byte[] Tela(int larg, int qual, out string nome, out string cursor) {
        string n = "", c = "";
        var bytes = NaTelaAtiva(desk => {
            n = desk;
            int w = GetSystemMetrics(0), h = GetSystemMetrics(1);
            using (var bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
                using (var g = Graphics.FromImage(bmp)) { IntPtr dst = g.GetHdc(); IntPtr src = GetDC(IntPtr.Zero); BitBlt(dst, 0, 0, w, h, src, 0, 0, 0x00CC0020 | 0x40000000); ReleaseDC(IntPtr.Zero, src); g.ReleaseHdc(dst); }
                POINT p; if (GetCursorPos(out p)) c = ((double)p.X / w).ToString("0.0000", System.Globalization.CultureInfo.InvariantCulture) + "," + ((double)p.Y / h).ToString("0.0000", System.Globalization.CultureInfo.InvariantCulture);
                Bitmap final = bmp;
                if (larg > 0 && w > larg) { final = new Bitmap(bmp, new Size(larg, (int)((long)h * larg / w))); }
                try {
                    var enc = ImageCodecInfo.GetImageEncoders().First(e => e.MimeType == "image/jpeg");
                    var ps = new EncoderParameters(1); ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(15, Math.Min(90, qual)));
                    using (var ms = new MemoryStream()) { final.Save(ms, enc, ps); return ms.ToArray(); }
                } finally { if (!ReferenceEquals(final, bmp)) final.Dispose(); }
            }
        });
        nome = n; cursor = c; return bytes;
    }
    static ushort Vk(string k) {
        var m = new Dictionary<string, ushort> { { "enter", 0x0D }, { "tab", 0x09 }, { "escape", 0x1B }, { "space", 0x20 }, { "backspace", 0x08 }, { "delete", 0x2E }, { "insert", 0x2D }, { "home", 0x24 }, { "end", 0x23 }, { "pageup", 0x21 }, { "pagedown", 0x22 }, { "up", 0x26 }, { "down", 0x28 }, { "left", 0x25 }, { "right", 0x27 }, { "capslock", 0x14 }, { "numlock", 0x90 }, { "ctrl", 0x11 }, { "shift", 0x10 }, { "alt", 0x12 }, { "meta", 0x5B } };
        if (m.ContainsKey(k)) return m[k];
        if (k.Length == 1 && k[0] >= 'a' && k[0] <= 'z') return (ushort)char.ToUpper(k[0]);
        if (k.Length == 1 && k[0] >= '0' && k[0] <= '9') return (ushort)k[0];
        if (k.Length >= 2 && k[0] == 'f') { int f; if (int.TryParse(k.Substring(1), out f) && f >= 1 && f <= 12) return (ushort)(0x6F + f); };
        return 0;
    }
    // Tecla "de verdade": código virtual + scan code. A caixa de PIN/senha do Windows Hello ignora caracteres Unicode soltos.
    static INPUT Tecla(ushort vk, bool solta, bool ext = false) { var i = new INPUT { type = 1 }; i.u.k.vk = vk; i.u.k.scan = (ushort)MapVirtualKey(vk, 0); i.u.k.flags = (solta ? 2u : 0u) | (ext ? 1u : 0u); return i; }
    static INPUT Unicode(char ch, bool solta) { var i = new INPUT { type = 1 }; i.u.k.scan = ch; i.u.k.flags = 4u | (solta ? 2u : 0u); return i; }
    static INPUT Mouse(uint flags, int dx = 0, int dy = 0, uint data = 0) { var i = new INPUT { type = 0 }; i.u.m.dx = dx; i.u.m.dy = dy; i.u.m.flags = flags; i.u.m.data = data; return i; }
    static void Enviar(params INPUT[] l) {
        if (l.Length == 0) return;
        uint n = SendInput((uint)l.Length, l, Marshal.SizeOf(typeof(INPUT)));
        if (n != l.Length) Comum.Log("SendInput enviou " + n + "/" + l.Length + " (erro " + Marshal.GetLastWin32Error() + ")");
    }
    // Digita um caractere como uma pessoa: letras, números e símbolos do teclado viram teclas reais (com Shift se precisar);
    // só o que não existe no teclado (emoji, acentos compostos com AltGr) vai como Unicode.
    static void DigitarChar(char ch, IntPtr layout) {
        if (ch == '\n' || ch == '\r') { if (ch == '\n') Enviar(Tecla(0x0D, false), Tecla(0x0D, true)); return; }
        if (ch == '\t') { Enviar(Tecla(0x09, false), Tecla(0x09, true)); return; }
        ushort vk = 0; bool shift = false;
        if (ch >= '0' && ch <= '9') vk = (ushort)ch;
        else if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
            vk = (ushort)char.ToUpperInvariant(ch);
            bool caps = (GetKeyState(0x14) & 1) != 0;
            shift = char.IsUpper(ch) != caps;
        } else {
            short r = VkKeyScanEx(ch, layout);
            int st = r == -1 ? -1 : (r >> 8) & 0xFF;
            if (r != -1 && (st & ~1) == 0) { vk = (ushort)(r & 0xFF); shift = (st & 1) != 0; }
        }
        if (vk == 0) { Enviar(Unicode(ch, false), Unicode(ch, true)); return; }
        if (shift) Enviar(Tecla(0x10, false), Tecla(vk, false), Tecla(vk, true), Tecla(0x10, true));
        else Enviar(Tecla(vk, false), Tecla(vk, true));
    }
    static IntPtr LayoutAtivo() { try { return GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero)); } catch { return IntPtr.Zero; } }

    static string DesbloquearTela(bool sas) {
        string tela = NaTelaAtiva(d => d);
        bool bloq = !string.Equals(tela, "Default", StringComparison.OrdinalIgnoreCase);
        Comum.Log("desbloquear pedido (tela " + tela + (sas ? ", com Ctrl+Alt+Del" : "") + ")");
        if (!bloq && !sas) return tela;                       // já está desbloqueado: não mexe em nada
        if (sas) { try { using (var ev = EventWaitHandle.OpenExisting(Comum.EVENTO_SAS)) ev.Set(); Thread.Sleep(600); } catch (Exception e) { Comum.Log("pedido de Ctrl+Alt+Del falhou: " + e.Message); } }
        // Levanta a cortina da tela de bloqueio (foto/relógio) e põe o foco no campo de PIN/senha.
        try {
            NaTelaAtiva<int>(desk => {
                int w = GetSystemMetrics(0), h = GetSystemMetrics(1);
                SetCursorPos(w / 2, h / 2 + 10); Thread.Sleep(30); SetCursorPos(w / 2, h / 2);
                Enviar(Tecla(0x20, false), Tecla(0x20, true));   // Espaço
                return 0;
            });
        } catch (Exception e) { Comum.Log("acordar tela: " + e.Message); }
        return tela;
    }

    // Mesmo formato que a Central usa: [{t:"move|click|wheel|key|text", x, y, b, n, d, key, mods, s}]
    static void Entrada(string json) {
        var itens = Json.Lista(json);
        NaTelaAtiva<int>(desk => {
            int w = GetSystemMetrics(0), h = GetSystemMetrics(1);
            foreach (var c in itens.Take(100)) {
                string t = Json.Txt(c, "t");
                Func<POINT> pt = () => new POINT { X = Math.Max(0, Math.Min(w - 1, (int)Math.Round(Json.Num(c, "x") * w))), Y = Math.Max(0, Math.Min(h - 1, (int)Math.Round(Json.Num(c, "y") * h))) };
                if (t == "move") { var p = pt(); SetCursorPos(p.X, p.Y); }
                else if (t == "click") {
                    var p = pt(); SetCursorPos(p.X, p.Y); Thread.Sleep(30);
                    string b = Json.Txt(c, "b"); uint dn = b == "right" ? 0x0008u : b == "middle" ? 0x0020u : 0x0002u, up = b == "right" ? 0x0010u : b == "middle" ? 0x0040u : 0x0004u;
                    int n = Math.Max(1, Math.Min(3, (int)Json.Num(c, "n", 1)));
                    for (int i = 0; i < n; i++) { Enviar(Mouse(dn), Mouse(up)); Thread.Sleep(40); }
                }
                else if (t == "wheel") { var p = pt(); SetCursorPos(p.X, p.Y); int d = (int)Json.Num(c, "d", 120); Enviar(Mouse(0x0800, 0, 0, (uint)(d > 0 ? 120 : -120))); }
                else if (t == "key") {
                    ushort vk = Vk(Json.Txt(c, "key").ToLowerInvariant()); if (vk == 0) continue;
                    var mods = Json.Lista2(c, "mods").Select(x => Vk(x)).Where(x => x != 0).ToList();
                    var l = new List<INPUT>(); foreach (var m in mods) l.Add(Tecla(m, false));
                    bool ext = vk >= 0x21 && vk <= 0x2E; l.Add(Tecla(vk, false, ext)); l.Add(Tecla(vk, true, ext));
                    for (int i = mods.Count - 1; i >= 0; i--) l.Add(Tecla(mods[i], true));
                    Enviar(l.ToArray());
                }
                else if (t == "text") {
                    string s = Json.Txt(c, "s"); if (s.Length > 4000) s = s.Substring(0, 4000);
                    var lay = LayoutAtivo();
                    foreach (char ch in s) { DigitarChar(ch, lay); Thread.Sleep(12); }
                }
            }
            return 0;
        });
    }

    public static void Rodar() {
        SetProcessDPIAware();
        try { TOKEN = File.ReadAllText(Path.Combine(Comum.PASTA, "acesso.token")).Trim(); } catch (Exception e) { Comum.Log("sem token: " + e.Message); return; }
        if (TOKEN.Length < 32) { Comum.Log("token inválido"); return; }
        var l = new TcpListener(IPAddress.Loopback, Comum.PORTA);
        try { l.Start(); } catch (Exception e) { Comum.Log("porta ocupada: " + e.Message); return; }
        Comum.Log("ajudante escutando em 127.0.0.1:" + Comum.PORTA + " (versão " + Comum.VERSAO + ")");
        while (true) { var c = l.AcceptTcpClient(); ThreadPool.QueueUserWorkItem(_ => Atender(c)); }
    }
    static void Atender(TcpClient cli) {
        using (cli) using (var ns = cli.GetStream()) {
            try {
                ns.ReadTimeout = 15000;
                var cab = new StringBuilder(); var buf = new byte[1];
                while (cab.Length < 16384) { if (ns.Read(buf, 0, 1) <= 0) return; cab.Append((char)buf[0]); if (cab.Length >= 4 && cab.ToString(cab.Length - 4, 4) == "\r\n\r\n") break; }
                var linhas = cab.ToString().Split(new[] { "\r\n" }, StringSplitOptions.None);
                var req = linhas[0].Split(' '); if (req.Length < 2) return;
                var h = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                foreach (var x in linhas.Skip(1)) { int i = x.IndexOf(':'); if (i > 0) h[x.Substring(0, i).Trim()] = x.Substring(i + 1).Trim(); }
                string tk; h.TryGetValue("x-token", out tk);
                if (!Igual(tk ?? "", TOKEN)) { Resp(ns, 401, "application/json", Encoding.UTF8.GetBytes("{\"error\":\"token\"}")); return; }
                int len = 0; string cl; if (h.TryGetValue("content-length", out cl)) int.TryParse(cl, out len);
                var corpo = new byte[Math.Min(len, 1 << 20)]; int lido = 0; while (lido < corpo.Length) { int r = ns.Read(corpo, lido, corpo.Length - lido); if (r <= 0) break; lido += r; }
                string caminho = req[1]; string qs = ""; int q = caminho.IndexOf('?'); if (q >= 0) { qs = caminho.Substring(q + 1); caminho = caminho.Substring(0, q); }
                var p = qs.Split('&').Where(x => x.Contains("=")).ToDictionary(x => x.Split('=')[0], x => Uri.UnescapeDataString(x.Split('=')[1]));
                if (caminho == "/estado") {
                    string nome = NaTelaAtiva(d => d);
                    bool bloq = !string.Equals(nome, "Default", StringComparison.OrdinalIgnoreCase);
                    Resp(ns, 200, "application/json", Encoding.UTF8.GetBytes("{\"ok\":true,\"tela\":\"" + nome + "\",\"bloqueado\":" + (bloq ? "true" : "false") + "}"));
                } else if (caminho == "/tela") {
                    int w = 1280, ql = 55; string v; if (p.TryGetValue("w", out v)) int.TryParse(v, out w); if (p.TryGetValue("q", out v)) int.TryParse(v, out ql);
                    string nome, cur; var img = Tela(Math.Max(320, Math.Min(3840, w)), ql, out nome, out cur);
                    Resp(ns, 200, "image/jpeg", img, "x-cursor: " + cur + "\r\nx-tela: " + nome + "\r\n");
                } else if (caminho == "/entrada" && req[0] == "POST") {
                    Entrada(Encoding.UTF8.GetString(corpo, 0, lido));
                    Resp(ns, 200, "application/json", Encoding.UTF8.GetBytes("{\"ok\":true}"));
                } else if (caminho == "/desbloquear" || caminho == "/sas") {
                    string tela = DesbloquearTela(caminho == "/sas" || p.ContainsKey("sas"));
                    Resp(ns, 200, "application/json", Encoding.UTF8.GetBytes("{\"ok\":true,\"tela\":\"" + tela + "\",\"versao\":\"" + Comum.VERSAO + "\"}"));
                } else if (caminho == "/versao") {
                    Resp(ns, 200, "application/json", Encoding.UTF8.GetBytes("{\"ok\":true,\"versao\":\"" + Comum.VERSAO + "\"}"));
                } else Resp(ns, 404, "application/json", Encoding.UTF8.GetBytes("{\"error\":\"?\"}"));
            } catch (Exception e) { try { Resp(ns, 500, "application/json", Encoding.UTF8.GetBytes("{\"error\":\"" + e.Message.Replace("\"", "'").Replace("\\", "/") + "\"}")); } catch { } }
        }
    }
    static bool Igual(string a, string b) { if (a.Length != b.Length) return false; int d = 0; for (int i = 0; i < a.Length; i++) d |= a[i] ^ b[i]; return d == 0; }
    static void Resp(Stream s, int cod, string tipo, byte[] dados, string extra = "") {
        var c = Encoding.ASCII.GetBytes("HTTP/1.1 " + cod + " X\r\nContent-Type: " + tipo + "\r\nContent-Length: " + dados.Length + "\r\nCache-Control: no-store\r\nConnection: close\r\n" + extra + "\r\n");
        s.Write(c, 0, c.Length); s.Write(dados, 0, dados.Length);
    }
}

// JSON mínimo (só o que a Central manda: lista de objetos com números, textos e lista de textos)
static class Json {
    public static List<Dictionary<string, object>> Lista(string s) {
        var r = new List<Dictionary<string, object>>(); int i = 0; Pula(s, ref i);
        if (i < s.Length && s[i] == '{') { r.Add(Obj(s, ref i)); return r; }
        if (i >= s.Length || s[i] != '[') return r; i++;
        while (true) { Pula(s, ref i); if (i >= s.Length || s[i] == ']') break; if (s[i] == ',') { i++; continue; } r.Add(Obj(s, ref i)); }
        return r;
    }
    static void Pula(string s, ref int i) { while (i < s.Length && char.IsWhiteSpace(s[i])) i++; }
    static Dictionary<string, object> Obj(string s, ref int i) {
        var o = new Dictionary<string, object>(); Pula(s, ref i); if (s[i] != '{') throw new Exception("json"); i++;
        while (true) {
            Pula(s, ref i); if (s[i] == '}') { i++; break; } if (s[i] == ',') { i++; continue; }
            string k = Str(s, ref i); Pula(s, ref i); i++; /* : */ Pula(s, ref i); o[k] = Val(s, ref i);
        }
        return o;
    }
    static object Val(string s, ref int i) {
        Pula(s, ref i);
        if (s[i] == '"') return Str(s, ref i);
        if (s[i] == '[') { var l = new List<object>(); i++; while (true) { Pula(s, ref i); if (s[i] == ']') { i++; break; } if (s[i] == ',') { i++; continue; } l.Add(Val(s, ref i)); } return l; }
        if (s[i] == '{') return Obj(s, ref i);
        int a = i; while (i < s.Length && "+-0123456789.eEtruefalsn".IndexOf(s[i]) >= 0) i++;
        string t = s.Substring(a, i - a); double d; if (double.TryParse(t, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out d)) return d; return t;
    }
    static string Str(string s, ref int i) {
        var sb = new StringBuilder(); i++;
        while (s[i] != '"') {
            if (s[i] == '\\') { i++; char c = s[i]; if (c == 'n') sb.Append('\n'); else if (c == 't') sb.Append('\t'); else if (c == 'r') sb.Append('\r'); else if (c == 'u') { sb.Append((char)Convert.ToInt32(s.Substring(i + 1, 4), 16)); i += 4; } else sb.Append(c); }
            else sb.Append(s[i]);
            i++;
        }
        i++; return sb.ToString();
    }
    public static string Txt(Dictionary<string, object> o, string k) { object v; return o.TryGetValue(k, out v) && v != null ? Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture) : ""; }
    public static double Num(Dictionary<string, object> o, string k, double pad = 0) { object v; if (o.TryGetValue(k, out v) && v is double) return (double)v; double d; return o.TryGetValue(k, out v) && double.TryParse(Convert.ToString(v), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out d) ? d : pad; }
    public static List<string> Lista2(Dictionary<string, object> o, string k) { object v; return o.TryGetValue(k, out v) && v is List<object> ? ((List<object>)v).Select(x => Convert.ToString(x)).ToList() : new List<string>(); }
}

static class Programa {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBoxW(IntPtr h, string texto, string titulo, uint tipo);
    static void Main(string[] a) {
        if (a.Length > 0 && a[0] == "ajudante") { Ajudante.Rodar(); return; }
        // Aberto com dois cliques (não pelo Windows como serviço): explica e oferece instalar, em vez do erro técnico do .NET.
        if (Environment.UserInteractive) {
            string pasta = AppDomain.CurrentDomain.BaseDirectory;
            string inst = Path.Combine(pasta, "instalar-acesso-bloqueado.cmd");
            const string titulo = "Acesso com o PC bloqueado";
            if (!File.Exists(inst)) {
                MessageBoxW(IntPtr.Zero, "Este arquivo é um componente interno e não precisa ser aberto.\n\nPara ligar o acesso com o PC bloqueado, abra o arquivo instalar-acesso-bloqueado.cmd da pasta da Central.", titulo, 0x40);
                return;
            }
            int r = MessageBoxW(IntPtr.Zero, "Este arquivo é um componente interno: ele roda sozinho como serviço do Windows.\n\nQuer instalar agora o acesso com o PC bloqueado? O Windows vai pedir a sua permissão de administrador.", titulo, 0x4 | 0x20);
            if (r == 6) { try { Process.Start(new ProcessStartInfo("cmd.exe", "/c \"\"" + inst + "\"\"") { UseShellExecute = true, WorkingDirectory = pasta }); } catch { } }
            return;
        }
        ServiceBase.Run(new Servico());
    }
}
