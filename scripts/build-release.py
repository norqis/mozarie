"""Build the legacy-compatible update ZIP and optionally the Windows download."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PREFIX = "mozarie-release/"


def build_launcher(source_root: Path, output: Path) -> None:
    compiler = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    subprocess.run([
        str(compiler), "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/codepage:65001",
        r"/win32icon:static\favicon.ico", f"/out:{output.resolve()}",
        "/reference:System.dll,System.Core.dll,System.Drawing.dll,System.Windows.Forms.dll,"
        "System.Management.dll,System.Web.Extensions.dll",
        r"mozarie\launcher.cs",
    ], cwd=source_root, check=True)


def build_release(commit: str, output: Path, windows_output: Path | None = None) -> None:
    output = output.resolve()
    if windows_output and windows_output.resolve() == output:
        raise ValueError("Use distinct paths for the Windows download and the update ZIP")
    with tempfile.TemporaryDirectory(prefix="mozarie-package-", dir=output.parent) as directory:
        workspace = Path(directory)
        archive = workspace / "mozarie.zip"
        subprocess.run(["git", "archive", "--format=zip", f"--prefix={PREFIX}",
                        "--output", str(archive), commit], cwd=ROOT, check=True)
        if windows_output:
            launcher = workspace / "Mozarie.exe"
            with zipfile.ZipFile(archive) as bundle:
                for name in ("mozarie/launcher.cs", "static/favicon.ico"):
                    bundle.extract(PREFIX + name, workspace)
            build_launcher(workspace / PREFIX, launcher)
            windows_archive = workspace / "mozarie-windows.zip"
            shutil.copyfile(archive, windows_archive)
            # Installed updaters accept new files inside mozarie/ only.
            with zipfile.ZipFile(archive, "a", zipfile.ZIP_DEFLATED) as bundle:
                bundle.write(launcher, PREFIX + "mozarie/Mozarie.exe")
            with zipfile.ZipFile(windows_archive, "a", zipfile.ZIP_DEFLATED) as bundle:
                bundle.write(launcher, PREFIX + "Mozarie.exe")
        if sys.platform == "win32":
            sys.path.insert(0, str(ROOT))
            import updater
            updater.extract_archive(archive, workspace / "extracted")
        if windows_output:
            windows_archive.replace(windows_output)
        archive.replace(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("commit")
    parser.add_argument("output", type=Path)
    parser.add_argument("--windows-output", type=Path)
    args = parser.parse_args()
    build_release(args.commit, args.output, args.windows_output)
