import json
import unittest
from datetime import datetime
from pathlib import Path

from chartmaker.engine import evaluate
from chartmaker.schema import load_catalog
from examples.warehouse.policy import classify, decide, elapsed_seconds, observe


ROOT = Path(__file__).resolve().parents[1] / "examples" / "warehouse"
STATES = {"unknown", "empty", "partial", "broken", "complete"}


class WarehouseAcceptanceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cases = json.loads((ROOT / "cases.json").read_text(encoding="utf-8"))
        rules = load_catalog([ROOT / "rules/structure.json", ROOT / "rules/action.json"])
        cls.structure_rule = rules["warehouse.structure"]
        cls.action_rule = rules["warehouse.action"]

    def assert_known(self, rule, inputs, result):
        evaluation = evaluate(rule, inputs)
        self.assertEqual(evaluation["status"], "known")
        self.assertEqual(evaluation["result"], result)
        self.assertEqual(evaluation["issues"], [])

    def assert_unknown(self, rule, inputs, issue):
        self.assertEqual(evaluate(rule, inputs), {
            "status": "unknown",
            "result": None,
            "branch": None,
            "path": [],
            "issues": [issue],
        })

    def test_fixture_schema_and_coverage(self):
        self.assertEqual(self.cases["schema"], 1)
        batches = self.cases["batches"]
        times = self.cases["times"]
        for stage in ("queue", "detail"):
            self.assertEqual({case[stage] for case in batches}, STATES)
        self.assertTrue(any(case["queue"] == "complete" and case["detail"] == "broken"
                            for case in batches))
        for cases in (batches, times):
            identifiers = [case["id"] for case in cases]
            self.assertEqual(len(identifiers), len(set(identifiers)))
        for case in times:
            self.assertEqual(set(case["expected"]), STATES)
        self.assertTrue({0, 259199, 259200, 259201}.issubset(
            {case["elapsed"] for case in times}))

    def test_structure_rule_and_host_agree_on_each_stage(self):
        for case in self.cases["batches"]:
            for stage in ("queue", "detail"):
                with self.subTest(case=case["id"], stage=stage):
                    batch = case["batch"]
                    expected = case[stage]
                    self.assertEqual(classify(batch, stage), expected)
                    self.assert_known(self.structure_rule, observe(batch, stage),
                                      {"state": expected})

    def test_stage_alone_controls_use_of_detail_flag(self):
        queue, detail = self.cases["structure_inputs"]
        self.assertEqual(queue["inputs"]["stage"], "queue")
        self.assertEqual(detail["inputs"], {**queue["inputs"], "stage": "detail"})
        self.assertNotEqual(queue["expected"], detail["expected"])
        for case in (queue, detail):
            self.assert_known(self.structure_rule, case["inputs"], case["expected"])

    def test_elapsed_time_and_action_rule_agree_with_host(self):
        for case in self.cases["times"]:
            arrived_at = datetime.fromisoformat(case["arrived_at"])
            now = datetime.fromisoformat(case["now"])
            event_at = datetime.fromisoformat(case["event_at"])
            with self.subTest(case=case["id"]):
                self.assertLess(event_at, arrived_at)
                elapsed = elapsed_seconds(arrived_at, now)
                self.assertIs(type(elapsed), int)
                self.assertEqual(elapsed, case["elapsed"])
                for state, expected in case["expected"].items():
                    with self.subTest(state=state):
                        self.assertEqual(decide(state, elapsed), expected)
                        self.assert_known(self.action_rule, {"state": state, "elapsed": elapsed},
                                          {"action": expected})

    def test_stage_result_drives_action(self):
        for batch_case in self.cases["batches"]:
            for stage in ("queue", "detail"):
                state = batch_case[stage]
                structure = evaluate(self.structure_rule, observe(batch_case["batch"], stage))
                for time_case in self.cases["times"]:
                    with self.subTest(batch=batch_case["id"], stage=stage, time=time_case["id"]):
                        self.assertEqual(structure["status"], "known")
                        inputs = {"state": structure["result"]["state"], "elapsed": time_case["elapsed"]}
                        self.assert_known(self.action_rule, inputs,
                                          {"action": time_case["expected"][state]})

    def test_missing_structure_inputs_and_unknown_enums_are_unknown(self):
        batch = {"bins": ["B1"], "parcels": ["B1"], "foreign": []}
        valid = observe(batch, "queue")
        for key, spec in self.structure_rule["inputs"].items():
            with self.subTest(field=key, case="missing"):
                missing = valid.copy()
                del missing[key]
                self.assert_unknown(self.structure_rule, missing, f"missing:{key}")
            if spec["type"] == "enum":
                with self.subTest(field=key, case="invalid"):
                    self.assert_unknown(self.structure_rule, {**valid, key: "unsupported"},
                                        f"invalid:{key}")

    def test_invalid_action_inputs_are_unknown(self):
        for inputs, issue in (
            ({"elapsed": 0}, "missing:state"),
            ({"state": "unknown"}, "missing:elapsed"),
            ({"state": "complete"}, "missing:elapsed"),
            ({"state": "unsupported", "elapsed": 259200}, "invalid:state"),
            ({"state": None, "elapsed": 0}, "invalid:state"),
            ({"state": "unknown", "elapsed": -1}, "invalid:elapsed"),
            ({"state": "empty", "elapsed": True}, "invalid:elapsed"),
            ({"state": "partial", "elapsed": 1.5}, "invalid:elapsed"),
            ({"state": "broken", "elapsed": None}, "invalid:elapsed"),
            ({"state": "unknown", "elapsed": 0, "extra": 1}, "unexpected:extra"),
        ):
            with self.subTest(inputs=inputs):
                self.assert_unknown(self.action_rule, inputs, issue)


if __name__ == "__main__":
    unittest.main()
