using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class DesktopHost : Form
{
    readonly Uri start;
    readonly string profile;
    readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };

    [STAThread]
    static int Main(string[] args)
    {
        Uri url;
        if (args.Length != 2 || !Uri.TryCreate(args[0], UriKind.Absolute, out url)
            || url.Scheme != "http" || url.Host != "127.0.0.1" || url.UserInfo != "")
            return 1;

        Application.EnableVisualStyles();
        using (var host = new DesktopHost(url, args[1]))
            Application.Run(host);
        return Environment.ExitCode;
    }

    public DesktopHost(Uri url, string userDataFolder)
    {
        start = url;
        profile = userDataFolder;
        Text = "Mozarie";
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(typeof(DesktopHost).Assembly.Location);
        Width = 1440;
        Height = 950;
        Controls.Add(view);
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            await view.EnsureCoreWebView2Async(environment);
            var core = view.CoreWebView2;
            core.NavigationStarting += (sender, nav) => {
                if (Trusted(nav.Uri)) return;
                nav.Cancel = true;
                if (nav.IsUserInitiated) OpenBrowser(nav.Uri);
            };
            core.NewWindowRequested += (sender, request) => {
                request.Handled = true;
                if (request.IsUserInitiated) OpenBrowser(request.Uri);
            };
            core.WebMessageReceived += OnMessage;
            bool managed = !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("MOZARIE_DESKTOP_HANDOFF"));
            if (managed) core.NavigationCompleted += OnStartupCompleted;
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                "if (window === top && location.origin === '" + start.GetLeftPart(UriPartial.Authority)
                + "') { window.__mozarieNativeDrop = true;"
                + (managed ? " window.__mozarieDesktopLauncher = true;" : "") + " }");
            core.Navigate(start.AbsoluteUri);
            if (managed)
            {
                await Task.Run(() => Console.ReadLine());
                if (!IsDisposed) Close();
            }
        }
        catch (Exception error)
        {
            if (IsDisposed) return;
            Console.Error.WriteLine(error);
            Environment.ExitCode = 1;
            Close();
        }
    }

    void OnStartupCompleted(object sender, CoreWebView2NavigationCompletedEventArgs args)
    {
        view.CoreWebView2.NavigationCompleted -= OnStartupCompleted;
        if (!args.IsSuccess || args.HttpStatusCode >= 400)
        {
            Environment.ExitCode = 1;
            BeginInvoke(new Action(Close));
            return;
        }
        Console.WriteLine("MOZARIE_DESKTOP_READY");
    }

    bool Trusted(string source)
    {
        Uri uri;
        return Uri.TryCreate(source, UriKind.Absolute, out uri)
            && uri.Scheme == start.Scheme && uri.Host == start.Host
            && uri.Port == start.Port && uri.UserInfo == "";
    }

    static void OpenBrowser(string target)
    {
        Uri uri;
        if (!Uri.TryCreate(target, UriKind.Absolute, out uri)
            || (uri.Scheme != "https" && uri.Scheme != "http")) return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (Win32Exception) { /* No browser registered. */ }
    }

    static string ImageParent(CoreWebView2WebMessageReceivedEventArgs args)
    {
        // Only the browser can supply a native path. DOM File.name is untrusted.
        var objects = args.AdditionalObjects;
        if (objects == null || objects.Count != 1) return null;
        var file = objects[0] as CoreWebView2File;
        if (file == null) return null;
        string path = file.Path;
        if (!Path.IsPathRooted(path) || !File.Exists(path)) return null;
        switch (Path.GetExtension(path).ToLowerInvariant())
        {
            case ".png": case ".jpg": case ".jpeg": case ".webp":
                return Path.GetDirectoryName(path);
            default:
                return null;
        }
    }

    void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        var core = view.CoreWebView2;
        if (!Trusted(args.Source) || !Trusted(core.Source)) return;
        var serializer = new JavaScriptSerializer();
        Dictionary<string, object> message;
        try { message = serializer.DeserializeObject(args.WebMessageAsJson) as Dictionary<string, object>; }
        catch (ArgumentException) { return; }
        catch (InvalidOperationException) { return; }
        object type, id;
        Guid uuid;
        if (message == null || !message.TryGetValue("type", out type) || type as string != "mozarie-drop"
            || !message.TryGetValue("id", out id) || !Guid.TryParseExact(id as string, "D", out uuid))
            return;

        string reply = serializer.Serialize(new { type, id });
        try
        {
            string parent = ImageParent(args);
            if (parent != null)
            {
                var handle = core.Environment.CreateWebFileSystemDirectoryHandle(
                    parent, CoreWebView2FileSystemHandlePermission.ReadWrite);
                if (Trusted(core.Source))
                    core.PostWebMessageAsJson(reply, new List<object> { handle });
                return;
            }
        }
        catch (Exception) { /* Unsupported runtime or inaccessible file: use ordinary drop. */ }
        if (Trusted(core.Source)) core.PostWebMessageAsJson(reply);
    }
}
