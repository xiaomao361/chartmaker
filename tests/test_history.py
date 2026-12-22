import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from chartmaker.bundle import load_bundle, validate_bundle
from chartmaker.history import HISTORY, read_history, snapshot
from chartmaker.project import MANIFEST
from chartmaker.schema import RuleError
from chartmaker.timeline import compare_versions, select_pair
from examples.build_library import build
from tests.test_cli import ROOT, cli


LIBRARY = ROOT / "examples/library"
SAMPLE = ROOT / "examples/streamlit_host/library.json"
RULE = "library.loan.duration"


class HistoryTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory(dir=ROOT)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name) / "library"
        shutil.copytree(LIBRARY, self.root, ignore=shutil.ignore_patterns("__pycache__"))
        self.path = self.root / HISTORY
        self.rule = self.root / "A.json"

    def switch(self, version):
        shutil.copyfile(LIBRARY / f"{version}.json", self.rule)

    def supplement(self):
        manifest = json.loads((self.root / MANIFEST).read_bytes())
        other = json.loads((ROOT / "skills/chartmaker-maintain/assets/rule.json").read_bytes())
        other.update(id="desk.legacy", name="既有馆藏如何借阅？")
        other["notes"]["references"] = [RULE]
        (self.root / "legacy.json").write_text(json.dumps(other))
        manifest["rules"].append("legacy.json")
        manifest["modules"][2]["questions"].append(
            {"id": "desk.legacy", "question": other["name"], "rule": other["id"]})
        (self.root / MANIFEST).write_text(json.dumps(manifest))

    def test_initial_preview_repeated_and_metadata_only_closeouts(self):
        before = read_history(self.root, preview=True)
        self.assertFalse(self.path.exists())
        self.assertEqual(before["versions"], [])
        self.assertEqual(before["working"]["id"], "working")
        first = snapshot(self.root, "r10")
        self.assertEqual(first, {"action": "created", "version": "r10", "count": 1})
        original = self.path.read_bytes()
        old_mtime = self.path.stat().st_mtime_ns
        source = self.root / "lending.py"
        source.write_text(source.read_text().replace("days =", "term =").replace('": days}', '": term}'))
        self.assertEqual(snapshot(self.root, "r10")["action"], "unchanged")
        self.assertEqual(self.path.stat().st_mtime_ns, old_mtime)
        self.assertEqual(self.path.read_bytes(), original)
        rule = json.loads(self.rule.read_bytes())
        old_title = rule["name"]
        rule["name"] = "改标题"
        self.rule.write_text(json.dumps(rule))
        self.assertEqual(snapshot(self.root, "draft")["action"], "coverage_updated")
        data = read_history(self.root)
        self.assertEqual(len(data["versions"]), 1)
        self.assertEqual(data["versions"][0]["rules"][RULE]["name"], old_title)
        self.assertEqual(data["working"]["rules"][RULE]["name"], "改标题")

    def test_order_revert_and_export_without_checkout(self):
        for label, version in [("r10", "A"), ("r2", "B"), ("r1", "C"), ("undo", "A")]:
            self.switch(version)
            self.assertEqual(snapshot(self.root, label)["action"], "created")
        data = read_history(self.root)
        self.assertEqual([s["id"] for s in data["versions"]], ["r10", "r2", "r1", "undo"])
        self.assertEqual([s["id"] for s in select_pair(data)], ["r1", "undo"])
        for item in self.root.glob("*.py"):
            item.unlink()
        self.rule.unlink()
        (self.root / MANIFEST).unlink()
        self.assertEqual(read_history(self.root), data)
        self.assertEqual(json.loads(cli("export", str(self.root)).stdout), data)
        self.assertIn("借期增加 15 天", cli("diff", str(self.root), "--before", "r10",
                                        "--after", "r2").stdout)
        self.assertEqual(cli("history", str(self.root), "--preview").returncode, 2)

    def test_backfill_is_visible_without_rewriting_history_or_hiding_future_changes(self):
        snapshot(self.root, "first")
        original = read_history(self.root)["versions"][0]
        self.supplement()
        result = snapshot(self.root, "supplement", backfill=["desk.legacy"])
        self.assertEqual(result["action"], "coverage_updated")
        data = read_history(self.root)
        self.assertEqual(data["versions"], [original])
        current = data["working"]
        self.assertIn("desk.legacy", current["rules"])
        self.assertTrue(current["states"]["desk.legacy"]["backfill"])
        self.assertEqual(len(current["project"]["modules"][2]["questions"]), 2)
        self.assertEqual(snapshot(self.root, "again")["action"], "unchanged")
        legacy = self.root / "legacy.json"
        legacy.write_text(legacy.read_text().replace('"value": 14', '"value": 21'))
        self.assertEqual(snapshot(self.root, "later")["count"], 2)
        data = read_history(self.root)
        self.assertEqual(data["versions"][0], original)
        self.assertIsNone(data["working"])
        diff = compare_versions(*select_pair(data))
        self.assertEqual(next(r for r in diff["rules"] if r["rule"] == "desk.legacy")["kind"],
                         "backfill")
        self.assertEqual(data["versions"][1]["rules"]["desk.legacy"]["notes"]["references"], [RULE])

    def test_working_and_duplicate_id_do_not_change_closed_data(self):
        snapshot(self.root, "first")
        old = self.path.read_bytes()
        self.switch("C")
        viewed = read_history(self.root, preview=True)
        comparison = compare_versions(*select_pair(viewed, "first", "working"))
        self.assertEqual(comparison["rules"][0]["report"]["counts"]["changed"], 1)
        with self.assertRaises(RuleError):
            snapshot(self.root, "first")
        with self.assertRaises(RuleError):
            snapshot(self.root, "working")
        with patch("chartmaker.history.os.replace", side_effect=OSError("interrupted")):
            with self.assertRaises(OSError):
                snapshot(self.root, "new")
        self.assertEqual(old, self.path.read_bytes())
        self.assertFalse(list(self.path.parent.glob("*.tmp")))

    def test_private_development_fields_and_invalid_history(self):
        config = json.loads((self.root / MANIFEST).read_bytes())
        config["modules"][0]["entrypoints"] = ["internal-only/never-ship.py"]
        (self.root / MANIFEST).write_text(json.dumps(config))
        snapshot(self.root, "first")
        plain = self.path.read_text()
        for forbidden in ("internal-only", "lending.py", "entrypoints", "review_key",
                          "evidence", "owner", "symbol", "origin", "A.json"):
            self.assertNotIn(forbidden, plain)
        for private in ("/private/hidden/project.py", "api_key=private-value",
                        "src/secret.py", "C:\\dev\\private"):
            draft = json.loads(plain)
            draft["versions"][0]["rules"][RULE]["notes"]["description"] = private
            with self.subTest(private=private), self.assertRaises(RuleError):
                validate_bundle(draft)
        self.path.write_text('{"schema": 1, "schema": 1}')
        with self.assertRaises(RuleError):
            snapshot(self.root, "new")
        self.assertEqual(self.path.read_text(), '{"schema": 1, "schema": 1}')

    def test_cli_uses_bound_backfill_and_excludes_developer_evidence(self):
        def run(*args):
            result = cli(args[0], str(self.root), *args[1:])
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)
        run("snapshot", "first")
        self.supplement()
        item = next(row for row in run("verify", "--json")["rules"]
                    if row["rule"] == "desk.legacy")
        run("record", "desk-1", "desk.legacy", "backfill", "--revision", "private-revision",
            "--reason", "private-reason", "--file", "legacy.json",
            "--check", "private-evidence", "--bind", item["review_key"])
        run("confirm", "desk.legacy", "--owner", "private-owner", "--evidence", "private-evidence",
            "--accept", item["business"]["behavior"])
        self.assertEqual(run("snapshot", "second")["action"], "coverage_updated")
        data = run("export")
        self.assertEqual(len(data["versions"]), 1)
        self.assertNotIn("private-", json.dumps(data))
        self.assertEqual(data["working"]["states"]["desk.legacy"],
                         {"business": "confirmed", "technical": "reviewed", "backfill": True})
        self.assertEqual(run("snapshot", "second")["action"], "unchanged")

    def test_bundle_validation_rejects_broken_references_and_unsupported_predicates(self):
        for field in ("reference", "predicate", "identifier", "extra", "duplicate"):
            data = load_bundle(SAMPLE)
            first = data["versions"][0]
            rule = first["rules"][RULE]
            if field == "reference":
                rule["notes"]["references"] = ["missing.rule"]
            if field == "predicate":
                rule["branches"][0]["when"]["op"] = "run"
            if field == "identifier":
                rule["id"] = "unrelated"
            if field == "extra":
                first["states"][RULE]["owner"] = "private"
            if field == "duplicate":
                first["id"] = data["versions"][1]["id"]
            with self.subTest(field=field), self.assertRaises(RuleError):
                validate_bundle(data)

    def test_reader_resource_matches_real_snapshots(self):
        self.assertEqual(build(), load_bundle(SAMPLE))
        result = cli("diff", str(SAMPLE), "--json")
        comparison = json.loads(result.stdout)
        self.assertEqual((comparison["before"], comparison["after"]), ("B", "C"))
        self.assertEqual(comparison["rules"][0]["report"]["counts"]["changed"], 2)
        self.assertEqual(cli("history", str(SAMPLE), "--preview").returncode, 2)
