"""Transport-neutral, data-only reader protocol and allowlisted static assets."""

from importlib.resources import files
import json
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from .bundle import validate_bundle
from .schema import RuleError


ASSETS = ("index.html", "reader.css", "engine.js", "reader.js", "boot.js")


def asset(name):
    """Read one immutable UI file. No host path or bundle can be resolved here."""
    if name not in ASSETS:
        raise ValueError("未知阅读器资源")
    return files("chartmaker").joinpath("web", name).read_bytes()


def export_assets(path):
    """Build a deterministic frontend-only archive without overwriting any file."""
    with ZipFile(path, "x") as archive:
        for name in ASSETS:
            archive.writestr(ZipInfo(name), asset(name), compress_type=ZIP_DEFLATED)


def payload(bundle, *, developer=False):
    return {"protocol": 1, "bundle": validate_bundle(bundle), "developer": developer is True}


def project_payload(root, *, developer=False):
    from .history import read_history

    return payload(read_history(root), developer=developer)


def workspace_payload(root):
    """For an already authorized developer request only. Never expose audit data."""
    from .gate import verify
    from .history import read_history

    report = verify(root, mode="warn")
    if report["status"] not in ("passed", "needs_review"):
        raise RuleError("工作区无法核对或没有可检查规则")
    snapshot = read_history(root, preview=True)["working"]
    pending = [{"rule": row["rule"], "changes": len(row["changes"])}
               for row in report["rules"] if row["technical"] == "needs_review"]
    return {"snapshot": snapshot, "review": {
        "status": report["status"], "pending": pending, "gaps": len(report["gaps"])}}


def _script_data(data):
    # Encode for an HTML raw-text element, not an HTML attribute or executable JS.
    return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).translate({
        ord(c): f"\\u{ord(c):04x}" for c in "<>&\u2028\u2029"
    })


def _srcdoc(data):
    """Per-request document for a private iframe. Never part of the static archive."""
    html = asset("index.html").decode()
    css = asset("reader.css").decode()
    html = html.replace('<link rel="stylesheet" href="./reader.css">', f"<style>{css}</style>")
    for name in ("engine.js", "reader.js", "boot.js"):
        source = asset(name).decode()
        if "</script" in source.lower():
            raise ValueError("脚本不适合内联")
        html = html.replace(f'<script src="./{name}"></script>', f"<script>{source}</script>")
    # Last substitution: never run a string replacement on untrusted data.
    return html.replace("<!-- adapter -->",
                        '<script id="cm-payload" type="application/json">' + _script_data(data) + '</script>')


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="打包通用阅读器前端资源（不含项目数据）")
    parser.add_argument("archive", help="新建的 ZIP 文件")
    export_assets(parser.parse_args().archive)
