using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Management;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

internal sealed class Bootstrap
{
    private readonly string root;
    private readonly Action<string> status, log;
    private readonly Func<string, string> chooseProfile;
    private readonly Action ready;
    internal Func<bool> WebViewInstalled = CheckWebView;
    internal Func<string> DetectGpu;
    internal Func<string, string> FindPython;
    internal Action<string> Install;
    private string runtime;
    internal bool WebOnly { get; private set; }

    public Bootstrap(string root, Action<string> status, Action<string> log,
                     Func<string, string> chooseProfile, Action ready)
    {
        this.root = root;
        this.status = status;
        this.log = log;
        this.chooseProfile = chooseProfile;
        this.ready = ready;
        DetectGpu = SuggestedProfile;
        FindPython = LocatePython;
        Install = InstallDependency;
    }

    private static bool CheckWebView()
    {
        const string key = @"\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
        foreach (var prefix in new[] { @"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node", @"HKEY_CURRENT_USER\Software" })
        {
            Version version;
            if (Version.TryParse(Registry.GetValue(prefix + key, "pv", null) as string, out version)
                && version > new Version(0, 0, 0, 0)) return true;
        }
        return false;
    }

    private string SuggestedProfile()
    {
        var preferred = "cpu";
        try
        {
            using (var query = new ManagementObjectSearcher("SELECT PNPDeviceID FROM Win32_VideoController"))
            using (var cards = query.Get())
            foreach (var card in cards)
            {
                string id = Convert.ToString(card["PNPDeviceID"]).ToUpperInvariant();
                if (id.Contains("VEN_10DE")) return "cuda";
                if (id.Contains("VEN_1002") || id.Contains("VEN_8086")) preferred = "directml";
            }
        }
        catch (Exception error) { log(error.Message); }
        return preferred;
    }

    private int Execute(string executable, string arguments, Action<string> output,
                        Dictionary<string, string> environment = null, Action<int> started = null)
    {
        var info = new ProcessStartInfo(executable, arguments) {
            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        info.EnvironmentVariables["PYTHONUTF8"] = "1";
        if (runtime != null) info.EnvironmentVariables["MOZARIE_RUNTIME"] = runtime;
        if (environment != null)
            foreach (var item in environment) info.EnvironmentVariables[item.Key] = item.Value;
        log(executable + " " + arguments);
        using (var process = Process.Start(info))
        {
            if (started != null) started(process.Id);
            process.StandardInput.Close();
            process.ErrorDataReceived += (sender, e) => { if (e.Data != null) log(e.Data); };
            process.BeginErrorReadLine();
            string line;
            while ((line = process.StandardOutput.ReadLine()) != null)
            {
                log(line);
                if (output != null) output(line);
            }
            process.WaitForExit();
            log("exit " + process.ExitCode);
            return process.ExitCode;
        }
    }

    private string LocatePython(string profile)
    {
        string[] versions = profile == "cuda" ? new[] { "3.14", "3.13", "3.12", "3.11" }
                                              : new[] { "3.12", "3.11" };
        string py = null;
        foreach (var dir in Environment.GetEnvironmentVariable("PATH").Split(';'))
        {
            if (!Path.IsPathRooted(dir)) continue;
            string candidate = Path.Combine(dir, "py.exe");
            if (File.Exists(candidate)) { py = candidate; break; }
        }
        const string probe = "-X utf8 -c \"import sys; print(sys.executable); sys.exit(sys.maxsize < 2**32)\"";
        foreach (string version in versions)
        {
            string found = null;
            if (py != null && Execute(py, "-" + version + "-64 " + probe, line => found = line) == 0
                && File.Exists(found)) return found;
            foreach (string hive in new[] { "HKEY_CURRENT_USER", "HKEY_LOCAL_MACHINE" })
            {
                string key = hive + @"\Software\Python\PythonCore\" + version + @"\InstallPath";
                string path = Registry.GetValue(key, "ExecutablePath", null) as string;
                if (File.Exists(path) && Execute(path, probe, null) == 0) return path;
            }
        }
        return null;
    }

    private void InstallDependency(string dependency)
    {
        bool python = dependency == "python";
        string name = python ? "Python 3.12" : "Microsoft Edge WebView2";
        string url = python ? "https://www.python.org/ftp/python/3.12.10/python-3.12.10-amd64.exe"
                            : "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
        string args = python ? "/quiet InstallAllUsers=0 Include_launcher=0 Include_test=0 Include_doc=0 Shortcuts=0"
                             : "/silent /install";
        string installer = Path.Combine(Path.GetTempPath(), "Mozarie-" + Guid.NewGuid().ToString("N") + ".exe");
        try
        {
            status(name + " をダウンロードしています…");
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            using (var client = new WebClient()) client.DownloadFile(url, installer);
            status(name + " をインストールしています…");
            if (Execute(installer, args, null) != 0)
                throw new InvalidOperationException(name + " のインストールに失敗しました。");
        }
        finally { File.Delete(installer); }
    }

    private string ReadProfile()
    {
        string profile = Environment.GetEnvironmentVariable("MOZARIE_RUNTIME");
        string path = Path.Combine(root, @".venv\.mozarie-runtime.json");
        if (String.IsNullOrEmpty(profile) && File.Exists(path))
        {
            try
            {
                var marker = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(path));
                if (marker != null && marker.ContainsKey("profile")) profile = marker["profile"] as string;
            }
            catch (ArgumentException error) { log(error.Message); }
        }
        profile = (profile ?? "").ToLowerInvariant();
        return profile == "cuda" || profile == "directml" || profile == "cpu" ? profile : null;
    }

    private bool Preflight(string python)
    {
        return File.Exists(python) && runtime != null &&
            Execute(python, "-X utf8 -u -m mozarie.runtime_profile preflight " + runtime +
                    " --venv .venv --require-installed", null) == 0;
    }

    private void Setup(string python)
    {
        status("Python を確認しています…");
        string interpreter = FindPython(runtime);
        if (interpreter == null)
        {
            Install("python");
            interpreter = FindPython(runtime);
            if (interpreter == null) throw new InvalidOperationException("64 ビット版の Python が見つかりません。");
        }
        string[] phases = { "実行環境を作成しています…", "インストーラーを準備しています…",
            "必要なパッケージをインストールしています…", "パッケージを確認しています…", "動作を確認しています…" };
        status("セットアップを開始しています…");
        int code = Execute(interpreter, "-X utf8 -u updater.py --run-setup-locked", line => {
            for (int i = 0; i < phases.Length; i++)
            {
                string step = "[" + (i + 1) + "/5]";
                if (line.StartsWith("[Mozarie] " + step)) status(step + "  " + phases[i]);
            }
        }, new Dictionary<string, string> { { "MOZARIE_BOOTSTRAP_PYTHON", interpreter } });
        if (code != 0 || !File.Exists(Path.Combine(root, @".venv\.mozarie-ready")) || !Preflight(python))
            throw new InvalidOperationException("セットアップに失敗しました。ログで詳細を確認してください。");
    }

    public void Run()
    {
        string custom = Environment.GetEnvironmentVariable("MOZARIE_PYTHON");
        string python = custom ?? Path.Combine(root, @".venv\Scripts\python.exe");
        do
        {
            status("実行環境を確認しています…");
            runtime = ReadProfile();
            bool installed = (custom != null || File.Exists(Path.Combine(root, @".venv\.mozarie-ready"))) && Preflight(python);
            if (custom != null && !installed)
                throw new InvalidOperationException("MOZARIE_PYTHON と MOZARIE_RUNTIME の設定を確認してください。");
            bool web = WebViewInstalled();
            if (!installed || !web)
            {
                WebOnly = installed;
                string choice = chooseProfile(runtime ?? DetectGpu());
                if (choice == null) return;
                if (!web)
                {
                    Install("webview");
                    if (!WebViewInstalled()) throw new InvalidOperationException("WebView2 が見つかりません。");
                }
                if (!installed)
                {
                    runtime = choice;
                    Setup(python);
                }
            }
        } while (RunServer(python));
    }

    private bool RunServer(string python)
    {
        status("Mozarie を起動しています…");
        string handoff = Path.GetTempFileName();
        try
        {
            int pid = 0;
            int code = Execute(python, "-X utf8 -u server.py", line => {
                if (line == "MOZARIE_DESKTOP_READY") ready();
            }, new Dictionary<string, string> { { "MOZARIE_DESKTOP_HANDOFF", handoff } }, id => pid = id);
            if (code == 0) return false;
            if (code != 10) throw new InvalidOperationException("Mozarie が終了しました（終了コード " + code + "）。");
            status("Mozarie を更新しています…");
            string[] paths = File.ReadAllLines(handoff, Encoding.UTF8);
            if (paths.Length != 2 || Execute(python, "-X utf8 -u updater.py", null,
                new Dictionary<string, string> {
                    { "MOZARIE_UPDATE_SOURCE", paths[0] }, { "MOZARIE_UPDATE_WORKSPACE", paths[1] },
                    { "MOZARIE_UPDATE_PARENT_PID", pid.ToString() }
                }) != 10)
                throw new InvalidOperationException("更新できませんでした。再起動後、設定からもう一度更新してください。");
            return true;
        }
        finally { File.Delete(handoff); }
    }
}

internal sealed class Launcher : Form
{
    private readonly Label heading = new Label(), detail = new Label();
    private readonly ComboBox profile = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList };
    private readonly ProgressBar progress = new ProgressBar { Style = ProgressBarStyle.Marquee };
    private readonly Button primary = new Button(), cancel = new Button { Text = "閉じる" };
    private readonly LinkLabel logs = new LinkLabel { Text = "ログを開く", AutoSize = true };
    private readonly string[] profiles = { "cuda", "directml", "cpu" };
    private readonly string logPath;
    private TaskCompletionSource<string> selection;
    private bool busy;

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var form = new Launcher()) Application.Run(form);
    }

    private Launcher()
    {
        Text = "Mozarie";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Yu Gothic UI", 10);
        BackColor = Color.White;
        ForeColor = Color.FromArgb(26, 43, 48);
        ClientSize = new Size(508, 242);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        AutoScaleMode = AutoScaleMode.Dpi;

        heading.Font = new Font(Font.FontFamily, 15, FontStyle.Bold);
        heading.SetBounds(24, 18, 460, 36);
        detail.SetBounds(25, 63, 460, 60);
        detail.AutoEllipsis = true;
        progress.SetBounds(28, 133, 452, 8);
        profile.SetBounds(28, 127, 452, 30);
        profile.Items.AddRange(new[] { "NVIDIA GPU（CUDA）", "AMD / Intel GPU（DirectML）", "CPU" });
        primary.SetBounds(336, 183, 144, 36);
        primary.BackColor = Color.FromArgb(0, 113, 94);
        primary.ForeColor = Color.White;
        primary.FlatStyle = FlatStyle.Flat;
        primary.FlatAppearance.BorderSize = 0;
        cancel.SetBounds(228, 183, 98, 36);
        logs.Location = new Point(24, 191);
        logs.LinkColor = primary.BackColor;
        Controls.AddRange(new Control[] { heading, detail, progress, profile, logs, cancel, primary });

        logPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                               "Mozarie", "launcher-" + DateTime.Now.ToString("yyyyMMdd-HHmmss-fff") + ".log");
        logs.LinkClicked += (s, e) => Process.Start("notepad.exe", "\"" + logPath + "\"");
        cancel.Click += (s, e) => Close();
        primary.Click += (s, e) => {
            if (selection == null) StartApp();
            else CompleteChoice(profiles[profile.SelectedIndex]);
        };
        FormClosing += (s, e) => {
            if (!busy || e.CloseReason != CloseReason.UserClosing) return;
            e.Cancel = true;
            if (selection != null) CompleteChoice(null);
        };
        Shown += (s, e) => StartApp();
    }

    private void Progress(string message)
    {
        heading.Text = "Mozarie";
        detail.Text = message;
        profile.Visible = primary.Visible = cancel.Visible = false;
        progress.Visible = true;
        Show();
    }

    private void CompleteChoice(string value)
    {
        var pending = selection;
        selection = null;
        primary.Enabled = false;
        pending.SetResult(value);
    }

    private string Choose(string suggested, bool webOnly)
    {
        var pending = new TaskCompletionSource<string>();
        BeginInvoke(new Action(() => {
            selection = pending;
            heading.Text = "Mozarie のセットアップ";
            detail.Text = webOnly ? "画面の表示に必要な Microsoft Edge WebView2 をダウンロードしてインストールします。"
                : "実行方法を選んでください。必要に応じて Python と WebView2 もインストールします。数 GB のダウンロードが発生する場合があります。";
            profile.SelectedIndex = Array.IndexOf(profiles, suggested);
            profile.Visible = !webOnly;
            progress.Visible = false;
            primary.Text = "セットアップ開始";
            primary.Enabled = primary.Visible = cancel.Visible = true;
        }));
        return pending.Task.Result;
    }

    private async void StartApp()
    {
        busy = true;
        Progress("実行環境を確認しています…");
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(logPath));
            using (var file = new StreamWriter(logPath, true, Encoding.UTF8) { AutoFlush = true })
            {
                var writer = TextWriter.Synchronized(file);
                Bootstrap app = null;
                app = new Bootstrap(AppDomain.CurrentDomain.BaseDirectory,
                    message => BeginInvoke(new Action(() => Progress(message))), writer.WriteLine,
                    suggested => Choose(suggested, app.WebOnly), () => BeginInvoke(new Action(Hide)));
                try { await Task.Run(() => app.Run()); }
                catch (Exception error) { writer.WriteLine(error); throw; }
            }
            busy = false;
            Close();
        }
        catch (Exception error)
        {
            busy = false;
            heading.Text = "処理を完了できませんでした";
            detail.Text = error.Message;
            progress.Visible = profile.Visible = false;
            primary.Text = "もう一度試す";
            primary.Enabled = primary.Visible = cancel.Visible = true;
            logs.Enabled = File.Exists(logPath);
            Show();
        }
    }
}
