import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest

from tests.test_cli import ROOT, cli


RULE = "library.loan.duration"
LIBRARY = ROOT / "examples/library"


class GateCommandTests(unittest.TestCase):
    def setUp(self):
        sandbox = TemporaryDirectory(dir=ROOT)
        self.addCleanup(sandbox.cleanup)
        self.root = Path(sandbox.name) / "library"
        shutil.copytree(LIBRARY, self.root, ignore=shutil.ignore_patterns(".chartmaker", "__pycache__"))
        config = self.root / ".chartmaker"
        config.mkdir()
        shutil.copyfile(LIBRARY / ".chartmaker/project.json", config / "project.json")

    def command(self, action, *args):
        return cli(action, str(self.root), *args)

    def verify(self, mode, expected):
        result = self.command("verify", "--mode", mode, "--json")
        code = 0 if mode == "warn" else {"invalid": 2, "needs_review": 1, "passed": 0}[expected]
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        self.assertNotIn("Traceback", result.stderr)
        report = json.loads(result.stdout)
        self.assertEqual(report["mode"], mode)
        self.assertEqual(report["status"], expected)
        return report

    def rule(self, report, technical, business=None):
        entries = [entry for entry in report["rules"] if entry["rule"] == RULE]
        self.assertEqual(len(entries), 1, report)
        entry = entries[0]
        self.assertEqual(entry["technical"], technical)
        self.assertTrue(entry["review_key"])
        self.assertIsInstance(entry["changes"], list)
        self.assertTrue(entry["business"]["behavior"])
        if business is not None:
            self.assertEqual(entry["business"]["status"], business)
        return entry

    def record(self, id_, kind, key=None, expected_code=0):
        args = [id_, RULE, kind, "--revision", id_, "--reason", "虚构借阅示例核对",
                "--file", "A.json", "--file", "lending.py", "--file", "test_lending.py",
                "--check", "核对借阅例子中四组输入"]
        if key is not None:
            args.extend(["--bind", key])
        result = self.command("record", *args)
        self.assertEqual(result.returncode, expected_code, result.stdout + result.stderr)

    def baseline(self):
        report = self.verify("strict", "needs_review")
        self.record("baseline", "backfill", self.rule(report, "needs_review")["review_key"])
        return self.rule(self.verify("strict", "passed"), "reviewed", "pending")

    def files(self):
        return {path.relative_to(self.root).as_posix(): path.read_bytes() if path.is_file() else None
                for path in self.root.rglob("*")}

    def edit(self, path, before, after):
        file = self.root / path
        original = file.read_text(encoding="utf-8")
        self.assertIn(before, original)
        file.write_text(original.replace(before, after, 1), encoding="utf-8")

    def assert_link_change(self, entry, kind, role, path, symbol):
        actual = [(item["kind"], item.get("role"), item.get("path"), item.get("symbol"))
                  for item in entry["changes"]]
        self.assertIn((kind, role, path, symbol), actual)

    def test_initial_check_and_unbound_records_do_not_advance_review(self):
        before = self.files()
        warning = self.rule(self.verify("warn", "needs_review"), "needs_review", "pending")
        strict = self.rule(self.verify("strict", "needs_review"), "needs_review", "pending")
        self.assertEqual(warning["review_key"], strict["review_key"])
        self.assertEqual(self.files(), before)

        self.record("history-only", "backfill")
        unchanged = self.rule(self.verify("strict", "needs_review"), "needs_review", "pending")
        self.assertEqual(unchanged["review_key"], strict["review_key"])
        self.record("bound", "backfill", unchanged["review_key"])
        reviewed = self.rule(self.verify("strict", "passed"), "reviewed", "pending")
        self.assertEqual(reviewed["changes"], [])

        for path in ("map.md", "report.md"):
            (self.root / path).write_text("重新生成的阅读材料\n", encoding="utf-8")
        before = self.files()
        generated = self.rule(self.verify("strict", "passed"), "reviewed", "pending")
        self.assertEqual(generated["review_key"], reviewed["review_key"])
        self.assertEqual(self.files(), before)

    def test_edits_that_bypass_the_skill_and_a_removed_marker_are_visible(self):
        baseline = self.baseline()
        cases = [
            ("lending.py", 'collection == "reference"', 'collection == "regular"',
             "link_changed", "implementation", "offer"),
            ("lending.py", "PREMIUM_DAYS = 30", "PREMIUM_DAYS = 45",
             "link_changed", "parameter", "PREMIUM_DAYS"),
            ("test_lending.py", "self.assertEqual(", "self.assertNotEqual(",
             "link_changed", "test", "LoanTests.test_terms"),
            ("test_lending.py", f"    # @chartmaker: {RULE} role=test\n", "",
             "link_removed", "test", "LoanTests.test_terms"),
        ]
        for path, before, after, kind, role, symbol in cases:
            with self.subTest(path=path, role=role, kind=kind):
                original = (self.root / path).read_bytes()
                self.edit(path, before, after)
                modified = self.files()
                warning = self.rule(self.verify("warn", "needs_review"), "needs_review", "pending")
                self.assert_link_change(warning, kind, role, path, symbol)
                blocked = self.rule(self.verify("strict", "needs_review"), "needs_review", "pending")
                self.assertEqual(warning["review_key"], blocked["review_key"])
                self.assertNotEqual(warning["review_key"], baseline["review_key"])
                self.assertEqual(warning["business"]["behavior"], baseline["business"]["behavior"])
                self.assertEqual(self.files(), modified)
                (self.root / path).write_bytes(original)
                restored = self.rule(self.verify("strict", "passed"), "reviewed")
                self.assertEqual(restored["review_key"], baseline["review_key"])

    def test_a_stale_review_key_cannot_register_a_later_edit_or_replay(self):
        baseline = self.baseline()
        self.edit("lending.py", "PREMIUM_DAYS = 30", "PREMIUM_DAYS = 45")
        first = self.rule(self.verify("strict", "needs_review"), "needs_review")
        self.edit("lending.py", "PREMIUM_DAYS = 45", "PREMIUM_DAYS = 60")
        second = self.rule(self.verify("strict", "needs_review"), "needs_review")
        self.assertNotEqual(first["review_key"], second["review_key"])
        before = self.files()
        self.record("outdated", "modify", first["review_key"], expected_code=2)
        self.assertEqual(self.files(), before)
        self.assertEqual(self.rule(self.verify("strict", "needs_review"), "needs_review")["review_key"],
                         second["review_key"])
        self.record("current", "modify", second["review_key"])
        reviewed = self.rule(self.verify("strict", "passed"), "reviewed")
        self.assertEqual(reviewed["changes"], [])
        self.assertNotEqual(reviewed["review_key"], baseline["review_key"])
        before = self.files()
        self.record("replay", "no_change", second["review_key"], expected_code=2)
        self.assertEqual(self.files(), before)

    def test_technical_review_and_owner_confirmation_have_separate_lifecycles(self):
        baseline = self.baseline()
        behavior = baseline["business"]["behavior"]
        confirmed = self.command("confirm", RULE, "--owner", "虚构借阅负责人",
                                 "--evidence", "演练中明确认可四组借阅结果", "--accept", behavior)
        self.assertEqual(confirmed.returncode, 0, confirmed.stdout + confirmed.stderr)
        self.rule(self.verify("strict", "passed"), "reviewed", "confirmed")

        self.edit("lending.py", "    days = PREMIUM_DAYS", "    loan_days = PREMIUM_DAYS")
        self.edit("lending.py", '"days": days}', '"days": loan_days}')
        refactor = self.rule(self.verify("strict", "needs_review"), "needs_review", "confirmed")
        self.assertEqual(refactor["business"]["behavior"], behavior)
        self.record("refactor", "no_change", refactor["review_key"])
        self.rule(self.verify("strict", "passed"), "reviewed", "confirmed")

        rule_file = self.root / "A.json"
        rule = json.loads(rule_file.read_text(encoding="utf-8"))
        rule["branches"].reverse()
        rule_file.write_text(json.dumps(rule, ensure_ascii=False), encoding="utf-8")
        changed = self.rule(self.verify("strict", "needs_review"), "needs_review", "reconfirmation_required")
        self.assertIn("definition_changed", [item["kind"] for item in changed["changes"]])
        self.assertNotEqual(changed["business"]["behavior"], behavior)
        self.record("order-change", "modify", changed["review_key"])
        self.rule(self.verify("strict", "passed"), "reviewed", "reconfirmation_required")

    def test_invalid_rule_never_passes_even_in_warning_mode(self):
        self.baseline()
        rule_file = self.root / "A.json"
        rule = json.loads(rule_file.read_text(encoding="utf-8"))
        del rule["default"]
        for content in (json.dumps(rule), "{"):
            rule_file.write_text(content, encoding="utf-8")
            before = self.files()
            for mode in ("warn", "strict"):
                report = self.verify(mode, "invalid")
                self.assertFalse(report.get("rules"))
                self.assertIn("A.json", report["error"])
            self.assertEqual(self.files(), before)
