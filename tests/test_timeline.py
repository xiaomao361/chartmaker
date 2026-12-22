import json
import unittest
from copy import deepcopy
from pathlib import Path

from chartmaker.schema import RuleError, load_rule, validate
from chartmaker.timeline import compare_versions, format_comparison, select_pair


LIBRARY = Path(__file__).resolve().parents[1] / "examples/library"


def snapshot(version, *rules, backfills=()):
    return {
        "id": version,
        "project": {
            "name": "图书馆", "overview": "虚构借阅项目",
            "flow": ["借阅"], "concepts": [], "structure": [],
            "relationships": [], "modules": [],
        },
        "rules": {rule["id"]: rule for rule in rules},
        "states": {
            rule["id"]: {
                "business": "pending", "technical": "reviewed",
                "backfill": rule["id"] in backfills,
            }
            for rule in rules
        },
    }


class TimelineTests(unittest.TestCase):
    def setUp(self):
        self.a, self.b, self.c = (load_rule(LIBRARY / f"{name}.json") for name in "ABC")

    def test_pair_selection_uses_recorded_order_without_git(self):
        bundle = json.loads(json.dumps({
            "schema": 1,
            "versions": [snapshot("2", self.a), snapshot("10", self.b), snapshot("3", self.c)],
            "working": snapshot("working", self.a),
        }))
        first, second = select_pair(bundle)
        self.assertEqual((first["id"], second["id"]), ("10", "3"))
        first, second = select_pair(bundle, "working", "2")
        self.assertEqual((first["id"], second["id"]), ("working", "2"))
        self.assertEqual(second["rules"][self.a["id"]], self.a)

    def test_default_requires_two_formal_versions(self):
        version = snapshot("A", self.a)
        bundle = {"schema": 1, "versions": [version], "working": snapshot("working", self.b)}
        with self.assertRaisesRegex(RuleError, "两份正式版本"):
            select_pair(bundle)
        with self.assertRaisesRegex(RuleError, "同时指定"):
            select_pair(bundle, before="A")
        with self.assertRaisesRegex(RuleError, "未找到"):
            select_pair(bundle, "A", "B")
        self.assertEqual(select_pair(bundle, "A", "working")[0], version)
        bundle["working"] = None
        with self.assertRaisesRegex(RuleError, "未找到"):
            select_pair(bundle, "A", "working")

    def test_parameter_and_order_changes_compute_impacts_in_each_direction(self):
        version_a, version_b = snapshot("v1", self.a), snapshot("v2", self.b)
        for first, second, verb in ((version_a, version_b, "增加"), (version_b, version_a, "减少")):
            with self.subTest(verb=verb):
                comparison = compare_versions(first, second)
                item, = comparison["rules"]
                self.assertEqual(comparison["before"], first["id"])
                self.assertEqual(comparison["after"], second["id"])
                self.assertEqual(item["kind"], "changed")
                self.assertEqual(item["report"]["counts"]["changed"], 1)
                rendered = format_comparison(comparison, first, second)
                self.assertIn(f"借期{verb} 15 天", rendered)
        version_c = snapshot("v3", self.c)
        comparison = compare_versions(version_a, version_c)
        self.assertIn("首次命中返回，跳过：阅览限制",
                      format_comparison(comparison, version_a, version_c))

    def test_description_title_and_order_of_input_fields_do_not_change_behavior(self):
        renamed = deepcopy(self.a)
        renamed["name"] = "外借申请"
        renamed["version"] = "renamed"
        renamed["notes"]["description"] = "精简说明"
        renamed["inputs"] = dict(reversed(list(renamed["inputs"].items())))
        first, second = snapshot("A", self.a), snapshot("working", validate(renamed))
        comparison = compare_versions(first, second)
        item, = comparison["rules"]
        self.assertEqual(item["rule"], self.a["id"])
        self.assertEqual(item["kind"], "unchanged")
        self.assertEqual(item["report"]["counts"]["unchanged"], 4)
        self.assertIn("行为定义一致", format_comparison(comparison, first, second))

    def test_definition_change_can_leave_every_result_unchanged(self):
        renamed_branch = deepcopy(self.a)
        renamed_branch["branches"][0]["id"] = "reference_only"
        first, second = snapshot("A", self.a), snapshot("working", validate(renamed_branch))
        comparison = compare_versions(first, second)
        item, = comparison["rules"]
        self.assertEqual(item["kind"], "changed")
        self.assertEqual(item["report"]["counts"]["unchanged"], 4)
        rendered = format_comparison(comparison, first, second)
        self.assertIn("行为定义变化", rendered)
        self.assertIn("结果不变 4 组", rendered)

    def test_incompatible_rules_report_unknown_results(self):
        incompatible = deepcopy(self.a)
        incompatible["inputs"]["member"] = {"type": "boolean", "label": "高级会员"}
        incompatible["branches"][1]["when"]["value"] = True
        first, second = snapshot("A", self.a), snapshot("working", validate(incompatible))
        comparison = compare_versions(first, second)
        item, = comparison["rules"]
        self.assertEqual(item["kind"], "unknown")
        self.assertEqual(item["report"]["coverage"], "display_only")
        self.assertIn("结果影响未知", format_comparison(comparison, first, second))

    def test_backfills_do_not_claim_historical_addition_or_removal(self):
        ordinary = deepcopy(self.a)
        ordinary["id"] = "ordinary"
        backfilled = deepcopy(self.a)
        backfilled["id"] = "backfilled"
        first = snapshot("A")
        second = snapshot("B", validate(ordinary), validate(backfilled), backfills=["backfilled"])
        for left, right, kind in ((first, second, "added"), (second, first, "removed")):
            with self.subTest(kind=kind):
                comparison = compare_versions(left, right)
                items = {item["rule"]: item for item in comparison["rules"]}
                self.assertEqual(items["ordinary"]["kind"], kind)
                self.assertEqual(items["backfilled"], {
                    "rule": "backfilled", "kind": "backfill", "report": None,
                })
                rendered = format_comparison(comparison, left, right)
                self.assertIn("规则补录", rendered)
                self.assertIn("项目版本 A 的记录范围及该规则业务结果未知", rendered)

    def test_both_versions_with_backfill_still_have_comparable_rules(self):
        first = snapshot("A", self.a, backfills=[self.a["id"]])
        second = snapshot("B", self.b, backfills=[self.b["id"]])
        item, = compare_versions(first, second)["rules"]
        self.assertEqual(item["kind"], "changed")
        self.assertEqual(item["report"]["counts"]["changed"], 1)

    def test_empty_snapshot_comparison_and_markdown_safety(self):
        first, second = snapshot("A"), snapshot("B")
        self.assertIn("两版均暂无已记录规则",
                      format_comparison(compare_versions(first, second), first, second))
        malicious = deepcopy(self.a)
        malicious["name"] = "<img src=x>\n# 注入标题"
        malicious["version"] = "[链接](evil)"
        second = snapshot("B<script>", validate(malicious))
        rendered = format_comparison(compare_versions(first, second), first, second)
        self.assertNotIn("<img", rendered)
        self.assertNotIn("<script>", rendered)
        self.assertNotIn("\n# 注入标题", rendered)
        rendered = format_comparison(
            compare_versions(snapshot("A", self.a), second), snapshot("A", self.a), second,
        )
        self.assertNotIn("[链接](evil)", rendered)
        self.assertIn("&lt;img src=x&gt;", rendered)


if __name__ == "__main__":
    unittest.main()
