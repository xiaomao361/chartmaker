import json
from pathlib import Path
from shutil import copytree
from tempfile import TemporaryDirectory
import unittest

from chartmaker.gate import bind_review, verify
from chartmaker.project import load_project, MANIFEST
from chartmaker.records import record_change
from chartmaker.schema import RuleError


ROOT = Path(__file__).resolve().parents[1]
RULE = "library.loan.duration"
FILES = ["A.json", "lending.py", "test_lending.py"]


class ReviewChainTests(unittest.TestCase):
    def setUp(self):
        sandbox = TemporaryDirectory(dir=ROOT)
        self.addCleanup(sandbox.cleanup)
        self.root = copytree(ROOT / "examples/library", Path(sandbox.name) / "host")
        self.config = self.root / ".chartmaker"

    def row(self):
        return verify(self.root, "strict")["rules"][0]

    def register(self, name, kind="modify", files=FILES):
        report, catalog = load_project(self.root)
        proof = bind_review(self.root, report, catalog, RULE, self.row()["review_key"])
        entry = dict(id=name, rule=RULE, revision=name, kind=kind, reason="模拟技术核对",
                     checks=["合成规则核对"], files=files, binding=proof)
        return record_change(self.root, entry, catalog)

    def test_scope_and_history_are_bound_even_when_names_sort_backwards(self):
        with self.assertRaisesRegex(RuleError, "test_lending"):
            self.register("bad", "backfill", FILES[:2])
        first = self.register("z", "backfill")
        source = self.root / "lending.py"
        source.write_text(source.read_text().replace("= 30", "= 31"))
        with self.assertRaisesRegex(RuleError, "lending"):
            self.register("bad", files=["A.json"])
        self.register("a", files=["lending.py"])
        self.assertEqual(self.row()["baseline"], "a")
        self.assertEqual(self.row()["technical"], "reviewed")
        first.unlink()
        self.assertEqual(verify(self.root, "strict")["status"], "invalid")

    def test_fork_or_invalid_snapshot_never_yields_a_pass(self):
        first = self.register("first", "backfill")
        entry = json.loads(first.read_text())
        other = first.with_name("sibling.json")
        other.write_text(json.dumps(dict(entry, id="sibling")))
        self.assertEqual(verify(self.root, "strict")["status"], "invalid")
        other.unlink()
        entry["binding"]["snapshot"]["links"][0]["digest"] = "a" * 64
        first.write_text(json.dumps(entry))
        self.assertEqual(verify(self.root, "strict")["status"], "invalid")

    def test_deleted_rule_needs_review_and_a_reintroduced_rule_cannot_reuse_it(self):
        self.register("first", "backfill")
        path = self.root / MANIFEST
        old = path.read_bytes()
        manifest = json.loads(old)
        manifest.update(rules=[], sources=[], external=[])
        for module in manifest["modules"]:
            for question in module.get("questions", []):
                question.pop("rule", None)
        path.write_text(json.dumps(manifest))
        removed = self.row()
        self.assertIsNone(removed["business"])
        self.assertEqual(removed["changes"][0]["kind"], "rule_removed")
        self.assertEqual(verify(self.root, "strict")["exit_code"], 1)
        self.register("remove", "delete")
        self.assertEqual(verify(self.root, "strict")["status"], "uncovered")
        path.write_bytes(old)
        self.assertEqual(self.row()["changes"][0]["kind"], "rule_added")
        self.assertEqual(self.row()["baseline"], "remove")

    def test_broken_optional_confirmation_cannot_claim_approval_or_block_a_build(self):
        self.register("first", "backfill")
        path = self.config / "confirmations" / f"{RULE}.json"
        path.parent.mkdir()
        path.write_text("{")
        result = verify(self.root, "strict")
        self.assertEqual(result["exit_code"], 0)
        self.assertEqual(result["rules"][0]["business"]["status"], "unknown")
        self.assertEqual(path.read_text(), "{")

    def test_invalid_project_never_looks_reviewed(self):
        (self.root / "lending.py").unlink()
        for mode, code in [("warn", 0), ("strict", 2)]:
            report = verify(self.root, mode)
            self.assertEqual(report["status"], "invalid")
            self.assertEqual(report["exit_code"], code)
            self.assertFalse(report["rules"])
            self.assertIn("lending.py", report["error"])
