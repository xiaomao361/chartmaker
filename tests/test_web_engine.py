"""Differential tests of the portable engine against schema 1, without a browser."""

from copy import deepcopy
import json
from pathlib import Path
import shutil
import subprocess
import unittest

from chartmaker.bundle import load_bundle, validate_bundle
from chartmaker.compare import compare
from chartmaker.consent import behavior_digest
from chartmaker.engine import evaluate
from chartmaker.render import (
    _branch_result, _condition, _domain, _label, format_comparison_inputs,
    format_inputs, format_result, parameter_labels,
)
from chartmaker.schema import MAX_INT, RuleError, load_catalog, parse_number, validate
from chartmaker.timeline import compare_versions
from tests.test_compare import threshold_rule
from tests.test_decimal import sample_rule

ROOT = Path(__file__).resolve().parents[1]
NODE = shutil.which("node")
ENGINE = ROOT / "chartmaker/web/engine.js"
RUNNER = """
const engine = require(process.argv[1]);
if ("ChartmakerEngine" in globalThis) throw Error("CommonJS modified the host global");
const calls = JSON.parse(require("fs").readFileSync(0, "utf8"));
const output = calls.map(([name, ...args]) => {
  const original = JSON.stringify(args);
  let response;
  try {
    const value = engine[name](...args);
    response = {value};
    if (name === "validateBundle" && value !== args[0]) throw Error("replaced bundle");
  } catch (error) {
    response = {error: error.message};
  }
  if (JSON.stringify(args) !== original) throw Error("mutated input in " + name);
  return response;
});
process.stdout.write(JSON.stringify(output));
"""


def run(calls):
    proc = subprocess.run([NODE, "-e", RUNNER, str(ENGINE)], input=json.dumps(calls),
                          capture_output=True, text=True, encoding="utf-8", timeout=20)
    if proc.returncode:
        raise AssertionError(proc.stderr)
    return json.loads(proc.stdout)


def sample_bundle():
    return load_bundle(ROOT / "examples/streamlit_host/library.json")


def nested_rule():
    rule = sample_rule()
    rule["inputs"]["other"] = {"type": "integer", "label": "偏移", "decimal_places": 1}
    rule["inputs"]["flag"] = {"type": "boolean", "label": "开启", "nullable": True}
    rule["outputs"]["amount"] = {"type": "integer", "label": "数量"}
    for branch in rule["branches"]:
        branch["result"]["amount"] = 4
    rule["default"]["result"]["amount"] = {"param": "minimum"}
    rule["branches"][1]["when"] = {"all": [
        rule["branches"][1]["when"],
        {"not": {"input": "flag", "op": "ne", "value": True}},
        {"any": [{"input": "other", "op": "lte", "value": {"param": "minimum"}},
                 {"input": "other", "op": "gt", "value": MAX_INT - 1}]},
    ]}
    return validate(rule)


@unittest.skipUnless(NODE, "The portable reader differential tests require Node.js")
class WebEngineTests(unittest.TestCase):
    def check(self, vectors):
        calls = [call for call, _ in vectors]
        results = run(calls)
        self.assertEqual(len(results), len(vectors))
        for index, ((call, expected), actual) in enumerate(zip(vectors, results)):
            with self.subTest(method=call[0], case=index):
                # Python considers True and 1 equal. Compare typed JSON instead.
                self.assertEqual(json.dumps(actual, sort_keys=True, ensure_ascii=False),
                                 json.dumps({"value": expected}, sort_keys=True, ensure_ascii=False))

    def test_library_golden_vectors_and_warehouse_reports(self):
        expected = json.loads((ROOT / "examples/library/expected.json").read_text(encoding="utf-8"))
        vectors = []
        for snapshot in sample_bundle()["versions"]:
            rule = snapshot["rules"][expected["rule_id"]]
            for case in expected["cases"]:
                vectors.append((["evaluate", rule, case["inputs"]], case["versions"][snapshot["id"]]))
        warehouse = load_catalog((ROOT / "examples/warehouse/rules").glob("*.json"))
        for rule in warehouse.values():
            vectors.append((["compare", rule, rule], compare(rule, rule)))
        self.check(vectors)

    def test_exact_display_and_rejections(self):
        calls, expected = [], []
        for spec in [sample_rule()["inputs"]["level"], {"type": "integer", "decimal_places": 15},
                     {"type": "duration", "unit": "hour", "max": 2}, {"type": "integer"}]:
            for text in ["", None, True, 1, "0", "-0", "  +0.01 ", "2.0", "-0.02", ".2", "0.",
                         "1e-2", "００", "0" * 65, str(MAX_INT), str(MAX_INT + 1), "9.007199254740991",
                         "9.007199254740992", "-9.007199254740991", "-0.000000000000001", "\x852\x85"]:
                calls.append(["parseNumber", spec, text])
                try:
                    value = parse_number(spec, text)
                except RuleError as exc:
                    expected.append({"error": str(exc)})
                else:
                    expected.append({"value": value})
                    calls.append(["label", spec, value])
                    expected.append({"value": _label(spec, value)})
        self.assertEqual(run(calls), expected)

    def test_paths_unknowns_nested_parameters_and_display(self):
        rule = nested_rule()
        vectors = [(["parameterLabels", rule], parameter_labels(rule))]
        for field in rule["inputs"].values():
            vectors.append((["domain", field], _domain(field)))
        for branch in [*rule["branches"], rule["default"]]:
            vectors.append((["branchResult", rule, branch], _branch_result(rule, branch)))
            if "when" in branch:
                vectors.append((["condition", rule, branch["when"]], _condition(rule, branch["when"])))
        for values in [None, [], {}, {"level": True, "extra:input": 10},
                       *[dict(level=x, other=y, flag=z) for x in (None, 1, 2, 3, 11)
                         for y in (2, 5, MAX_INT) for z in (True, False, None)]]:
            record = evaluate(rule, values)
            vectors.extend([(["evaluate", rule, values], record), (["result", rule, record], format_result(rule, record))])
            if isinstance(values, dict):
                vectors.append((["inputs", rule, values], format_inputs(rule, values)))
        self.check(vectors)

    def test_behavior_metadata_resolved_parameters_and_order(self):
        base = nested_rule()
        metadata = deepcopy(base)
        metadata.update(version="next", name="改名")
        metadata["inputs"] = dict(reversed(list(metadata["inputs"].items())))
        metadata["inputs"]["level"]["decimal_places"] = 3
        metadata["inputs"]["other"].update(min=-MAX_INT, max=MAX_INT, nullable=False)
        metadata["branches"][1]["when"]["all"][0]["value"] = 3
        metadata["branches"][1]["when"]["all"].reverse()
        ordered = deepcopy(base)
        ordered["branches"].reverse()
        altered = deepcopy(base)
        altered["parameters"]["minimum"]["value"] = 4
        self.check([(["sameBehavior", base, other], behavior_digest(base) == behavior_digest(validate(other)))
                    for other in [base, metadata, ordered, altered]])

    def test_comparison_sampling_domains_limits_and_scales(self):
        left, right = threshold_rule(2), threshold_rule(31)
        left["inputs"]["elapsed"].update(min=1, max=3)
        right["inputs"]["elapsed"].update(min=30, max=32)
        hours = deepcopy(right)
        hours["inputs"]["elapsed"]["unit"] = hours["parameters"]["threshold"]["unit"] = "hour"
        scaled = sample_rule()
        scaled["inputs"]["level"].update(decimal_places=1, min=-1, max=13, nullable=False)
        enum = next(iter(sample_bundle()["versions"][0]["rules"].values()))
        updated = deepcopy(enum)
        del updated["inputs"]["collection"]["values"]["regular"]
        updated["inputs"]["member"]["values"]["guest"] = "访客"
        vectors = []
        for a, b, limit in [(left, right, 6), (left, hours, 10), (threshold_rule(30), threshold_rule(45), 256),
                            (nested_rule(), nested_rule(), 20), (sample_rule(), scaled, 256),
                            (enum, updated, 256), (enum, enum, 1), (sample_rule(), nested_rule(), 4)]:
            report = compare(validate(a), validate(b), limit)
            vectors.append((["compare", a, b, limit], report))
            for row in report["rows"]:
                vectors.append((["comparisonInputs", a, b, row], format_comparison_inputs(a, b, row)))
        self.check(vectors)
        for error in run([["compare", left, right, n] for n in (0, 10001, 0.5, True, "1")]):
            self.assertIn("error", error)

    def test_index_like_enum_keys_share_the_same_truncated_sample(self):
        rule = sample_rule()
        spec = {"type": "enum", "label": "分区",
                "values": {k: k for k in ("west", "12", "4294967295", "2", "01", "0", "4294967294")}}
        rule["inputs"]["zone"] = spec
        report = compare(validate(rule), rule, limit=4)
        self.assertEqual([r["inputs"]["zone"] for r in report["rows"]], ["0", "2", "12", "4294967294"])
        self.check([(["compare", rule, rule, 4], report), (["domain", spec], _domain(spec))])

    def test_backfill_and_workspace(self):
        bundle = sample_bundle()
        previous = bundle["versions"][-1]
        working = bundle["working"] = deepcopy(previous)
        working["id"] = "working"
        rule = sample_rule()
        working["rules"][rule["id"]] = rule
        working["states"][rule["id"]] = {"backfill": True, "technical": "reviewed", "business": "pending"}
        self.check([(["validateBundle", bundle], validate_bundle(bundle)),
                    (["compareVersions", previous, working], compare_versions(previous, working)),
                    (["compareVersions", working, previous], compare_versions(working, previous)),
                    (["compareVersions", working, working], compare_versions(working, working))])

    def test_single_path_simulation_type_checks_and_immutability(self):
        source = next(iter(sample_bundle()["versions"][0]["rules"].values()))
        candidate = deepcopy(source)
        candidate["default"]["result"]["days"] = 7
        self.check([(["simulate", source, "standard", "days", 7], validate(candidate)),
                    (["compare", source, candidate], compare(source, candidate))])
        for error in run([["simulate", source, *args] for args in [
                ("premium", "days", -1), ("premium", "days", True), ("premium", "days", "7"),
                ("premium", "allowed", None), ("premium", "__proto__", 1), ("missing", "days", 7)]]):
            self.assertIn("error", error)

    def test_broken_references_fields_and_prototype_names(self):
        bundle = sample_bundle()
        first = bundle["versions"][0]
        rule = next(iter(first["rules"].values()))
        rule["inputs"]["constructor"] = {"type": "enum", "label": "示例", "values": {"__proto__": "有效"}}
        values = {"constructor": "__proto__", "collection": "regular", "member": "regular"}
        implicit = {**values, "constructor": "toString"}
        self.check([(["validateBundle", bundle], validate_bundle(bundle)),
                    (["evaluate", rule, values], evaluate(rule, values)),
                    (["evaluate", rule, implicit], evaluate(rule, implicit))])
        calls = []
        for change in [
            lambda s, r: s["project"]["modules"][1]["questions"][0].update(rule="constructor"),
            lambda s, r: s["project"].update(entrypoints=[]),
            lambda s, r: s["states"].clear(),
            lambda s, r: r["branches"][0].update(when={"input": "toString", "op": "eq", "value": True}),
            lambda s, r: r["default"]["result"].update(days={"param": "constructor"}),
            lambda s, r: r["default"]["result"].update(days=MAX_INT + 1),
            lambda s, r: r["inputs"]["member"].update(decimal_places=2),
            lambda s, r: r["notes"].update(references=["missing"]),
            lambda s, r: r["notes"].update(description="archive/sample.py"),
            lambda s, r: r["notes"].update(description="src/decision.mts"),
            lambda s, r: r["notes"].update(description="src/decision.cjs"),
            lambda s, r: r["notes"].update(description="src/Loan.vue"),
            lambda s, r: s["project"].update(name="token=sample"),
            lambda s, r: s["project"].update(overview="(/private/sample)"),
            lambda s, r: r.update(__proto__={}),
        ]:
            invalid = deepcopy(bundle)
            snapshot = invalid["versions"][0]
            change(snapshot, next(iter(snapshot["rules"].values())))
            with self.assertRaises(RuleError):
                validate_bundle(invalid)
            calls.append(["validateBundle", invalid])
        for result in run(calls):
            self.assertIn("error", result)
