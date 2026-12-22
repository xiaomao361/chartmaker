import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from chartmaker.compare import compare
from chartmaker.schema import MAX_INT, load_rule, validate


LIBRARY = Path(__file__).resolve().parents[1] / "examples" / "library"


def threshold_rule(days):
    rule = load_rule(LIBRARY / "A.json")
    rule["inputs"] = {"elapsed": {"type": "duration", "unit": "day", "label": "经过天数"}}
    rule["parameters"]["threshold"] = {
        "type": "duration", "unit": "day", "label": "上限", "value": days, "source": "测试"
    }
    rule["branches"] = rule["branches"][:1]
    rule["branches"][0]["when"] = {"not": {
        "input": "elapsed", "op": "lt", "value": {"param": "threshold"}
    }}
    return validate(rule)


class ComparisonTests(unittest.TestCase):
    def setUp(self):
        self.a = load_rule(LIBRARY / "A.json")

    def test_metadata_and_field_order_are_irrelevant(self):
        other = deepcopy(self.a)
        other["name"] = "借期"
        other["inputs"] = dict(reversed(list(other["inputs"].items())))
        other["branches"][0]["label"] = "不可外借"
        self.assertEqual(compare(self.a, validate(other))["counts"]["unchanged"], 4)

    def test_two_domain_changes_never_create_invalid_pairs(self):
        other = deepcopy(self.a)
        del other["inputs"]["collection"]["values"]["regular"]
        other["inputs"]["member"]["values"]["guest"] = "访客"
        report = compare(self.a, validate(other))
        self.assertEqual(report["coverage"], "partial")
        self.assertEqual(report["counts"], {
            "changed": 0, "unchanged": 2, "added": 1, "removed": 2, "unknown": 0
        })
        for row in report["rows"]:
            if row["kind"] == "added":
                self.assertEqual(row["inputs"], {"member": "guest", "collection": "reference"})
                self.assertEqual(row["before"]["status"], "unknown")
                self.assertIsNone(row["before"]["result"])
            if row["kind"] == "removed":
                self.assertEqual(row["after"]["status"], "unknown")

    def test_disjoint_intervals_only_report_added_and_removed(self):
        before, after = threshold_rule(2), threshold_rule(31)
        before["inputs"]["elapsed"].update(min=1, max=3)
        after["inputs"]["elapsed"].update(min=30, max=32)
        report = compare(validate(before), validate(after))
        self.assertEqual(report["coverage"], "partial")
        self.assertEqual(report["counts"]["added"], 3)
        self.assertEqual(report["counts"]["removed"], 3)
        self.assertEqual(len(report["rows"]), 6)
        self.assertIn("没有共同", "".join(report["reasons"]))

    def test_nullable_expansion_and_truncation(self):
        other = deepcopy(self.a)
        other["inputs"]["member"]["nullable"] = True
        report = compare(self.a, validate(other), limit=2)
        self.assertEqual(report["coverage"], "partial")
        self.assertEqual(len(report["rows"]), 2)
        added, = [row for row in report["rows"] if row["kind"] == "added"]
        self.assertIsNone(added["inputs"]["member"])
        self.assertEqual(added["before"]["status"], "unknown")

    def test_duration_samples_joint_boundaries_and_neighbors(self):
        report = compare(threshold_rule(30), threshold_rule(45))
        self.assertEqual(report["coverage"], "partial")
        samples = {r["inputs"]["elapsed"]: r["kind"] for r in report["rows"]}
        self.assertTrue({0, 29, 30, 31, 44, 45, 46}.issubset(samples))
        self.assertEqual(min(samples), 0)
        self.assertEqual({k for k, v in samples.items() if v == "changed"}, {30, 31, 44})

    def test_small_interval_inclusive_and_exhaustive(self):
        rule = threshold_rule(3)
        rule["inputs"]["elapsed"].update(min=1, max=6)
        rule = validate(rule)
        report = compare(rule, rule, limit=6)
        self.assertEqual(report["coverage"], "complete")
        self.assertEqual([r["inputs"]["elapsed"] for r in report["rows"]], list(range(1, 7)))

    def test_unknown_is_never_unchanged(self):
        unknown = {"status": "unknown", "result": None, "path": [], "branch": None, "issues": ["未知"]}
        with patch("chartmaker.compare.evaluate", return_value=unknown):
            report = compare(self.a, self.a)
        self.assertEqual(report["coverage"], "partial")
        self.assertEqual(report["counts"]["unknown"], 4)

    def test_incompatible_inputs_display_only(self):
        before = threshold_rule(3)
        after = deepcopy(before)
        after["inputs"]["elapsed"]["unit"] = "hour"
        after["parameters"]["threshold"]["unit"] = "hour"
        report = compare(before, validate(after))
        self.assertEqual(report["coverage"], "display_only")
        self.assertTrue(report["reasons"])
        self.assertEqual(report["rows"], [])

    def test_enum_only_truncation_has_accurate_reason(self):
        report = compare(self.a, self.a, limit=3)
        self.assertEqual(len(report["rows"]), 3)
        self.assertEqual(report["coverage"], "partial")
        self.assertNotIn("数值", "".join(report["reasons"]))

    def test_integer_samples_respect_json_safe_bounds(self):
        rule = threshold_rule(1)
        rule["inputs"]["elapsed"] = {"type": "integer", "label": "偏移"}
        rule["branches"][0]["when"] = {"any": [
            {"input": "elapsed", "op": "eq", "value": value}
            for value in (-MAX_INT, MAX_INT)
        ]}
        rule = validate(rule)
        report = compare(rule, rule)
        samples = [row["inputs"]["elapsed"] for row in report["rows"]]
        self.assertEqual((min(samples), max(samples)), (-MAX_INT, MAX_INT))
        self.assertEqual(report["counts"]["unknown"], 0)

    def test_limit_is_positive_integer(self):
        for limit in (False, True, 0, -1, 1.5):
            with self.subTest(limit=limit), self.assertRaises(ValueError):
                compare(self.a, self.a, limit=limit)
