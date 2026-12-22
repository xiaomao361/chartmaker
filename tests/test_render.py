import copy
import unittest
from pathlib import Path

from chartmaker.compare import compare
from chartmaker.engine import evaluate
from chartmaker.render import describe, format_inputs, format_result, impact
from chartmaker.schema import load_rule, validate


LIBRARY = Path(__file__).resolve().parents[1] / "examples" / "library"


class RenderTests(unittest.TestCase):
    def setUp(self):
        self.a = load_rule(LIBRARY / "A.json")

    def test_table_exposes_preceding_restrictions_and_parameter_provenance(self):
        rendered = describe(self.a)
        premium = next(line for line in rendered.splitlines()
                       if line.startswith("| 高级会员待遇"))
        default = next(line for line in rendered.splitlines() if " · 默认 |" in line)
        self.assertIn("未命中（馆藏 等于 仅供阅览） 且 会员 等于 高级会员", premium)
        self.assertIn("未命中（会员 等于 高级会员）", default)
        self.assertIn("30 天", premium)
        self.assertIn("借阅办法第 2 条", rendered)
        self.assertIn("## 例外", rendered)
        self.assertIn("check0 -->|未命中| check1", rendered)
        self.assertIn("check0 -->|命中| result0", rendered)

    def test_combination_and_reference_render_in_one_decision_node(self):
        rule = copy.deepcopy(self.a)
        rule["notes"]["references"].append("library.loan.renewal")
        condition = rule["branches"][0]["when"]
        rule["branches"][0]["when"] = {"any": [condition, {"all": [
            {"not": {"input": "member", "op": "eq", "value": "regular"}}, condition,
        ]}]}
        validate(rule, known_ids={"library.loan.renewal"})
        rendered = describe(rule)
        decision = next(line for line in rendered.splitlines() if line.startswith('    check0{"'))
        self.assertIn("或", decision)
        self.assertIn("且", decision)
        self.assertIn("非", decision)
        self.assertEqual(rendered.count('{"'), len(rule["branches"]))
        self.assertIn("library.loan.renewal", rendered)

    def test_impact_explains_value_change_and_skipped_restriction(self):
        b, c = (load_rule(LIBRARY / f"{version}.json") for version in ("B", "C"))
        ab = impact(self.a, b, compare(self.a, b))
        self.assertIn("完整分析", ab)
        self.assertIn("结果改变 1 组", ab)
        self.assertIn("借期增加 15 天", ab)
        ac = impact(self.a, c, compare(self.a, c))
        self.assertIn("结果改变 1 组", ac)
        changed = next(line for line in ac.splitlines()
                       if line.startswith("|") and "结果改变" in line)
        self.assertIn("馆藏：仅供阅览，会员：高级会员", changed)
        self.assertIn("外借：拒绝，借期：不适用", changed)
        self.assertIn("外借：允许", changed)
        self.assertIn("首次命中返回，跳过：阅览限制", ac)
        self.assertEqual(ac.count("\n### "), 1)

    def test_impact_preserves_unknown_and_added_domain(self):
        extended = copy.deepcopy(self.a)
        extended["version"] = "new"
        extended["inputs"]["member"]["values"]["student"] = "学生会员"
        rendered = impact(self.a, extended, compare(self.a, validate(extended)))
        self.assertIn("部分分析", rendered)
        self.assertIn("新增适用范围 2 组", rendered)
        self.assertIn("会员：学生会员", rendered)
        self.assertIn("未知（会员的取值无效）", rendered)

    def test_plain_text_formatting_distinguishes_missing_and_unknown(self):
        inputs = {"collection": ["regular"]}
        self.assertIn("会员：缺失", format_inputs(self.a, inputs))
        result = evaluate(self.a, inputs)
        self.assertIn("未知", format_result(self.a, result))
        self.assertIn("缺少输入 会员", format_result(self.a, result))

    def test_untrusted_text_cannot_add_markup_or_mermaid_nodes(self):
        rule = copy.deepcopy(self.a)
        malicious = '"<script>alert(1)</script>|\n```\n%%{init: evil}%%\n![image](url)'
        rule["notes"]["description"] = malicious
        rule["branches"][0]["label"] = malicious
        rendered = describe(validate(rule))
        self.assertNotIn("<script>", rendered)
        self.assertIn("&lt;script&gt;", rendered)
        self.assertIn(r"\|", rendered)
        self.assertEqual(rendered.count("\n```"), 2)
        diagram = rendered.split("```mermaid\n", 1)[1]
        self.assertNotIn("%%{init:", diagram)
        self.assertIn("＂＜script＞", diagram)
        self.assertEqual(diagram.count('{"'), len(rule["branches"]))


if __name__ == "__main__":
    unittest.main()
