// Lançador da Central de Agentes na versão Microsoft Store (MSIX).
// O pacote da Store é somente leitura: na 1ª abertura (e a cada atualização da Store) este lançador copia a Central
// para %LOCALAPPDATA%\Programs\Central-de-Agentes — a mesma pasta do instalador comum — e roda de lá, igual ao instalador.
// "CentralFundo.exe" (mesmo código) é o que o Windows abre ao ligar o PC: só liga o serviço, sem abrir janela.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Lancador {
#if TESTE
    // Versão de TESTE (só no PC do dono): pasta e portas separadas, sem mexer na Central instalada nem na extensão.
    const string Url = "http://127.0.0.1:4188/";
    const string PastaDestino = "Central-de-Agentes-Teste";
#else
    const string Url = "http://127.0.0.1:4178/";
    const string PastaDestino = "Central-de-Agentes";
#endif
    static readonly string Pacote = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    static readonly string Destino = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", PastaDestino);
    static readonly string Log = Destino + "-lancador.log";

    static void Registrar(string m) { try { File.AppendAllText(Log, DateTime.Now.ToString("s") + " " + m + Environment.NewLine); } catch { } }

    [STAThread]
    static void Main(string[] args) {
        bool fundo = Path.GetFileNameWithoutExtension(Application.ExecutablePath).IndexOf("Fundo", StringComparison.OrdinalIgnoreCase) >= 0
                     || (args.Length > 0 && args[0].Equals("/fundo", StringComparison.OrdinalIgnoreCase));
        try {
            if (PrecisaCopiar()) {
                // Trabalho pesado em segundo plano; a janela de aviso fica respondendo (sem "Não está respondendo").
                Exception erro = null;
                Form aviso = fundo ? null : CriarAviso("Preparando a Central de Agentes…\nIsso só acontece na primeira vez e depois de atualizações (1 a 3 minutos).");
                var t = new Thread(() => {
                    try {
                        PararCentral();
                        Copiar(Pacote, Destino);
#if TESTE
                        string sc = Path.Combine(Destino, "servico.cmd");
                        File.WriteAllText(sc, File.ReadAllText(sc).Replace("PORT=4178", "PORT=4188").Replace("CDA_MOTOR_PORT=18890", "CDA_MOTOR_PORT=18990").Replace("CDA_CDP_PORT=18900", "CDA_CDP_PORT=19000").Replace("CDA_WEBHOOK_PORT=4179", "CDA_WEBHOOK_PORT=4189"));
#endif
                        File.Copy(Path.Combine(Pacote, "versao-pacote.txt"), Path.Combine(Destino, "versao-pacote.txt"), true);
                        Registrar("copiado para " + Destino);
                    } catch (Exception e) { erro = e; }
                    if (aviso != null) { try { aviso.BeginInvoke(new Action(() => aviso.Close())); } catch { } }
                });
                t.IsBackground = true;
                // Só começa depois que a janela aparece (para conseguir fechá-la no fim).
                if (aviso != null) { aviso.Shown += (o, ev) => t.Start(); Application.Run(aviso); } else t.Start();
                t.Join();
                if (erro != null) throw erro;
            }
#if !TESTE
            RegistrarExtensao();
#endif
            if (!Ligado()) {
                var psi = new ProcessStartInfo("cmd.exe", "/c \"\"" + Path.Combine(Destino, "servico.cmd") + "\"\"");
                psi.WorkingDirectory = Destino; psi.WindowStyle = ProcessWindowStyle.Hidden; psi.CreateNoWindow = true; psi.UseShellExecute = false;
                psi.EnvironmentVariables["CDA_MSIX"] = "1";
                Process.Start(psi);
                for (int i = 0; i < 300 && !Ligado(); i++) Thread.Sleep(200);
            }
            if (!fundo) AbrirJanela();
        } catch (Exception e) {
            Registrar("erro: " + e);
            if (!fundo) MessageBox.Show("Não consegui abrir a Central de Agentes:\n" + e.Message + "\n\nFeche e abra de novo. Se continuar, fale com o suporte.", "Central de Agentes", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    static bool PrecisaCopiar() {
        try {
            string v1 = File.ReadAllText(Path.Combine(Pacote, "versao-pacote.txt")).Trim();
            string f2 = Path.Combine(Destino, "versao-pacote.txt");
            if (!File.Exists(Path.Combine(Destino, "servidor.mjs")) || !File.Exists(f2)) return true;
            return File.ReadAllText(f2).Trim() != v1;
        } catch { return true; }
    }

    // Cópia pelo robocopy (vem no Windows): o motor tem caminhos com mais de 260 caracteres, que o .NET não copia.
    static void Copiar(string de, string para) {
        Directory.CreateDirectory(para);
        var psi = new ProcessStartInfo("robocopy.exe",
            "\"" + de + "\" \"" + para + "\" /E /R:3 /W:2 /NFL /NDL /NJH /NJS /NP /XF AppxManifest.xml AppxBlockMap.xml AppxSignature.p7x \"[Content_Types].xml\" versao-pacote.txt /XD AppxMetadata");
        psi.UseShellExecute = false; psi.CreateNoWindow = true;
        using (Process p = Process.Start(psi)) {
            p.WaitForExit();
            // robocopy: 0 a 7 = deu certo; 8 ou mais = falhou
            if (p.ExitCode >= 8) throw new Exception("A cópia dos arquivos falhou (código " + p.ExitCode + "). Veja se o disco tem espaço livre.");
        }
    }

    // Para a Central que estiver rodando da pasta de destino (para poder trocar os arquivos).
    static void PararCentral() {
        foreach (Process p in Process.GetProcesses()) {
            try {
                string caminho = p.MainModule.FileName;
                if (caminho != null && caminho.StartsWith(Destino, StringComparison.OrdinalIgnoreCase)) { p.Kill(); p.WaitForExit(5000); }
            } catch { }
        }
    }

    // Registro da extensão do Chrome (o mesmo que o instalador comum faz).
    static void RegistrarExtensao() {
        try {
            string json = Path.Combine(Destino, "ai.openclaw.browser_bootstrap.json");
            string host = Path.Combine(Destino, "native-host.cmd").Replace("\\", "\\\\");
            File.WriteAllText(json, "{\n  \"name\": \"ai.openclaw.browser_bootstrap\",\n  \"description\": \"Central de Agentes - Native Messaging Host\",\n  \"path\": \"" + host + "\",\n  \"type\": \"stdio\",\n  \"allowed_origins\": [\n    \"chrome-extension://adkfapjngbpkfmmijfmjghgfcjkmjnpa/\",\n    \"chrome-extension://palddcgpbpjopemkndobcakimdgngnli/\"\n  ]\n}\n");
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(@"Software\Google\Chrome\NativeMessagingHosts\ai.openclaw.browser_bootstrap")) { k.SetValue("", json); }
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(@"Software\Google\Chrome\Extensions\adkfapjngbpkfmmijfmjghgfcjkmjnpa")) { k.SetValue("update_url", "https://clients2.google.com/service/update2/crx"); }
        } catch (Exception e) { Registrar("extensao: " + e.Message); }
    }

    static bool Ligado() {
        try {
            var req = (HttpWebRequest)WebRequest.Create(Url); req.Timeout = 600; req.ReadWriteTimeout = 600;
            using (var r = (HttpWebResponse)req.GetResponse()) return true;
        } catch (WebException e) { return e.Response != null; } catch { return false; }
    }

    static void AbrirJanela() {
        string[] edges = {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe")
        };
        foreach (string e in edges) {
            if (File.Exists(e)) { Process.Start(new ProcessStartInfo(e, "--app=" + Url + " --window-size=1280,860") { UseShellExecute = false }); return; }
        }
        Process.Start(new ProcessStartInfo(Url) { UseShellExecute = true });
    }

    static Form CriarAviso(string texto) {
        var f = new Form { Text = "Central de Agentes", Width = 460, Height = 170, FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterScreen, MaximizeBox = false, MinimizeBox = false, ControlBox = false, TopMost = true, BackColor = Color.White };
        try { f.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        var l = new Label { Text = texto, Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Font = new Font("Segoe UI", 10f), ForeColor = Color.FromArgb(18, 40, 35) };
        f.Controls.Add(l);
        return f;
    }
}
