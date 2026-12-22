import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path

from chartmaker.engine import evaluate
from chartmaker.schema import MAX_INT, RuleError, load_catalog, load_rule, parse_json, validate

ROOT = Path(__file__).resolve().parents[1]
A = ROOT / "examples/library/A.json"


def interval_rule():
    rule = load_rule(A)
    rule["inputs"] = {
        "active": {"type": "boolean", "label": "有效"},
        "rank": {"type": "integer", "label": "级别", "min": -1, "max": 5, "nullable": True},
        "age": {"type": "duration", "unit": "day", "label": "已过时间"},
    }
    rule["branches"][0]["when"] = {"any": [
        {"not": {"input": "active", "op": "eq", "value": True}},
        {"input": "rank", "op": "eq", "value": None},
    ]}
    rule["branches"][1]["when"] = {"all": [
        {"input": "rank", "op": "gt", "value": 0},
        {"input": "age", "op": "lte", "value": {"param": "premium_days"}},
    ]}
    return validate(rule)


class ValidationTests(unittest.TestCase):
    def test_reject_duplicate_keys_at_parse_time(self):
        for doc in ('{"a":{"id":1,"id":2}}', '{"bad":NaN}', '[] trailing'):
            with self.subTest(doc=doc), self.assertRaises(RuleError):
                parse_json(doc)

    def test_invalid_rules(self):
        for path, bad in (
            (("schema",), True), (("id",), ""), (("notes", "sources"), []),
            (("notes", "references"), ["other.rule"]), (("inputs",), {}),
            (("inputs", "member", "values"), {}), (("outputs", "days", "unit"), "week"),
            (("parameters", "premium_days", "source"), " "),
            (("parameters", "premium_days", "value"), -1),
            (("parameters", "premium_days", "value"), 3.5),
            (("parameters", "premium_days", "value"), MAX_INT + 1),
            (("parameters", "premium_days", "unit"), "hour"),
            (("branches",), []), (("branches", 0, "when"), {"any": []}),
            (("branches", 0, "when", "input"), "missing"),
            (("branches", 0, "when", "op"), "exec"),
            (("branches", 0, "when", "op"), "gte"),
            (("branches", 0, "when", "value"), "other"),
            (("branches", 0, "when", "value"), {"param": "premium_days"}),
            (("default", "id"), "premium"), (("default", "result"), {"allowed": True}),
            (("default", "result", "allowed"), 1), (("default", "result", "days"), True),
            (("default", "result", "days"), {"param": "absent"}),
            (("default", "result", "days"), {"param": "standard_days", "fallback": 14}),
            (("default", "when"), {}), (("comment",), "unknown"),
        ):
            rule = load_rule(A)
            obj = rule
            for key in path[:-1]:
                obj = obj[key]
            obj[path[-1]] = bad
            with self.subTest(path=path, bad=bad), self.assertRaises(RuleError):
                validate(rule)

    def test_explicit_default_required(self):
        rule = load_rule(A)
        del rule["default"]
        with self.assertRaisesRegex(RuleError, "default"):
            validate(rule)

    def test_snapshot_links_resolve_independently_of_order(self):
        with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
            sibling = deepcopy(load_rule(A))
            sibling["id"] = "library.other"
            sibling["notes"]["references"] = ["library.loan.duration"]
            path = Path(tmp) / "other.json"
            path.write_text(json.dumps(sibling), encoding="utf-8")
            self.assertEqual(load_catalog([path, A])[sibling["id"]], sibling)
            with self.assertRaisesRegex(RuleError, "引用"):
                load_catalog([path])
            with self.assertRaisesRegex(RuleError, "重复"):
                load_catalog([A, A])


class EvaluationTests(unittest.TestCase):
    def test_unknown_is_never_default_or_early_match(self):
        rule = load_rule(A)
        for values, issue in [
            (dict(collection="reference"), "missing:member"),
            (dict(collection="regular", member="other"), "invalid:member"),
            (dict(collection="regular", member=None), "invalid:member"),
            (dict(collection="regular", member="regular", extra=True), "unexpected:extra"),
            ([], "invalid_inputs"),
        ]:
            with self.subTest(values=values):
                self.assertEqual(evaluate(rule, values), dict(
                    status="unknown", branch=None, path=[], issues=[issue], result=None))
        known = evaluate(rule, dict(collection="regular", member="regular"))
        self.assertEqual(known["branch"], "standard")

    def test_combinations_null_and_threshold(self):
        rule = interval_rule()
        for active, rank, age, branch in [
            (True, None, 30, "reading_only"), (False, 4, 30, "reading_only"),
            (True, -1, 30, "standard"), (True, 0, 30, "standard"),
            (True, 1, 30, "premium"), (True, 5, 31, "standard"),
            (True, True, 10, None), (1, 3, 5, None), (True, 6, 5, None),
            (True, 2, -1, None), (True, 2, 2.5, None),
        ]:
            with self.subTest(active=active, rank=rank, age=age):
                decision = evaluate(rule, dict(active=active, rank=rank, age=age))
                self.assertEqual(decision["branch"], branch)

    def test_nullable_ordering_and_equality(self):
        rule = interval_rule()
        expr = rule["branches"][0]["when"]["any"][1]
        for op, threshold, hit in [("lt", 2, False), ("gte", 0, False), ("ne", 2, True)]:
            expr.update(op=op, value=threshold)
            decision = evaluate(validate(rule), dict(active=True, rank=None, age=0))
            self.assertEqual(decision["path"][0]["matched"], hit)
        expr.update(op="gt", value=None)
        with self.assertRaises(RuleError):
            validate(rule)
