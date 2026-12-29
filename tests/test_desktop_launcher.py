"""Windows UI launch contracts with isolated SDK, compiler and browser boundaries."""

from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler
import hashlib
import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import zipfile

from mozarie import desktop
import server


class ManagedDesktopTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.handoff = self.root / "handoff"
        self.handoff.touch()
        self.enterContext(patch.dict(os.environ, MOZARIE_BROWSER="1", MOZARIE_DESKTOP_HANDOFF=str(self.handoff)))
        self.enterContext(patch.object(server, "APP_DIR", self.root))
        self.enterContext(patch("sys.argv", ["server.py"]))
        self.browser = self.enterContext(patch("server._schedule_browser_open"))
        self.stdout = self.enterContext(patch("sys.stdout", new_callable=io.StringIO))

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                if self.path == "/update":
                    self.server.mozarie_update_requested = True
                    self.server.shutdown()

        self.http = self.enterContext(server.ThreadingHTTPServer(("127.0.0.1", 0), Handler))
        self.enterContext(patch("server.ThreadingHTTPServer", return_value=self.http))
        self.state = Mock(settings={"general": {"port": self.http.server_port, "open_browser": False}},
                          cache_dir=self.root / "cache")
        self.enterContext(patch("mozarie.state.STATE_STARTUP_ERROR", None))
        self.enterContext(patch("mozarie.state.STATE", self.state))

    def run_host(self, code):
        # Real pipes and loopback HTTP, replacing only the interactive WebView executable.
        def command(url):
            return [sys.executable, "-c", code, url, str(self.root)]
        with patch.object(desktop, "_host_command", command):
            server.main()

    ready = """
import sys, urllib.request
from pathlib import Path
with urllib.request.urlopen(sys.argv[1], timeout=5) as response:
    assert response.status == 200
print('MOZARIE_DESKTOP_READY', flush=True)
"""

    def test_saved_browser_preferences_do_not_disable_managed_window(self):
        self.run_host(self.ready)
        self.assertEqual(self.stdout.getvalue().splitlines(), ["MOZARIE_DESKTOP_READY"])
        self.browser.assert_not_called()
        self.assertEqual(self.http.fileno(), -1)
        self.state.shutdown.assert_called_once()
        self.assertEqual(self.handoff.read_bytes(), b"")

    def test_failed_navigation_never_announces_ready_or_opens_browser(self):
        with self.assertRaisesRegex(RuntimeError, "WebView2"):
            self.run_host("raise SystemExit(1)")
        self.assertEqual(self.stdout.getvalue(), "")
        self.browser.assert_not_called()
        self.state.shutdown.assert_called_once()
        with server.MaintenanceLock(self.root):
            self.assertEqual(self.http.fileno(), -1)

    def test_update_closes_window_then_hands_prepared_paths_to_launcher(self):
        self.http.mozarie_update_workspace = self.root / "更新 workspace"
        self.http.mozarie_update_source = self.http.mozarie_update_workspace / "本体"
        self.http.mozarie_update_source.mkdir(parents=True)
        with self.assertRaises(SystemExit) as result:
            self.run_host(self.ready + """
with urllib.request.urlopen(sys.argv[1] + '/update', timeout=5) as response:
    assert response.status == 200
assert sys.stdin.readline() == ''
assert (Path(sys.argv[2]) / 'handoff').read_bytes() == b''
(Path(sys.argv[2]) / 'closed').touch()
""")
        self.assertEqual(result.exception.code, 10)
        self.assertTrue((self.root / "closed").exists())
        self.state.shutdown.assert_called_once()
        with server.MaintenanceLock(self.root):
            self.assertEqual(self.handoff.read_text(encoding="utf-8").splitlines(),
                             [str(self.http.mozarie_update_source), str(self.http.mozarie_update_workspace)])


class DesktopLauncherTests(unittest.TestCase):
    url = "http://127.0.0.1:9123"

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, MOZARIE_BROWSER="", LOCALAPPDATA=str(self.root), SystemRoot=str(self.root)))
        self.enterContext(patch("sys.platform", "win32"))
        self.http_server = Mock(mozarie_update_requested=False)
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

        def compile_or_launch(command, *, cwd, check, creationflags=None):
            self.assertTrue(check)
            if command[0] == self.compiler:
                self.assertEqual(creationflags, getattr(subprocess, "CREATE_NO_WINDOW", 0))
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
        server._open_ui(self.url, self.http_server)
        server._open_ui(self.url, self.http_server)
        self.download.assert_called_once()
        self.assertEqual(self.run.call_count, 3)
        self.browser.assert_not_called()

        first_exe = self.run.call_args.args[0][0]
        icon.write_bytes(b"updated icon")
        server._open_ui(self.url, self.http_server)
        self.assertNotEqual(self.run.call_args.args[0][0], first_exe)
        self.assertEqual(self.download.call_count, 2)
        self.browser.assert_not_called()

        self.assertEqual(self.http_server.shutdown.call_count, 3)
        self.http_server.shutdown.reset_mock()
        self.run.side_effect = subprocess.CalledProcessError(1, "Mozarie.exe")
        with self.assertLogs(server.LOGGER, "WARNING"):
            server._open_ui(self.url, self.http_server)
        self.browser.assert_called_once_with(self.url)
        self.http_server.shutdown.assert_not_called()

    def test_window_close_releases_server_and_maintenance_lock_for_restart(self):
        self.enterContext(patch.object(server, "APP_DIR", self.root))
        self.enterContext(patch("sys.argv", ["server.py"]))
        self.enterContext(patch("mozarie.state.STATE_STARTUP_ERROR", None))
        launch = self.enterContext(patch.object(desktop, "launch"))
        with ThreadPoolExecutor(max_workers=1) as worker:
            for _ in range(2):
                http = server.ThreadingHTTPServer(("127.0.0.1", 0), Mock())
                state = Mock(settings={"general": {"port": http.server_port, "open_browser": True}},
                             cache_dir=self.root / "cache")
                with http, patch("mozarie.state.STATE", state), patch.object(server, "ThreadingHTTPServer", return_value=http):
                    finished = worker.submit(server.main)
                    try:
                        finished.result(timeout=5)
                    except TimeoutError:
                        http.shutdown()
                        raise
                    self.assertEqual(http.fileno(), -1)
                launch.assert_called_once_with(f"http://127.0.0.1:{http.server_port}")
                launch.reset_mock()
                state.begin_shutdown.assert_called_once_with()
                state.shutdown.assert_called_once_with()
        with server.MaintenanceLock(self.root):
            self.browser.assert_not_called()

    def test_window_close_during_update_leaves_shutdown_to_updater(self):
        self.http_server.mozarie_update_requested = True
        with patch.object(desktop, "launch") as launch:
            server._open_ui(self.url, self.http_server)
        launch.assert_called_once_with(self.url)
        self.http_server.shutdown.assert_not_called()
        self.browser.assert_not_called()

    def test_browser_option_bypasses_native_launch(self):
        with patch.dict(os.environ, MOZARIE_BROWSER="1"):
            server._open_ui(self.url, self.http_server)
        self.browser.assert_called_once_with(self.url)
        self.http_server.shutdown.assert_not_called()
        self.download.assert_not_called()
        self.run.assert_not_called()

    def test_unverified_package_never_runs(self):
        self.download.return_value = io.BytesIO(b"invalid")
        with self.assertLogs(server.LOGGER, "WARNING"):
            server._open_ui(self.url, self.http_server)
        self.run.assert_not_called()
        self.browser.assert_called_once_with(self.url)
        self.http_server.shutdown.assert_not_called()
        self.assertEqual(list((self.root / "Mozarie/desktop").iterdir()), [])

    def test_missing_compiler_opens_browser_without_download(self):
        self.compiler.unlink()
        with self.assertLogs(server.LOGGER, "WARNING"):
            server._open_ui(self.url, self.http_server)
        self.download.assert_not_called()
        self.browser.assert_called_once_with(self.url)
        self.http_server.shutdown.assert_not_called()
