import copy
import unittest

from chartmaker.compare import compare
from chartmaker.consent import behavior_digest
from chartmaker.engine import evaluate
from chartmaker.render import (_domain, _label, describe, format_comparison_inputs, impact,
                               parameter_labels)
from chartmaker.schema import MAX_INT, RuleError, parse_number, validate


def sample_rule():
    return {
        "schema": 1, "id": "sample.level", "version": "v1", "name": "示例",
        "notes": {"description": "示例", "exceptions": [], "sources": ["示例"], "references": []},
        "inputs": {"level": {"label": "等级值", "type": "integer", "min": -2, "max": 10,
                             "decimal_places": 2, "nullable": True}},
        "parameters": {"minimum": {"label": "最低值", "type": "integer", "value": 3,
                                    "source": "示例"}},
        "outputs": {"allowed": {"label": "允许", "type": "boolean"}},
        "branches": [
            {"id": "equal", "label": "等值",
             "when": {"input": "level", "op": "eq", "value": 1},
             "result": {"allowed": True}},
            {"id": "above", "label": "超限",
             "when": {"input": "level", "op": "gte", "value": {"param": "minimum"}},
             "result": {"allowed": True}},
        ],
        "default": {"id": "other", "label": "其他", "result": {"allowed": False}},
    }


class DecimalTests(unittest.TestCase):
    def test_only_input_integers_can_specify_precision(self):
        rule = sample_rule()
        validate(rule)
        for places in (0, -1, 16, True, 2.0, "2", None):
            with self.subTest(places=places):
                invalid = copy.deepcopy(rule)
                invalid["inputs"]["level"]["decimal_places"] = places
                with self.assertRaises(RuleError):
                    validate(invalid)
        for group, key in (("parameters", "minimum"), ("outputs", "allowed")):
            invalid = copy.deepcopy(rule)
            invalid[group][key]["decimal_places"] = 2
            if group == "outputs":
                invalid["outputs"][key]["type"] = "integer"
            with self.assertRaises(RuleError):
                validate(invalid)
        for kind, extra in (("boolean", {}), ("enum", {"values": {"a": "A"}}),
                            ("duration", {"unit": "day"})):
            invalid = copy.deepcopy(rule)
            invalid["inputs"]["level"] = {"label": "等级值", "type": kind,
                                           "decimal_places": 2, **extra}
            with self.assertRaises(RuleError):
                validate(invalid)

    def test_text_conversion_preserves_exact_integer_and_domain(self):
        spec = validate(sample_rule())["inputs"]["level"]
        for text, expected in (("0.10", 10), (" -0.02 ", -2), ("+0.03", 3), ("0", 0),
                               ("  ", None), ("0.01", 1)):
            with self.subTest(text=text):
                self.assertEqual(parse_number(spec, text), expected)
        for text in ("0.100", "-0.03", "0.11", "1", "1e-2", "0x1", "1_2", "NaN",
                     "0,01", "０.０１", "0.", ".01", "0" * 65, "secret"):
            with self.subTest(text=text):
                with self.assertRaises(RuleError) as exc:
                    parse_number(spec, text)
                self.assertNotIn("secret", str(exc.exception))

    def test_precision_and_interchange_integer_boundaries(self):
        spec = {"type": "integer", "decimal_places": 15}
        for value, text in ((MAX_INT, "9.007199254740991"), (-MAX_INT, "-9.007199254740991"),
                            (1, "0.000000000000001"), (-1, "-0.000000000000001"),
                            (10**15, "1"), (0, "0")):
            with self.subTest(value=value):
                self.assertEqual(_label(spec, value), text)
                self.assertEqual(parse_number(spec, text), value)
        for text in ("9.007199254740992", "-9.007199254740992", "0.0000000000000001"):
            with self.assertRaises(RuleError):
                parse_number(spec, text)

    def test_integer_duration_and_required_input(self):
        integer = {"type": "integer"}
        duration = {"type": "duration", "unit": "second", "min": 0, "max": 120}
        self.assertEqual(parse_number(integer, str(MAX_INT)), MAX_INT)
        self.assertEqual(parse_number(integer, "-5"), -5)
        self.assertEqual(parse_number(duration, "120"), 120)
        for spec, text in ((integer, ""), (integer, "1.0"), (integer, str(MAX_INT + 1)),
                           (integer, 1), (duration, "-1"), (duration, "121")):
            with self.assertRaises(RuleError):
                parse_number(spec, text)

    def test_render_conditions_and_evaluate_raw_values(self):
        rule = validate(sample_rule())
        spec = rule["inputs"]["level"]
        self.assertEqual(_domain(spec), "最多 2 位小数，不低于 -0.02，不超过 0.1，允许空值")
        rendered = describe(rule)
        self.assertIn("等级值 等于 0.01", rendered)
        self.assertIn("等级值 不少于 0.03（参数 最低值）", rendered)
        self.assertIn("| 最低值（minimum） | 0.03 | 示例 |", rendered)
        for text, branch, allowed in (("0.01", "equal", True), ("0.03", "above", True),
                                      ("0.02", "other", False), ("", "other", False)):
            with self.subTest(text=text):
                result = evaluate(rule, {"level": parse_number(spec, text)})
                self.assertEqual(result["branch"], branch)
                self.assertEqual(result["result"]["allowed"], allowed)

    def test_parameter_shared_by_inputs_at_same_scale(self):
        rule = sample_rule()
        rule["inputs"]["other"] = {"label": "其他值", "type": "integer", "decimal_places": 2}
        condition = rule["branches"][1]["when"]
        rule["branches"][1]["when"] = {"any": [
            condition, {"not": {**condition, "input": "other"}},
        ]}
        self.assertEqual(parameter_labels(validate(rule)), {"minimum": "0.03"})

    def test_parameter_shared_by_different_scales_and_raw_fields(self):
        rule = sample_rule()
        rule["inputs"].update({
            "other": {"label": "其他值", "type": "integer", "decimal_places": 1},
            "raw": {"label": "原始值", "type": "integer"},
        })
        rule["parameters"]["unused"] = {"label": "未引用", "type": "integer",
                                        "value": 8, "source": "示例"}
        condition = rule["branches"][1]["when"]
        rule["branches"][1]["when"] = {"all": [
            condition, {"any": [{**condition, "input": "other"},
                                {"not": {**condition, "input": "raw"}}]}, condition,
        ]}
        rule["outputs"]["amount"] = {"label": "结果值", "type": "integer"}
        for branch in rule["branches"]:
            branch["result"]["amount"] = 0
        rule["default"]["result"]["amount"] = {"param": "minimum"}
        validate(rule)
        expected = "输入 等级值：0.03，输入 其他值：0.3，输入 原始值：3，输出 结果值：3"
        self.assertEqual(parameter_labels(rule), {"minimum": expected, "unused": "8"})
        self.assertIn(f"| 最低值（minimum） | {expected} | 示例 |", describe(rule))

    def test_metadata_changes_preserve_behavior_and_show_version_displays(self):
        before = validate(sample_rule())
        after = copy.deepcopy(before)
        after["version"] = "v2"
        after["inputs"]["level"]["decimal_places"] = 1
        validate(after)
        self.assertEqual(behavior_digest(before), behavior_digest(after))
        report = compare(before, after)
        self.assertEqual(report["coverage"], "complete")
        self.assertEqual(report["counts"]["changed"], 0)
        row = next(row for row in report["rows"] if row["inputs"]["level"] == 1)
        self.assertEqual(format_comparison_inputs(before, after, row),
                         "起点（等级值：0.01） → 目标（等级值：0.1）")
        self.assertIn("起点（等级值：0.01） → 目标（等级值：0.1）", impact(before, after, report))


if __name__ == "__main__":
    unittest.main()
