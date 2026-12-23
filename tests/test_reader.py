"""Exercise the host boundary without starting Streamlit, a browser or a server."""

import copy
import json
import re
from pathlib import Path
from types import SimpleNamespace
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


def payload_from_document(document):
    matches = re.findall(r'<script id="cm-payload" type="application/json">(.*?)</script>',
                         document, flags=re.DOTALL)
    if len(matches) != 1:
        raise AssertionError("Expected exactly one private reader payload")
    return json.loads(matches[0])


class FakeStreamlit:
    """Expose only the host operations required by the reader adapter."""

    def __init__(self, workspace=False):
        self.workspace = workspace
        self.checkboxes, self.documents, self.errors = [], [], []
        self.components = SimpleNamespace(v1=SimpleNamespace(html=self.html))

    def checkbox(self, label, *, value, key):
        self.checkboxes.append((label, value, key))
        return self.workspace

    def html(self, srcdoc, *, height, scrolling):
        self.documents.append((srcdoc, height, scrolling))

    def error(self, message):
        self.errors.append(message)

    @property
    def output(self):
        return self.documents[0][0]

    @property
    def payload(self):
        return payload_from_document(self.output)


class ReaderTests(unittest.TestCase):
    def setUp(self):
        self.bundle = {"schema": 1, "versions": [snapshot(x) for x in "ABC"], "working": None}

    def render(self):
        st = FakeStreamlit()
        original = copy.deepcopy(self.bundle)
        self.assertTrue(embed(enabled=True, load=lambda: self.bundle, st=st), st.errors)
        self.assertEqual(self.bundle, original)
        self.assertEqual(len(st.documents), 1)
        self.assertIsInstance(st.documents[0][1], int)
        self.assertGreater(st.documents[0][1], 0)
        self.assertIs(st.documents[0][2], True)
        self.assertEqual(st.payload, {"protocol": 1, "bundle": original, "developer": False})
        self.assertFalse(st.checkboxes or st.errors)
        return st

    def test_native_iframe_receives_the_same_document_as_legacy_hosts(self):
        legacy = self.render()
        st = FakeStreamlit()
        st.iframe = Mock()
        self.assertTrue(embed(enabled=True, load=lambda: self.bundle, st=st))
        st.iframe.assert_called_once_with(legacy.output, height=920)
        self.assertFalse(st.documents or st.errors)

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
            st = FakeStreamlit()
            self.assertFalse(embed(enabled=True, st=st, load=load))
            self.assertEqual(len(st.errors), 1)
            self.assertNotIn("private", st.errors[0])
            self.assertFalse(st.documents or st.checkboxes)

    def test_overview_and_historical_snapshots_use_one_private_payload(self):
        st = self.render()
        versions = st.payload["bundle"]["versions"]
        self.assertEqual([item["id"] for item in versions], ["A", "B", "C"])
        self.assertEqual([v["project"]["overview"] for v in versions],
                         ["阅读项目 A", "阅读项目 B", "阅读项目 C"])
        self.assertEqual(versions[-1]["project"]["modules"][0]["questions"][0]["rule"], LOAN)
        self.assertNotIn("rule", versions[-1]["project"]["modules"][0]["questions"][1])

    def test_related_rules_are_available_without_a_module_question(self):
        current = self.bundle["versions"][-1]
        other = copy.deepcopy(current["rules"][LOAN])
        other.update(id="library.loan.renewal", name="能否续借？")
        current["rules"][other["id"]] = other
        current["states"][other["id"]] = {**current["states"][LOAN], "business": "unknown"}
        current["rules"][LOAN]["notes"]["references"].append(other["id"])
        self.assertEqual(self.render().payload["bundle"]["versions"][-1], current)

    def test_recorded_working_snapshot_and_historical_versions_remain_distinct(self):
        working = self.bundle["working"] = snapshot("A")
        working["id"] = "working"
        working["states"][LOAN].update(business="reconfirmation_required", technical="needs_review")
        st = self.render()
        self.assertEqual(st.payload["bundle"]["working"], working)
        self.assertNotEqual(st.payload["bundle"]["versions"][-1], working)
        self.assertNotIn("workspace", st.payload)

    def test_backfill_has_no_fabricated_earlier_definition(self):
        before, after = self.bundle["versions"][-2:]
        before["rules"].clear()
        before["states"].clear()
        del before["project"]["modules"][0]["questions"][0]["rule"]
        after["states"][LOAN]["backfill"] = True
        versions = self.render().payload["bundle"]["versions"]
        self.assertNotIn(LOAN, versions[-2]["rules"])
        self.assertTrue(versions[-1]["states"][LOAN]["backfill"])

    def test_untrusted_content_is_escaped_in_html_and_round_trips_as_data(self):
        malicious = '</script><img src=x onerror=alert(1)> & \u2028\u2029'
        current = self.bundle["versions"][-1]
        rule = current["rules"][LOAN]
        rule["notes"]["description"] = malicious
        rule["branches"][0]["label"] = malicious
        current["project"]["modules"][0]["name"] = malicious
        st = self.render()
        self.assertNotIn("<img src=x", st.output)
        raw = re.search(r'<script id="cm-payload" type="application/json">(.*?)</script>',
                        st.output, flags=re.DOTALL).group(1)
        for char in ("<", ">", "&", "\u2028", "\u2029"):
            self.assertNotIn(char, raw)
        content = st.payload["bundle"]["versions"][-1]
        self.assertEqual(content["rules"][LOAN]["notes"]["description"], malicious)
        self.assertEqual(content["project"]["modules"][0]["name"], malicious)


if __name__ == "__main__":
    unittest.main()
