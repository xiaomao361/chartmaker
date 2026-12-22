import copy
from pathlib import Path
import unittest

from chartmaker.inventory import inventory, render_map
from chartmaker.schema import RuleError, load_rule, validate


LIBRARY = Path(__file__).resolve().parents[1] / "examples" / "library"


class InventoryTests(unittest.TestCase):
    def setUp(self):
        loan = load_rule(LIBRARY / "A.json")
        other = copy.deepcopy(loan)
        other["id"] = "library.loan.renewal"
        other["name"] = "续借"
        other["notes"]["references"] = [loan["id"]]
        self.loan_id = loan["id"]
        self.other_id = other["id"]
        self.catalog = {loan["id"]: loan, other["id"]: validate(other, known_ids={loan["id"]})}
        self.manifest = {
            "schema": 1,
            "name": "图书馆",
            "overview": "管理馆藏与借阅",
            "flow": ["查找馆藏", "判断借阅资格", "登记外借"],
            "modules": [
                self.module("m1", [
                    {"id": "q1", "question": "可以外借几天？", "rule": loan["id"]},
                    {"id": "q2", "question": "逾期如何处理？"},
                ]),
                self.module("m2", [
                    {"id": "q3", "question": "借阅期限？", "rule": loan["id"]},
                ]),
                self.module("m3", [{"id": "q4", "question": "何时采购？"}]),
                self.module("m4", []),
                self.module("m5"),
            ],
            "rules": ["rules/loan.json", "rules/renewal.json"],
            "sources": ["docs/manual.md"],
            "external": [],
        }

    @staticmethod
    def module(module_id, questions=None):
        module = {
            "id": module_id,
            "name": "业务 " + module_id,
            "summary": "模块说明",
            "entrypoints": ["application/" + module_id],
        }
        if questions is not None:
            module["questions"] = questions
        return module

    def test_coverage_and_shared_rule_references(self):
        report = inventory(self.manifest, self.catalog)
        rows = [(module["status"], module["covered"], module["total"])
                for module in report["modules"]]
        self.assertEqual(rows, [
            ("partial", 1, 2),
            ("complete", 1, 1),
            ("none", 0, 1),
            ("unknown", 0, None),
            ("unknown", 0, None),
        ])
        self.assertEqual(report["unlisted"], [self.other_id])
        self.assertEqual(report["references"][self.loan_id], [
            {"module": "m1", "question": "q1"},
            {"module": "m2", "question": "q3"},
        ])
        self.assertEqual(report["rules"][self.other_id]["references"], [self.loan_id])

    def test_new_questions_expand_the_scope(self):
        self.manifest["modules"][1]["questions"].append({"id": "q5", "question": "何时免罚？"})
        module = inventory(self.manifest, self.catalog)["modules"][1]
        self.assertEqual((module["status"], module["covered"], module["total"]), ("partial", 1, 2))

    def test_absent_catalog_and_path_lists_are_allowed(self):
        self.manifest["modules"] = [self.module("m1")]
        self.manifest["rules"] = []
        self.manifest["sources"] = []
        report = inventory(self.manifest, {})
        self.assertEqual(report["modules"][0]["status"], "unknown")
        self.assertEqual(report["unlisted"], [])

    def test_dangling_and_repeated_ids_are_rejected(self):
        base = self.manifest
        for question in [
            {"id": "q-new", "question": "新问题", "rule": "library.missing"},
            {"id": "q-new", "question": "重复规则", "rule": self.loan_id},
            {"id": "q3", "question": "重复问题"},
        ]:
            with self.subTest(question=question):
                manifest = copy.deepcopy(base)
                manifest["modules"][0]["questions"].append(question)
                with self.assertRaises(RuleError):
                    inventory(manifest, self.catalog)
        manifest = copy.deepcopy(base)
        manifest["modules"].append(self.module("m1"))
        with self.assertRaisesRegex(RuleError, "重复模块 ID"):
            inventory(manifest, self.catalog)

    def test_invalid_manifest_shapes_are_rejected(self):
        mutations = [
            ("schema", True), ("name", "  "), ("overview", None), ("flow", []),
            ("flow", ["有效步骤", 1]), ("rules", ["", "rules/loan.json"]),
            ("sources", ["duplicate", "duplicate"]), ("external", {}),
            ("modules", []), ("unexpected", 123),
        ]
        for key, value in mutations:
            with self.subTest(key=key, value=value):
                manifest = {**self.manifest, key: value}
                with self.assertRaises(RuleError):
                    inventory(manifest, self.catalog)
        for key, value in [("questions", None), ("entrypoints", [" "]), ("extra", "no")]:
            with self.subTest(key=key, value=value):
                manifest = copy.deepcopy(self.manifest)
                manifest["modules"][0][key] = value
                with self.assertRaises(RuleError):
                    inventory(manifest, self.catalog)

    def test_map_renders_scope_questions_references_and_escapes_markup(self):
        self.manifest["name"] = "<script>alert(1)</script>"
        self.manifest["modules"][0]["questions"][1]["question"] = "恶意|\n[链接](url)"
        rendered = render_map(inventory(self.manifest, self.catalog))
        for text in ("仅限当前已识别", "扩充分母", "部分梳理", "1/2", "约定范围已梳理",
                     "1/1", "未梳理", "0/1", "范围未知", "0/未知", "未关联规则",
                     "m1 / q1", "m2 / q3", "引用规则", "未入清单规则", self.other_id):
            with self.subTest(text=text):
                self.assertIn(text, rendered)
        self.assertIn("&lt;script&gt;", rendered)
        self.assertIn(r"恶意\| \[链接\](url)", rendered)
        self.assertNotIn("<script>", rendered)


if __name__ == "__main__":
    unittest.main()
