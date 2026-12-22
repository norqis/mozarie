"""Windows UI launch contracts with isolated SDK, compiler and browser boundaries."""

import hashlib
import io
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from mozarie import desktop
import server


class DesktopLauncherTests(unittest.TestCase):
    url = "http://127.0.0.1:9123"

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, MOZARIE_BROWSER="", LOCALAPPDATA=str(self.root), SystemRoot=str(self.root)))
        self.enterContext(patch("sys.platform", "win32"))
        self.browser = self.enterContext(patch("webbrowser.open", return_value=True))
        self.download = self.enterContext(patch("urllib.request.urlopen"))
        self.run = self.enterContext(patch("subprocess.run"))
        self.compiler = self.root / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
        self.compiler.parent.mkdir(parents=True)
        self.compiler.touch()

    def test_native_window_reuses_verified_build_and_falls_back_on_runtime_error(self):
        package = io.BytesIO()
        with zipfile.ZipFile(package, "w") as sdk:
            sdk.writestr("lib/net462/Microsoft.Web.WebView2.Core.dll", b"core")
            sdk.writestr("lib/net462/Microsoft.Web.WebView2.WinForms.dll", b"forms")
            sdk.writestr("runtimes/win-x64/native/WebView2Loader.dll", b"loader")
            sdk.writestr("../extra.dll", b"extra")
        self.download.side_effect = lambda *args, **kwargs: io.BytesIO(package.getvalue())
        icon = self.root / "favicon.ico"
        icon.write_bytes((Path(__file__).parents[1] / "static/favicon.ico").read_bytes())
        self.enterContext(patch.object(desktop, "_ICON", icon))
        self.enterContext(patch.object(desktop, "_SHA256", hashlib.sha256(package.getvalue()).hexdigest()))

        def compile_or_launch(command, *, cwd, check):
            self.assertTrue(check)
            if command[0] == self.compiler:
                self.assertIn("/platform:x64", command)
                self.assertIn("/out:Mozarie.exe", command)
                self.assertIn("/win32icon:" + str(icon), command)
                (cwd / "Mozarie.exe").touch()
            else:
                self.assertEqual(command, [cwd / "Mozarie.exe", self.url, self.root / "Mozarie/WebView2"])
                self.assertTrue(command[0].is_file())
                self.assertEqual((cwd / "WebView2Loader.dll").read_bytes(), b"loader")
                self.assertEqual(len(list(cwd.iterdir())), 4)

        self.run.side_effect = compile_or_launch
        server._open_ui(self.url)
        server._open_ui(self.url)
        self.download.assert_called_once()
        self.assertEqual(self.run.call_count, 3)
        self.browser.assert_not_called()

        first_exe = self.run.call_args.args[0][0]
        icon.write_bytes(b"updated icon")
        server._open_ui(self.url)
        self.assertNotEqual(self.run.call_args.args[0][0], first_exe)
        self.assertEqual(self.download.call_count, 2)
        self.browser.assert_not_called()

        self.run.side_effect = subprocess.CalledProcessError(1, "Mozarie.exe")
        with self.assertLogs(server.LOGGER, "WARNING"):
            server._open_ui(self.url)
        self.browser.assert_called_once_with(self.url)

    def test_browser_option_bypasses_native_launch(self):
        with patch.dict(os.environ, MOZARIE_BROWSER="1"):
            server._open_ui(self.url)
        self.browser.assert_called_once_with(self.url)
        self.download.assert_not_called()
        self.run.assert_not_called()

    def test_unverified_package_never_runs(self):
        self.download.return_value = io.BytesIO(b"invalid")
        with self.assertLogs(server.LOGGER, "WARNING"):
            server._open_ui(self.url)
        self.run.assert_not_called()
        self.browser.assert_called_once_with(self.url)
        self.assertEqual(list((self.root / "Mozarie/desktop").iterdir()), [])

    def test_missing_compiler_opens_browser_without_download(self):
        self.compiler.unlink()
        with self.assertLogs(server.LOGGER, "WARNING"):
            server._open_ui(self.url)
        self.download.assert_not_called()
        self.browser.assert_called_once_with(self.url)
