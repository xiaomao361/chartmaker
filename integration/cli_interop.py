"""Exercise the installed Node CLI and Python CLI against the same synthetic project."""

import json
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "examples"
RULE = "library.loan.duration"


def run(prefix, args, code):
    proc = subprocess.run([*prefix, *map(str, args)], cwd=ROOT, capture_output=True,
                          encoding="utf-8", timeout=20)
    if proc.returncode != code:
        raise AssertionError(f"{args} expected {code}, got {proc.returncode}: {proc.stdout} {proc.stderr}")
    return json.loads(proc.stdout)


def check(consumer):
    node = [str(consumer / "node_modules/.bin/cm")]
    python = [sys.executable, "-m", "chartmaker"]
    host = consumer / "interop"
    shutil.copytree(EXAMPLES / "node_library", host)
    manifest = host / ".chartmaker/project.json"
    js = json.loads(manifest.read_text(encoding="utf-8"))

    def both(*args, code=0):
        data = run(node, args, code)
        reference = run(python, args, code)
        if json.dumps(data, sort_keys=True) != json.dumps(reference, sort_keys=True):
            raise AssertionError(f"{args}: different results\n{data}\n{reference}")
        return data

    # The same map, no live language-specific associations for this phase.
    manifest.write_text(json.dumps(dict(js, sources=[], external=[])), encoding="utf-8")
    both("map", host, "--json")
    both("review", host, "A.json", "unregistered.ts", "--json")
    both("eval", host / "A.json", "{}", code=1)
    warehouse = EXAMPLES / "warehouse/rules"
    both("eval", warehouse / "action.json", '{"state":"partial","elapsed":1.0}',
         "--related", warehouse / "structure.json", code=1)
    both("compare", host / "A.json", EXAMPLES / "library/C.json", "--json")
    verify = ["verify", host, "--mode", "strict", "--json"]
    first = both(*verify, code=1)["rules"][0]
    proof = ["--reason", "Synthetic review", "--revision", "A", "--file", "A.json", "--check", "golden cases"]
    run(python, ["record", host, "py", RULE, "add", *proof, "--bind", first["review_key"]], 0)
    reviewed = both(*verify)["rules"][0]
    run(node, ["confirm", host, RULE, "--owner", "Fixture", "--evidence", "synthetic",
               "--accept", reviewed["business"]["behavior"]], 0)
    both(*verify)
    run(python, ["snapshot", host, "first"], 0)
    shutil.copyfile(EXAMPLES / "library/B.json", host / "A.json")
    both(*verify, code=1)
    both("history", host, "--preview", "--json")
    run(node, ["snapshot", host, "second"], 0)
    both("diff", host, "--json")
    both("export", host)

    # Add real JS/TS definitions on top of an archived Python binding.
    manifest.write_text(json.dumps(js), encoding="utf-8")
    row = run(node, verify, 1)["rules"][0]
    paths = ["--file", "desk.ts", "--file", "lending.mjs", "--file", "lending.test.mjs"]
    run(node, ["record", host, "js", RULE, "modify", *proof, *paths, "--bind", row["review_key"]], 0)
    both("changes", host)
    # Switching back to the Python source scanner must show the removed JS links.
    manifest.write_text(json.dumps(dict(js, sources=[], external=[])), encoding="utf-8")
    result = both(*verify, code=1)["rules"][0]
    if len(result["changes"]) != 5 or any(c["kind"] != "link_removed" for c in result["changes"]):
        raise AssertionError(result)

    # A Node binding can also archive Vue setup and Options API definitions
    # alongside JS/TS. The Python live scanner must still reject Vue paths.
    vue_host = EXAMPLES / "vue_library"
    vue = json.loads((vue_host / ".chartmaker/project.json").read_text(encoding="utf-8"))
    vue_files = sorted({*vue["sources"], *(link["path"] for link in vue["external"])})
    for path in vue_files:
        shutil.copyfile(vue_host / path, host / path)
    for sources, external in ((vue["sources"], []), ([], vue["external"])):
        manifest.write_text(json.dumps(dict(js, sources=sources, external=external)), encoding="utf-8")
        invalid = run(python, verify, 2)
        if invalid["status"] != "invalid" or "仅支持 Python 文件" not in invalid["error"]:
            raise AssertionError(invalid)

    # The Python reader can replay historical TSX evidence without parsing JSX.
    tsx = "BorrowBadge.tsx"
    (host / tsx).write_text(f"// @chartmaker: {RULE}\n"
                            "export const Badge = () => <span>Loan</span>;\n", encoding="utf-8")
    joint = dict(js, sources=js["sources"] + vue["sources"] + [tsx], external=js["external"] + vue["external"])
    manifest.write_text(json.dumps(joint), encoding="utf-8")
    pending = run(node, verify, 1)["rules"][0]
    vue_paths = [part for path in [*vue_files, tsx] for part in ("--file", path)]
    run(node, ["record", host, "vue", RULE, "modify", *proof, *paths, *vue_paths,
               "--bind", pending["review_key"]], 0)
    reviewed = run(node, verify, 0)["rules"][0]
    if reviewed["technical"] != "reviewed":
        raise AssertionError(reviewed)

    # Replay the complete chain after removing the language-specific sources
    # from the manifest and disk. Both CLIs must expose the same archive and
    # report each formerly registered link as removed from the live index.
    manifest.write_text(json.dumps(dict(js, sources=[], external=[])), encoding="utf-8")
    for path in {tsx, *vue_files, *js["sources"], *(link["path"] for link in js["external"])}:
        (host / path).unlink()
    archive = next(entry for entry in both("changes", host) if entry["id"] == "vue")
    links = archive["binding"]["snapshot"]["links"]
    if (len(links) != 10 or sum(link["path"].endswith(".vue") for link in links) != 4
            or not any(link["path"] == tsx and link["symbol"] == "Badge" for link in links)):
        raise AssertionError(archive)
    expected = [dict(kind="link_removed", **{key: value for key, value in link.items() if key != "digest"})
                for link in links]
    result = both(*verify, code=1)["rules"][0]
    if result["baseline"] != "vue" or result["changes"] != expected:
        raise AssertionError(result)
    print("CLI parity: map, review, checks, mixed Python/JS/TS/Vue review chain, confirmations, snapshot, diff and export.")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
