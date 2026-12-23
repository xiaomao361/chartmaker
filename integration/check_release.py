"""Check the two Python distributions and run the installed CLI outside the tree."""

import argparse
from email.parser import BytesParser
from pathlib import Path
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory
import venv
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def check(directory, tag):
    version = subprocess.check_output(
        [sys.executable, "-m", "chartmaker", "--version"], cwd=ROOT, text=True
    ).strip().removeprefix("chartmaker ")
    if tag is not None and tag != f"refs/tags/v{version}":
        raise SystemExit(f"Publish from refs/tags/v{version}, got {tag!r}")
    name = f"chartmaker-{version}"
    wheel = directory / f"{name}-py3-none-any.whl"
    source = directory / f"{name}.tar.gz"
    if set(directory.iterdir()) != {wheel, source}:
        raise SystemExit(f"Expected only {wheel.name} and {source.name} in {directory}")

    with tarfile.open(source) as archive:
        for path in ("README.md", "PYPI.md", "CHANGELOG.md", "LICENSE", "pyproject.toml"):
            if archive.extractfile(f"{name}/{path}").read() != (ROOT / path).read_bytes():
                raise SystemExit(f"Source distribution differs from {path}")
    with zipfile.ZipFile(wheel) as archive:
        metadata = BytesParser().parsebytes(archive.read(f"{name}.dist-info/METADATA"))
        if (metadata["Name"], metadata["Version"]) != ("chartmaker", version):
            raise SystemExit("Wheel name or version does not match the CLI")
        if set(metadata.get_all("Provides-Extra", [])) != {"fastapi", "streamlit"}:
            raise SystemExit("Missing or unexpected optional dependencies")
        for path in ("web/boot.js", "web/engine.js", "web/index.html", "web/reader.css",
                     "web/reader.js", "demo/A.json", "demo/B.json", "demo/C.json",
                     "assets/project.json", "assets/rule.json", "assets/AGENTS.fragment.md"):
            archive.getinfo(f"chartmaker/{path}")
        archive.getinfo(f"{name}.dist-info/licenses/LICENSE")

    with TemporaryDirectory() as scratch:
        work = Path(scratch)
        venv.create(work / "env", with_pip=True)
        binaries = work / "env/bin"
        subprocess.run([binaries / "python", "-I", "-m", "pip", "install", "--no-index",
                        "--no-deps", wheel], check=True, cwd=work)
        cli = binaries / "chartmaker"
        if subprocess.check_output([cli, "--version"], cwd=work, text=True).strip() != f"chartmaker {version}":
            raise SystemExit("Installed version differs from source")
        if subprocess.check_output([cli, "demo"], cwd=work) != (ROOT / "examples/library/report.md").read_bytes():
            raise SystemExit("Installed demo differs from the example report")
    print(f"Verified {source.name}, {wheel.name} and the installed CLI")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--ref", help="Require this Git ref to match the release version")
    args = parser.parse_args()
    check(args.directory.resolve(), args.ref)
