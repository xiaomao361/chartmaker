import copy
import json
from pathlib import Path
import tempfile
import unittest

from chartmaker.compare import compare
from chartmaker.engine import evaluate
from chartmaker.schema import load_rule, validate


EXAMPLE_DIR = Path(__file__).resolve().parents[1] / "examples" / "library"


class LibraryAcceptanceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.expected = json.loads(
            (EXAMPLE_DIR / "expected.json").read_text(encoding="utf-8")
        )
        cls.rules = {
            version: load_rule(EXAMPLE_DIR / f"{version}.json")
            for version in ("A", "B", "C")
        }

    def test_rules_keep_the_same_identity(self):
        for version, rule in self.rules.items():
            with self.subTest(version=version):
                self.assertEqual(rule["id"], self.expected["rule_id"])
                self.assertEqual(rule["version"], version)

    def test_variants_isolate_one_change_each(self):
        original = self.rules["A"]
        longer = copy.deepcopy(original)
        longer["version"] = "B"
        longer["parameters"]["premium_days"]["value"] = 45
        self.assertEqual(self.rules["B"], longer)
        reordered = copy.deepcopy(original)
        reordered["version"] = "C"
        reordered["branches"].reverse()
        self.assertEqual(self.rules["C"], reordered)

    def test_all_input_combinations_and_actual_paths(self):
        for case in self.expected["cases"]:
            for version, expected in case["versions"].items():
                with self.subTest(case=case["id"], version=version):
                    self.assertEqual(
                        evaluate(self.rules[version], case["inputs"]),
                        expected,
                    )

    def test_version_comparisons(self):
        for expected in self.expected["comparisons"]:
            before = expected["before"]
            after = expected["after"]
            with self.subTest(before=before, after=after):
                report = compare(self.rules[before], self.rules[after])
                self.assertEqual(report["coverage"], expected["coverage"])
                self.assertEqual(len(report["rows"]), len(self.expected["cases"]))
                changed = {
                    change["case"]: change["kind"]
                    for change in expected["changes"]
                }
                for case in self.expected["cases"]:
                    rows = [
                        row
                        for row in report["rows"]
                        if row["inputs"] == case["inputs"]
                    ]
                    self.assertEqual(len(rows), 1)
                    row = rows[0]
                    self.assertEqual(row["before"], case["versions"][before])
                    self.assertEqual(row["after"], case["versions"][after])
                    self.assertEqual(
                        row["kind"],
                        changed.get(case["id"], "unchanged"),
                    )

    def test_moving_rule_and_renaming_title_preserves_behavior(self):
        original = self.rules["A"]
        renamed = copy.deepcopy(original)
        renamed["name"] = "图书的外借期限"
        with tempfile.TemporaryDirectory(dir=EXAMPLE_DIR) as directory:
            moved_path = Path(directory) / "renamed-loan-rule.json"
            moved_path.write_text(
                json.dumps(renamed, ensure_ascii=False), encoding="utf-8"
            )
            moved = load_rule(moved_path)

        self.assertEqual(moved["id"], original["id"])
        for case in self.expected["cases"]:
            with self.subTest(case=case["id"]):
                self.assertEqual(
                    evaluate(moved, case["inputs"]), case["versions"]["A"]
                )
        report = compare(original, moved)
        self.assertEqual(report["coverage"], "complete")
        self.assertEqual(len(report["rows"]), len(self.expected["cases"]))
        self.assertTrue(all(row["kind"] == "unchanged" for row in report["rows"]))

    def test_expanded_and_removed_input_domains(self):
        original = self.rules["A"]
        expanded = copy.deepcopy(original)
        expanded["version"] = "expanded"
        expanded["inputs"]["member"]["values"]["guest"] = "访客"
        expanded = validate(expanded)

        for before, after, kind, unknown_side in (
            (original, expanded, "added", "before"),
            (expanded, original, "removed", "after"),
        ):
            with self.subTest(kind=kind):
                report = compare(before, after)
                self.assertEqual(report["coverage"], "partial")
                self.assertTrue(report["reasons"])
                self.assertEqual(len(report["rows"]), 6)
                for row in report["rows"]:
                    if row["inputs"]["member"] == "guest":
                        self.assertEqual(row["kind"], kind)
                        self.assertEqual(row[unknown_side]["status"], "unknown")
                        self.assertIsNone(row[unknown_side]["result"])
                    else:
                        self.assertEqual(row["kind"], "unchanged")


if __name__ == "__main__":
    unittest.main()
