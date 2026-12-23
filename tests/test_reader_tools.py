"""Regression tests for the embedded explorer and its independent developer gate."""

import copy
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from chartmaker.gate import verify
from chartmaker.history import HISTORY, read_history, snapshot as record
from chartmaker.project import MANIFEST
from chartmaker.reader import embed, embed_project
from tests.test_decimal import sample_rule
from tests.test_reader import FakeStreamlit, LIBRARY, LOAN, snapshot


def files(root):
    return {f.relative_to(root): f.read_bytes() for f in root.rglob("*") if f.is_file()}


class ReaderToolTests(unittest.TestCase):
    def setUp(self):
        self.latest = snapshot("A")
        self.bundle = {"schema": 1, "versions": [self.latest], "working": None}

    def render(self, *, developer=False):
        original = copy.deepcopy(self.bundle)
        st = FakeStreamlit()
        self.assertTrue(embed(st=st, load=lambda: self.bundle, enabled=True, developer=developer),
                        st.errors)
        self.assertEqual(self.bundle, original)
        self.assertEqual(st.payload, {"protocol": 1, "bundle": original,
                                      "developer": developer is True})
        self.assertFalse(st.checkboxes or st.errors)
        return st

    def add_decimal(self):
        self.bundle["working"] = working = copy.deepcopy(self.latest)
        working["id"] = "working"
        rule = sample_rule()
        rule["notes"]["references"] = [LOAN]
        working["rules"][rule["id"]] = rule
        working["states"][rule["id"]] = {
            "business": "unknown", "technical": "needs_review", "backfill": True}
        return rule

    def test_decimal_nullable_and_reference_data_are_preserved_for_the_view(self):
        self.add_decimal()
        loan = self.bundle["working"]["rules"][LOAN]
        loan["inputs"]["member"].update(nullable=True, null_label="未登记")
        loan["inputs"]["flag"] = {"type": "boolean", "label": "有效", "nullable": True}
        loan["inputs"]["age"] = {"type": "duration", "label": "时长", "unit": "hour"}
        current = self.render().payload["bundle"]["working"]
        rule = current["rules"]["sample.level"]
        self.assertEqual(current["states"]["sample.level"],
                         {"business": "unknown", "technical": "needs_review", "backfill": True})
        self.assertEqual(rule["notes"]["references"], [LOAN])
        self.assertEqual(rule["inputs"]["level"]["decimal_places"], 2)
        self.assertEqual(rule["parameters"]["minimum"]["value"], 3)
        self.assertTrue(rule["inputs"]["level"]["nullable"])
        self.assertEqual(current["rules"][LOAN]["inputs"], loan["inputs"])

    def test_simulation_is_enabled_independently_of_workspace_access(self):
        self.add_decimal()
        current = self.bundle["working"]
        for value in (False, 1, "true", None, True):
            with self.subTest(developer=value):
                st = self.render(developer=value)
                self.assertIs(st.payload["developer"], value is True)
                self.assertEqual(st.payload["bundle"]["working"], current)
                self.assertNotIn("workspace", st.payload)

    def test_project_loader_and_developer_gate_are_lazy(self):
        with patch("chartmaker.history.read_history", return_value=self.bundle) as load, \
                patch("chartmaker.gate.verify") as verify_workspace:
            for bad in (False, 1, "true", None):
                st = FakeStreamlit(workspace=True)
                self.assertFalse(embed_project("private", enabled=bad, developer=True, st=st))
                self.assertFalse(st.documents or st.checkboxes or st.errors)
            load.assert_not_called()
            verify_workspace.assert_not_called()
            for value in (False, 1, "true", None, True):
                with self.subTest(developer=value):
                    load.reset_mock()
                    # Even if a checkbox implementation could return True, the
                    # non-boolean developer flags cannot reach that host method.
                    st = FakeStreamlit(workspace=value is not True)
                    self.assertTrue(embed_project("private", enabled=True, developer=value, st=st))
                    self.assertIs(st.payload["developer"], value is True)
                    self.assertEqual(bool(st.checkboxes), value is True)
                    if value is True:
                        self.assertEqual(st.checkboxes[0][:2], ("加载工作区预览", False))
                    self.assertNotIn("workspace", st.payload)
                    load.assert_called_once_with("private")
                    verify_workspace.assert_not_called()

    def test_workspace_checks_latest_without_rewriting_history_or_source(self):
        with TemporaryDirectory() as directory:
            root = Path(directory) / "library"
            shutil.copytree(LIBRARY, root, ignore=shutil.ignore_patterns("__pycache__"))
            record(root, "first")
            manifest = json.loads((root / MANIFEST).read_text())
            (root / "extra.json").write_text(json.dumps(sample_rule()))
            manifest["rules"].append("extra.json")
            (root / MANIFEST).write_text(json.dumps(manifest))
            record(root, "coverage", backfill=["sample.level"])
            before = files(root)
            recorded = read_history(root)
            preview = read_history(root, preview=True)["working"]
            report = verify(root, mode="warn")

            st = FakeStreamlit(workspace=True)
            self.assertTrue(embed_project(root, enabled=True, developer=True, st=st), st.errors)
            self.assertEqual(st.payload["bundle"], recorded)
            self.assertEqual(st.payload["workspace"], {
                "snapshot": preview,
                "review": {
                    "status": report["status"],
                    "pending": [{"rule": row["rule"], "changes": len(row["changes"])}
                                for row in report["rules"] if row["technical"] == "needs_review"],
                    "gaps": len(report["gaps"]),
                },
            })
            self.assertNotIn("sample.level", recorded["versions"][-1]["rules"])
            self.assertIn("sample.level", recorded["working"]["rules"])
            self.assertEqual(preview["rules"], recorded["working"]["rules"])
            self.assertNotIn("extra.json", st.output)
            self.assertNotIn(str(root), st.output)
            self.assertEqual(files(root), before)

            # Corrupt live data must not prevent reading recorded history.
            (root / "extra.json").write_text("invalid-private-contents")
            for developer in (False, True):
                st = FakeStreamlit()
                self.assertTrue(embed_project(root, enabled=True, developer=developer, st=st))
                self.assertEqual(st.payload["bundle"], recorded)
                self.assertNotIn("workspace", st.payload)
            st = FakeStreamlit(workspace=True)
            self.assertFalse(embed_project(root, enabled=True, developer=True, st=st))
            self.assertTrue(st.errors)
            self.assertFalse(st.documents)
            self.assertNotIn(str(root), str(st.errors))
            self.assertNotIn("invalid-private", str(st.errors))
            self.assertEqual((root / HISTORY).read_bytes(), before[Path(HISTORY)])
