"""Build and run the Windows WebView2 window outside the installation tree."""

from __future__ import annotations

import hashlib
import io
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import urllib.request
import zipfile

_SOURCE = Path(__file__).with_name("desktop_host.cs")
_ICON = _SOURCE.parents[1] / "static" / "favicon.ico"
_VERSION = "1.0.4402.50"
_URL = f"https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{_VERSION}/microsoft.web.webview2.{_VERSION}.nupkg"
_SHA256 = "ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b"
_MANAGED = ("Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll")
_LOADER = "runtimes/win-x64/native/WebView2Loader.dll"


def _download_sdk(directory: Path) -> None:
    with urllib.request.urlopen(_URL, timeout=15) as response:
        package = response.read()
    if hashlib.sha256(package).hexdigest() != _SHA256:
        raise ValueError("WebView2 SDK SHA-256 mismatch")
    with zipfile.ZipFile(io.BytesIO(package)) as archive:
        for name in _MANAGED:
            (directory / name).write_bytes(archive.read("lib/net462/" + name))
        (directory / "WebView2Loader.dll").write_bytes(archive.read(_LOADER))


def build_host(cache: Path) -> Path:
    """Publish a complete build atomically, reusing it on subsequent starts."""
    key = hashlib.sha256(_SOURCE.read_bytes() + _ICON.read_bytes() + _SHA256.encode()).hexdigest()[:16]
    directory = cache / key
    exe = directory / "Mozarie.exe"
    if exe.is_file():
        return exe

    compiler = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    if not compiler.is_file():
        raise FileNotFoundError(compiler)
    cache.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache) as temporary:
        stage = Path(temporary) / "build"
        stage.mkdir()
        _download_sdk(stage)
        subprocess.run([
            compiler, "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/codepage:65001",
            "/reference:System.Web.Extensions.dll", "/reference:System.Drawing.dll",
            "/reference:System.Windows.Forms.dll", *("/reference:" + name for name in _MANAGED),
            "/win32icon:" + str(_ICON), "/out:" + exe.name, _SOURCE,
        ], cwd=stage, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        stage.rename(directory)
    return exe


def _host_command(url: str) -> list[Path | str]:
    root = Path(os.environ["LOCALAPPDATA"]) / "Mozarie"
    exe = build_host(root / "desktop")
    return [exe, url, root / "WebView2"]


def launch(url: str) -> None:
    command = _host_command(url)
    subprocess.run(command, cwd=Path(command[0]).parent, check=True)


def serve_desktop(url: str, server) -> None:
    """The first side to finish closes the other before the maintenance lock is released."""
    command = _host_command(url)
    with subprocess.Popen(command, cwd=Path(command[0]).parent, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE) as host:
        def serve():
            try:
                server.serve_forever()
            finally:
                # Update requested. EOF asks the form to close on its UI thread.
                host.stdin.close()

        worker = threading.Thread(target=serve)
        worker.start()
        try:
            if host.stdout.readline().strip() != b"MOZARIE_DESKTOP_READY":
                raise RuntimeError("WebView2 の起動に失敗しました。")
            print("MOZARIE_DESKTOP_READY", flush=True)
            if host.wait() != 0:
                raise RuntimeError("WebView2 が異常終了しました。")
        finally:
            server.shutdown()
            worker.join()
