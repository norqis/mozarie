"""Compile and run the Windows launcher with isolated child process endpoints."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import venv


ROOT = Path(__file__).resolve().parents[2]
COMPILER = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"

# These run under the actual Python interpreter selected and started by Bootstrap.
COMMON = """
import os
from pathlib import Path
import sys

def record(message):
    with Path('calls').open('a', encoding='utf-8') as file:
        print(message, file=file)
"""
PREFLIGHT = """
record(' '.join(sys.argv[1:]))
sys.exit(int(Path('broken').exists()))
"""
UPDATER = """
env = os.environ
if sys.argv[1:] == ['--run-setup-locked']:
    import venv
    profile = env['MOZARIE_RUNTIME']
    record('setup ' + profile + ' ' + env['MOZARIE_BOOTSTRAP_PYTHON'])
    if Path('fail-setup').exists():
        print('準備失敗', file=sys.stderr)
        sys.exit(1)
    venv.create('.venv', with_pip=False)
    Path('.venv/.mozarie-ready').touch()
    Path('.venv/.mozarie-runtime.json').write_text('{"schema":1,"profile":"%s"}' % profile)
    Path('broken').unlink(missing_ok=True)
else:
    record('update ' + env['MOZARIE_UPDATE_PARENT_PID'] + ' ' +
           env['MOZARIE_UPDATE_SOURCE'] + ' ' + env['MOZARIE_UPDATE_WORKSPACE'])
    sys.exit(1 if Path('fail-update').exists() else 10)
"""
SERVER = """
record(f'server {os.getpid()} {os.getppid()}')
handoff = Path(os.environ['MOZARIE_DESKTOP_HANDOFF'])
record(str(handoff))
print('MOZARIE_DESKTOP_READY extra')
if Path('fail-server').exists():
    sys.exit(1)
print('MOZARIE_DESKTOP_READY')
if Path('update').exists():
    Path('update').unlink()
    handoff.write_text(str(Path('更新 元').resolve()) + '\\n' + str(Path('作業 先').resolve()), encoding='utf-8')
    sys.exit(10)
"""


class WindowsLauncherTests(unittest.TestCase):
    preflight = "preflight cpu --venv .venv --require-installed"

    @classmethod
    def setUpClass(cls):
        directory = Path(cls.enterClassContext(tempfile.TemporaryDirectory()))
        cls.exe = directory / "Harness.exe"
        subprocess.run([
            COMPILER, "/nologo", "/platform:x64", "/main:LauncherHarness", "/codepage:65001",
            "/reference:System.Management.dll,System.Web.Extensions.dll,System.Windows.Forms.dll,System.Drawing.dll",
            f"/out:{cls.exe}", ROOT / "mozarie/launcher.cs", Path(__file__).with_name("LauncherHarness.cs"),
        ], check=True, cwd=directory)

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve() / "一時 テスト"
        (self.root / "mozarie").mkdir(parents=True)
        (self.root / "mozarie/__init__.py").touch()
        for name, code in [("mozarie/runtime_profile.py", PREFLIGHT), ("updater.py", UPDATER), ("server.py", SERVER)]:
            (self.root / name).write_text(COMMON + code, encoding="utf-8")

    def installed(self):
        env = self.root / ".venv"
        venv.create(env, with_pip=False)
        (env / ".mozarie-ready").touch()
        (env / ".mozarie-runtime.json").write_text('{"schema":1,"profile":"cpu"}')

    def launch(self, choice="cpu", expected=0, **environment):
        calls = self.root / "calls"
        calls.unlink(missing_ok=True)
        env = {k: v for k, v in os.environ.items() if not k.startswith("MOZARIE_")}
        result = subprocess.run(
            [self.exe, sys.executable, choice], cwd=self.root, timeout=30, capture_output=True,
            text=True, encoding="utf-8", creationflags=subprocess.CREATE_NO_WINDOW,
            env={**env, **environment, "TEMP": str(self.root), "TMP": str(self.root), "LOCALAPPDATA": str(self.root)},
        )
        self.assertEqual(result.returncode, expected, result.stderr)
        self.calls = calls.read_text(encoding="utf-8").splitlines() if calls.exists() else []
        return result.stdout.splitlines()

    def test_explicit_python_starts_without_creating_a_venv(self):
        self.assertEqual(self.launch(MOZARIE_PYTHON=sys.executable, MOZARIE_RUNTIME="cpu"), ["ready"])
        self.assertEqual(self.calls[0], self.preflight)
        self.assertRegex(self.calls[1], r"^server \d+ \d+$")
        self.assertFalse((self.root / ".venv").exists())

    def test_missing_or_invalid_markers_offer_setup_before_server_start(self):
        self.installed()
        profile = self.root / ".venv/.mozarie-runtime.json"
        (self.root / ".venv/.mozarie-ready").unlink()
        self.assertEqual(self.launch("cancel"), ["choose cpu"])
        self.assertEqual(self.calls, [])
        (self.root / ".venv/.mozarie-ready").touch()
        profile.unlink()
        self.assertEqual(self.launch("cancel"), ["choose directml"])
        self.assertEqual(self.calls, [])
        profile.write_text("{not-json")
        self.assertEqual(self.launch("cancel"), ["choose directml"])
        self.assertEqual(self.calls, [])

    def test_first_run_requires_consent_then_installs_selected_profile_and_starts(self):
        (self.root / "python-missing").touch()
        (self.root / "webview-missing").touch()
        self.assertEqual(self.launch("cancel"), ["choose directml"])
        self.assertEqual(self.calls, [])
        events = self.launch("cpu")
        self.assertEqual(events[0], "choose directml")
        self.assertCountEqual(events[1:-1], ["install python", "install webview"])
        self.assertEqual(events[-1], "ready")
        self.assertEqual(self.calls[:2], [f"setup cpu {sys.executable}", self.preflight])
        self.assertRegex(self.calls[2], r"^server \d+ \d+$")

    def test_failed_setup_stops_before_server_and_allows_retry(self):
        flag = self.root / "fail-setup"
        flag.touch()
        self.assertEqual(self.launch(expected=1), ["choose directml"])
        self.assertEqual(self.calls, [f"setup cpu {sys.executable}"])
        flag.unlink()
        self.assertEqual(self.launch(), ["choose directml", "ready"])

    def test_broken_runtime_repaired_before_start(self):
        self.installed()
        (self.root / "broken").touch()
        self.assertEqual(self.launch(), ["choose cpu", "ready"])
        self.assertEqual(self.calls[:3], [self.preflight, f"setup cpu {sys.executable}", self.preflight])

    def test_missing_webview_only_does_not_rebuild_python(self):
        self.installed()
        (self.root / "webview-missing").touch()
        self.assertEqual(self.launch(), ["choose cpu", "install webview", "ready"])
        self.assertEqual(self.calls[0], self.preflight)
        self.assertRegex(self.calls[1], r"^server \d+ \d+$")

    def test_server_error_does_not_signal_ready(self):
        self.installed()
        (self.root / "fail-server").touch()
        self.assertEqual(self.launch(expected=1), [])
        self.assertEqual(self.calls[0], self.preflight)
        self.assertFalse(Path(self.calls[2]).exists())

    def test_update_handoff_restarts_once_only_on_success(self):
        self.installed()
        failure = self.root / "fail-update"
        for failed in (True, False):
            with self.subTest(failed=failed):
                (self.root / "update").touch()
                if failed:
                    failure.touch()
                else:
                    failure.unlink()
                self.assertEqual(self.launch(expected=int(failed)), ["ready"] if failed else ["ready", "ready"])
                self.assertEqual(len(self.calls), 4 if failed else 7)
                first, server, handoff, update = self.calls[:4]
                self.assertEqual(first, self.preflight)
                self.assertFalse(Path(handoff).exists())
                # Windows venv may start Python via an executable redirector.
                pid = update.split()[1]
                self.assertIn(pid, server.split()[1:])
                self.assertEqual(update, f"update {pid} {self.root / '更新 元'} {self.root / '作業 先'}")
                if not failed:
                    self.assertEqual(self.calls[4], self.preflight)
                    self.assertRegex(self.calls[5], r"^server \d+ \d+$")
                    self.assertNotEqual(self.calls[6], handoff)
                    self.assertFalse(Path(self.calls[6]).exists())
