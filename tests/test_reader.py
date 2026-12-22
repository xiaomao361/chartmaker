"""Exercise the host boundary without starting Streamlit, a browser or a server."""

import copy
from contextlib import nullcontext
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

from chartmaker.reader import embed
from chartmaker.schema import load_rule


LIBRARY = Path(__file__).resolve().parents[1] / "examples" / "library"
LOAN = "library.loan.duration"


def snapshot(version):
    rule = load_rule(LIBRARY / f"{version}.json")
    return {
        "id": version,
        "project": {
            "name": "图书馆", "overview": f"阅读项目 {version}", "flow": ["选书", "登记借阅"],
            "concepts": ["馆内阅览与外借"], "structure": ["借阅模块"], "relationships": ["会员关联借阅"],
            "modules": [
                {"id": "lending", "name": "外借", "summary": "借阅期限", "questions": [
                    {"id": "term", "question": "借多久？", "rule": LOAN},
                    {"id": "overdue", "question": "超期怎么办？"},
                ]},
                {"id": "stock", "name": "库存", "summary": "馆藏登记", "questions": []},
            ],
        },
        "rules": {LOAN: rule},
        "states": {LOAN: {"business": "pending", "technical": "reviewed", "backfill": False}},
    }


class FakeStreamlit:
    """Only the reader's display and selection operations are available."""

    def __init__(self, choices):
        self.choices = choices
        self.plain, self.labels, self.tables, self.charts, self.errors = [], [], [], [], []

    def radio(self, label, options, *, horizontal):
        self.labels.append(label)
        return options[self.choices.get(label, 0)]

    def selectbox(self, label, options, *, index, format_func):
        self.labels.append(label)
        self.labels.extend(format_func(i) for i in options)
        return options[self.choices.get(label, index)]

    def text(self, value):
        self.plain.append(value)

    def caption(self, value):
        self.labels.append(value)

    def subheader(self, value, *, anchor):
        self.labels.append(value)

    def expander(self, title):
        self.labels.append(title)
        return nullcontext()

    def dataframe(self, rows, *, hide_index):
        self.tables.append(rows)

    def graphviz_chart(self, source):
        self.charts.append(source)

    def error(self, message):
        self.errors.append(message)

    @property
    def output(self):
        return "\n".join(self.plain + [str(table) for table in self.tables])


class ReaderTests(unittest.TestCase):
    def setUp(self):
        self.bundle = {"schema": 1, "versions": [snapshot(x) for x in "ABC"], "working": None}

    def render(self, **choices):
        st = FakeStreamlit(choices)
        original = copy.deepcopy(self.bundle)
        self.assertTrue(embed(enabled=True, load=lambda: self.bundle, st=st), st.errors)
        self.assertEqual(self.bundle, original)
        return st

    def test_only_explicit_true_can_load_or_use_any_host_capability(self):
        load, st = Mock(), Mock()
        with patch.dict(sys.modules, {"streamlit": st}):
            self.assertFalse(embed(load=load))
            for bad in (False, None, 0, 1, "true", "False", ["yes"], {"enabled": True}):
                with self.subTest(enabled=bad):
                    self.assertFalse(embed(enabled=bad, load=load, st=st))
            self.assertFalse(embed(enabled=True, load=None, st=st))
        self.assertEqual(st.mock_calls, [])
        load.assert_not_called()

    def test_bad_loader_and_unapproved_fields_do_not_expose_details(self):
        self.bundle["versions"][0]["project"]["source_path"] = "private-field"
        for load in (Mock(side_effect=ValueError("private-error")), lambda: self.bundle):
            st = FakeStreamlit({})
            self.assertFalse(embed(enabled=True, st=st, load=load))
            self.assertEqual(len(st.errors), 1)
            self.assertNotIn("private", st.errors[0])
            self.assertFalse(st.labels or st.plain or st.charts or st.tables)

    def test_overview_and_historical_snapshots(self):
        st = self.render()
        for text in ("阅读项目 C", "1. 选书", "部分梳理（1/2）", "范围未知", "馆内阅览与外借",
                     "借阅模块", "会员关联借阅"):
            self.assertIn(text, st.output)
        self.assertIn("技术结构与数据关系", st.labels)
        self.assertIn("阅读项目 A", self.render(阅读版本=0).output)
        self.assertIn("判断结果未知", self.render(进入模块=2, 业务问题=1).output)
        self.assertIn("尚无已识别问题", self.render(进入模块=3).output)

    def test_rule_details_from_module_and_index(self):
        st = self.render(阅读版本=0, 进入模块=2)
        for text in ("待确认", "已核对", "未命中（馆藏 等于 仅供阅览） 且 会员 等于 高级会员",
                     "30 天", "借阅办法第 2 条", "仅供阅览的馆藏限制外借", "虚构图书馆借阅办法"):
            self.assertIn(text, st.output)
        self.assertIn('check0 -> check1 [label="未命中"]', st.charts[0])
        self.assertIn("45 天", self.render(阅读版本=1, 进入模块=1).output)

    def test_related_rule_can_be_read_even_without_a_module_question(self):
        current = self.bundle["versions"][-1]
        other = copy.deepcopy(current["rules"][LOAN])
        other.update(id="library.loan.renewal", name="能否续借？")
        current["rules"][other["id"]] = other
        current["states"][other["id"]] = {**current["states"][LOAN], "business": "unknown"}
        current["rules"][LOAN]["notes"]["references"].append(other["id"])
        self.assertIn("能否续借？ · library.loan.renewal", self.render(进入模块=2).output)
        self.assertIn("业务确认：未知", self.render(进入模块=1, 选择规则=1).output)

    def test_working_preview_and_default_comparison_use_distinct_versions(self):
        working = self.bundle["working"] = snapshot("A")
        working["id"] = "working"
        working["states"][LOAN].update(business="reconfirmation_required", technical="needs_review")
        self.assertIn("阅读项目 A", self.render().output)
        self.assertIn("待重新确认", self.render(进入模块=2).output)
        self.assertIn("待复核", self.render(进入模块=2).output)
        self.assertIn("B → C", self.render(阅读内容=1).output)
        self.assertIn("C → 当前工作版", self.render(进入模块=1, 查看规则=1).output)

    def test_arbitrary_comparison_and_first_affected_path(self):
        st = self.render(阅读内容=1, 比较起点=0)
        for text in ("A → C", "完整分析", "结果改变 1 组", "首次命中返回，跳过：阅览限制",
                     "外借：拒绝", "外借：允许"):
            self.assertIn(text, st.output)
        st = self.render(阅读内容=1, 比较终点=1)
        self.assertIn("借期增加 15 天", st.output)
        self.assertIn("B → A", self.render(阅读内容=1, 比较终点=0).output)
        self.bundle["versions"] = self.bundle["versions"][:1]
        self.assertIn("暂无可比较的版本", self.render(阅读内容=1).output)

    def test_backfill_has_no_fabricated_earlier_path(self):
        before, after = self.bundle["versions"][-2:]
        before["rules"].clear()
        before["states"].clear()
        del before["project"]["modules"][0]["questions"][0]["rule"]
        after["states"][LOAN]["backfill"] = True
        st = self.render(阅读内容=1)
        self.assertIn("补录，历史未覆盖", st.output)
        self.assertNotIn("新增规则", st.output)
        self.assertNotIn("查看命中路径", st.labels)

    def test_partial_and_display_only_preserve_limits(self):
        rule = self.bundle["versions"][-1]["rules"][LOAN]
        rule["inputs"]["member"]["values"]["student"] = "学生会员"
        st = self.render(阅读内容=1)
        self.assertIn("部分分析", st.output)
        self.assertIn("新增适用范围 2 组", st.output)
        self.assertIn("未知（会员的取值无效）", st.output)
        rule["inputs"]["active"] = {"type": "boolean", "label": "有效会员"}
        st = self.render(阅读内容=1)
        self.assertIn("仅展示", st.output)
        self.assertIn("无法直接比较", st.output)
        self.assertNotIn("查看命中路径", st.labels)

    def test_untrusted_content_uses_literal_text_cells_and_safe_dot(self):
        malicious = 'x"]; evil [label="<script>\\N</script>"];\n![image](bad)'
        current = self.bundle["versions"][-1]
        rule = current["rules"][LOAN]
        rule["notes"]["description"] = malicious
        rule["branches"][0]["label"] = malicious
        current["project"]["modules"][0]["name"] = malicious
        st = self.render(进入模块=2)
        self.assertIn(malicious, st.plain)
        self.assertNotIn(malicious, st.labels)
        self.assertNotIn("![image]", "".join(st.labels))
        diagram = st.charts[0]
        for fragment in ('x"];', "<script>", "\\N", "\n![image]"):
            self.assertNotIn(fragment, diagram)
        self.assertEqual(diagram.count("shape=diamond"), 2)


if __name__ == "__main__":
    unittest.main()
