"""Exercise a fixed, synthetic project in a disposable copy. No external project input."""

import argparse
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
from runpy import run_path
from shutil import copyfile
import subprocess
import sys
from tempfile import TemporaryDirectory

from chartmaker.engine import evaluate
from chartmaker.gate import bind_review, verify
from chartmaker.history import read_history, snapshot
from chartmaker.project import MANIFEST, load_project, review
from chartmaker.records import record_change
from chartmaker.timeline import compare_versions, select_pair

SAMPLE = Path(__file__).resolve().parent / "warehouse"
STRUCTURE, ACTION, LINKS = "warehouse.structure", "warehouse.action", "warehouse.links"
OLD, NEW = 259200, 345600


def expect(actual, expected, step):
    if actual != expected:
        raise AssertionError(f"{step}: expected {expected!r}, got {actual!r}")
    return actual


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def edit(path, old, new):
    source = path.read_text(encoding="utf-8")
    expect(source.count(old), 1, old)
    path.write_text(source.replace(old, new), encoding="utf-8")


def inspect(root, *pending):
    result = verify(root, mode="warn")
    expect(result["exit_code"], 0, "warning exit")
    expect(result["status"], "needs_review" if pending else "passed", result.get("error", "gate"))
    rows = {row["rule"]: row for row in result["rules"]}
    expect({key for key, row in rows.items() if row["changes"]}, set(pending), "review scope")
    for row in rows.values():
        expect(row["business"]["status"], "pending", "no owner approval")
    return rows


def register(root, row, kind, reason, checks):
    """Bind only the previously inspected revision of this example."""
    report, catalog = load_project(root)
    rule = row["rule"]
    proof = bind_review(root, report, catalog, rule, row["review_key"])
    files = sorted({change["path"] for change in row["changes"]} | {MANIFEST})
    revision = sha256()
    for name in files:
        revision.update(name.encode() + b"\0" + sha256((root / name).read_bytes()).digest())
    record_change(root, {
        "id": f"demo-{kind}-{rule}", "rule": rule, "kind": kind, "reason": reason,
        "files": files, "revision": "sha256:" + revision.hexdigest(),
        "checks": checks, "binding": proof,
    }, catalog)


def check_host(root):
    # A separate interpreter runs the host's own tests without importing Chartmaker.
    run = subprocess.run([sys.executable, "-B", "-m", "unittest", "test_policy.WarehousePolicyTests"],
                         cwd=root, capture_output=True, text=True)
    if run.returncode:
        raise AssertionError(run.stdout + run.stderr)
    return run_path(str(root / "policy.py"))


def check_vectors(root, cases):
    host = check_host(root)
    _, rules = load_project(root)
    for case in cases["structure_inputs"]:
        expect(evaluate(rules[STRUCTURE], case["inputs"])["result"], case["expected"], case["id"])
    count = 0
    for case in cases["batches"]:
        batch = case["batch"]
        for stage in ("queue", "detail"):
            facts = host["observe"](batch, stage)
            state = expect(host["classify"](batch, stage), case[stage], case["id"])
            expect(evaluate(rules[STRUCTURE], facts)["result"], {"state": state}, case["id"])
            for time in cases["times"]:
                elapsed = host["elapsed_seconds"](datetime.fromisoformat(time["arrived_at"]),
                                                  datetime.fromisoformat(time["now"]))
                expect(elapsed, time["elapsed"], time["id"])
                inputs = {"state": state, "elapsed": elapsed}
                action = expect(host["decide"](**inputs), time["expected"][state], time["id"])
                expect(evaluate(rules[ACTION], inputs)["result"], {"action": action}, inputs)
                count += 1
    return count


def coverage(root):
    report, _ = load_project(root)
    return {m["id"]: f'{m["covered"]}/{m["total"]}' for m in report["modules"]}


def probe(root, symbol, role, host_expected):
    row = inspect(root, ACTION)[ACTION]
    expect([(c["kind"], c["symbol"], c["role"]) for c in row["changes"]],
           [("link_changed", symbol, role)], "isolated edit")
    expect(inspect(root, ACTION)[ACTION], row, "warning does not advance the baseline")
    inputs = {"state": "partial", "elapsed": OLD}
    host = run_path(str(root / "policy.py"))["decide"](**inputs)
    _, rules = load_project(root)
    action = evaluate(rules[ACTION], inputs)["result"]["action"]
    expect((host, action), (host_expected, "review"), symbol)
    return {"technical": row["technical"], "symbol": row["changes"][0]["symbol"],
            "host_at_72h": host, "rule_at_72h": action}


def probe_helper(root, *, registered):
    """Replay the same missed cross-batch reference on both sides of registration."""
    policy = root / "policy.py"
    source = policy.read_bytes()
    try:
        edit(policy, 'bool(batch["foreign"]) or any(', 'any(')
        batch = {"bins": ["B1"], "parcels": ["B1"], "foreign": ["B1"]}
        expect(run_path(str(policy))["classify"](batch, "queue"), "complete", "injected defect")
        if registered:
            row = inspect(root, LINKS)[LINKS]
            expect([c["symbol"] for c in row["changes"]], ["has_bad_link"], "helper")
        else:
            inspect(root)
        return verify(root, "warn")["status"]
    finally:
        policy.write_bytes(source)


def backfill(root, cases):
    manifest = read(root / MANIFEST)
    manifest["rules"].append("rules/links.json")
    for module in manifest["modules"]:
        for question in module["questions"]:
            if question["id"] == "detail.links":
                question["rule"] = LINKS
    manifest["external"] = [
        dict(rule=LINKS, role="implementation", path="policy.py", symbol="has_bad_link"),
        dict(rule=LINKS, role="test", path="test_policy.py", symbol="WarehousePolicyTests.test_bad_links"),
    ]
    copyfile(SAMPLE / "rules/links.json", root / "rules/links.json")
    write(root / MANIFEST, manifest)
    row = inspect(root, LINKS)[LINKS]
    host = check_host(root)
    _, rules = load_project(root)
    for case in cases["batches"]:
        batch = case["batch"]
        if batch is None:
            continue
        facts = {"orphan": any(not (key or "").strip() or key not in batch["bins"]
                               for key in batch["parcels"]),
                 "foreign": bool(batch["foreign"])}
        expect(evaluate(rules[LINKS], facts)["result"],
               {"bad_link": host["has_bad_link"](batch)}, case["id"])
    register(root, row, "backfill", "补录原有引用检查", ["已观测批次逐项核对", "宿主测试通过"])
    inspect(root)
    result = snapshot(root, "supplement")
    expect(result, {"action": "coverage_updated", "version": "v1", "count": 1}, "backfill")
    pair = select_pair(read_history(root), "v1", "working")
    changes = compare_versions(*pair)["rules"]
    expect([c for c in changes if c["kind"] != "unchanged"],
           [{"rule": LINKS, "kind": "backfill", "report": None}], "prior results unknown")
    return result


def change_window(root, evidence):
    scope = review(*load_project(root), ["policy.py"])
    expect(set(scope["rules"]), {STRUCTURE, ACTION, LINKS}, "preflight")
    edit(root / "policy.py", "72 * 3600", "96 * 3600")
    evidence["parameter_only"] = probe(root, "WAIT_SECONDS", "parameter", "wait")

    path = root / "rules/action.json"
    rule = read(path)
    rule["version"] = "2"
    rule["parameters"]["window"]["value"] = NEW
    write(path, rule)
    edit(root / "test_policy.py", "WAIT_SECONDS, 259200", "WAIT_SECONDS, 345600")
    row = inspect(root, ACTION)[ACTION]
    expect({c.get("symbol", c["kind"]) for c in row["changes"]},
           {"definition_changed", "WAIT_SECONDS", "WarehousePolicyTests.test_action_boundary"},
           "synchronized change")
    host = check_host(root)
    preview = read_history(root, preview=True)
    before, after = select_pair(preview, "v1", "working")
    changes = compare_versions(before, after)["rules"]
    impact = next(c["report"] for c in changes if c["rule"] == ACTION)
    expect(impact["coverage"], "partial", "duration sampling")
    due = {"unknown": "wait", "complete": "advance", "empty": "skip",
           "partial": "review", "broken": "review"}
    seen = set()
    for item in impact["rows"]:
        inputs = item["inputs"]
        state, elapsed = inputs["state"], inputs["elapsed"]
        seen.add((state, elapsed))
        for side, threshold in (("before", OLD), ("after", NEW)):
            expected = due[state] if elapsed >= threshold or state == "complete" else "wait"
            expect(item[side]["result"], {"action": expected}, (side, inputs))
        expect(host["decide"](**inputs), item["after"]["result"]["action"], inputs)
    required = {(state, n + d) for state in due for n in (OLD, NEW) for d in (-1, 0, 1)}
    expect(required - seen, set(), "both thresholds")
    evidence["comparison"] = {"coverage": impact["coverage"], "counts": impact["counts"]}
    register(root, row, "modify", "合成需求将等待上限延长到 96 小时",
             ["宿主测试通过", "核对五种状态在两版阈值及相邻秒的结果"])
    inspect(root)
    expect(snapshot(root, "v2"), {"action": "created", "version": "v2", "count": 2}, "closeout")
    expect(snapshot(root, "v2")["action"], "unchanged", "retry")
    history = read_history(root)
    expect(compare_versions(*select_pair(history))["rules"], changes, "preview vs history")
    return history


def rehearse():
    with TemporaryDirectory(dir=SAMPLE.parent) as tmp:
        root = Path(tmp)
        for name in (MANIFEST, "policy.py", "test_policy.py", "rules/structure.json", "rules/action.json"):
            (root / name).parent.mkdir(exist_ok=True)
            copyfile(SAMPLE / name, root / name)
        cases = read(SAMPLE / "cases.json")
        evidence = {"initial": expect(coverage(root), {"queue": "2/2", "detail": "2/3"}, "map")}
        rows = inspect(root, STRUCTURE, ACTION)
        count = check_vectors(root, cases)
        evidence["combinations"] = count
        for row in rows.values():
            register(root, row, "add", "合成项目初次核对", ["宿主测试通过", f"{count} 组串联核对"])
        inspect(root)
        snapshot(root, "v1")
        original = read_history(root)["versions"][0]

        policy = root / "policy.py"
        edit(policy, "elapsed < WAIT_SECONDS", "elapsed <= WAIT_SECONDS")
        evidence["skipped_reminder"] = probe(root, "decide", "implementation", "wait")
        edit(policy, "elapsed <= WAIT_SECONDS", "WAIT_SECONDS > elapsed")
        evidence["refactor"] = probe(root, "decide", "implementation", "review")
        expect(check_vectors(root, cases), count, "refactor")
        register(root, inspect(root, ACTION)[ACTION], "no_change", "比较式等价改写",
                 ["宿主测试通过", f"{count} 组结果不变"])
        inspect(root)
        expect(snapshot(root, "refactor"), {"action": "unchanged", "version": "v1", "count": 1},
               "no new version")
        evidence["helper_before"] = probe_helper(root, registered=False)
        evidence["backfill"] = backfill(root, cases)
        evidence["helper_after"] = probe_helper(root, registered=True)
        evidence["updated"] = expect(coverage(root), {"queue": "2/2", "detail": "3/3"}, "updated map")
        history = change_window(root, evidence)
        expect(history["versions"][0], original, "immutable baseline")
        evidence["versions"] = [v["id"] for v in history["versions"]]
        return evidence, history


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", action="store_true", help="output the offline reader bundle")
    options = parser.parse_args()
    evidence, history = rehearse()
    print(json.dumps(history if options.bundle else evidence, ensure_ascii=False, indent=2))
