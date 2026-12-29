// Exercise the same Bootstrap as the Windows app with external installers and UI replaced.
using System;
using System.IO;
using System.Text;

internal static class LauncherHarness
{
    static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        bool python = !File.Exists("python-missing");
        bool webview = !File.Exists("webview-missing");
        var app = new Bootstrap(Directory.GetCurrentDirectory(), Console.Error.WriteLine, Console.Error.WriteLine,
            suggested => {
                Console.WriteLine("choose " + suggested);
                return args[1] == "cancel" ? null : args[1];
            }, () => Console.WriteLine("ready"));
        app.DetectGpu = () => "directml";
        app.WebViewInstalled = () => webview;
        app.FindPython = profile => python ? args[0] : null;
        app.Install = dependency => {
            Console.WriteLine("install " + dependency);
            if (dependency == "python") python = true;
            else if (dependency == "webview") webview = true;
            else throw new ArgumentException(dependency);
        };
        try
        {
            app.Run();
            return 0;
        }
        catch (InvalidOperationException error)
        {
            Console.Error.WriteLine(error);
            return 1;
        }
    }
}
