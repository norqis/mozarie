"""Windows-only integration test. Run python -m unittest tests.windows_drop_e2e."""
import os
from pathlib import Path
import socket
import subprocess
import time
import unittest

from PIL import Image

from mozarie import desktop
from tests import test_settings_import_regressions as fixtures

HARNESS = """
using System;
using System.Windows.Forms;
class HiddenHarness {
    [STAThread] static void Main(string[] args) {
        using (var form = new DesktopHost(new Uri(args[0]), args[1]))
        using (var timer = new Timer { Interval = 100 }) {
            using (var bitmap = form.Icon.ToBitmap())
                bitmap.Save("window.png", System.Drawing.Imaging.ImageFormat.Png);
            form.ShowInTaskbar = false;
            form.Opacity = 0;
            form.StartPosition = FormStartPosition.Manual;
            form.Left = -30000;
            timer.Tick += (sender, e) => { if (System.IO.File.Exists("stop")) form.Close(); };
            timer.Start();
            Application.Run(form);
        }
    }
}
"""


class WindowsDropTest(unittest.TestCase):
    def test_first_drop_format_change(self):
        fixture = fixtures.SettingsImportRegressionTests()
        fixture.setUp()
        self.addCleanup(fixture.tearDown)
        fixture.state.set_root(str(fixture.source))
        source = fixture.root / "画像 フォルダ" / "左右 258.jpg"
        source.parent.mkdir()
        with Image.new("RGB", (32, 24), "red") as image:
            image.paste("blue", (16, 0, 32, 24))
            image.save(source, quality=95)
        with Image.open(source) as image:
            expected = image.transpose(Image.Transpose.FLIP_LEFT_RIGHT).tobytes()

        directory = desktop.build_host(fixture.root / "host").parent
        (directory / "HiddenHarness.cs").write_text(HARNESS, encoding="utf-8")
        compiler = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
        subprocess.run([
            compiler, "/nologo", "/target:winexe", "/platform:x64", "/main:HiddenHarness",
            "/reference:System.Web.Extensions.dll", "/reference:System.Drawing.dll",
            "/reference:System.Windows.Forms.dll", *("/reference:" + name for name in desktop._MANAGED),
            "/win32icon:" + str(desktop._ICON), "/out:HiddenHarness.exe", desktop._SOURCE, "HiddenHarness.cs",
        ], cwd=directory, check=True)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        profile = fixture.root / "profile"
        flags = f"--remote-debugging-address=127.0.0.1 --remote-debugging-port={port}"
        with subprocess.Popen(
            [directory / "HiddenHarness.exe", fixture.origin, profile], cwd=directory,
            env={**os.environ, "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": flags,
                 "WEBVIEW2_USER_DATA_FOLDER": str(profile)},
        ) as host:
            try:
                subprocess.run(["node", Path(__file__).with_suffix(".cjs"), fixture.origin,
                                str(port), source], check=True, timeout=90)
            finally:
                (directory / "stop").touch()
                try:
                    host.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    host.kill()
                # WebView2 releases its profile asynchronously after the form closes.
                for _ in range(100):
                    try:
                        profile.rename(fixture.root / "closed-profile")
                        break
                    except FileNotFoundError:
                        break
                    except PermissionError:
                        time.sleep(0.1)
        with Image.open(directory / "window.png") as actual, Image.open(desktop._ICON) as icon:
            expected_icon = icon.ico.getimage(actual.size)
            self.assertEqual(actual.convert("RGBA").tobytes(), expected_icon.convert("RGBA").tobytes())
        self.assertEqual(list(source.parent.iterdir()), [source.with_suffix(".png")])
        with Image.open(source.with_suffix(".png")) as saved:
            self.assertEqual(saved.format, "PNG")
            self.assertEqual(saved.size, (32, 24))
            self.assertEqual(saved.convert("RGB").tobytes(), expected)


if __name__ == "__main__":
    unittest.main()
