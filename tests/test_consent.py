import json
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from chartmaker.consent import behavior_digest, confirm, consent_status
from chartmaker.schema import MAX_INT, RuleError, load_rule, validate


ROOT = Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "examples/library"


class BehaviorDigestTests(unittest.TestCase):
    def setUp(self):
        self.rule = load_rule(EXAMPLE / "A.json")
        self.digest = behavior_digest(self.rule)

    def test_digest_is_stable_and_ignores_descriptions(self):
        self.assertRegex(self.digest, r"^[0-9a-f]{64}$")
        edited = deepcopy(self.rule)
        edited.update(name="改名", version="A.2")
        edited["notes"].update(description="新说明", exceptions=["例外说明"], sources=["新来源"])
        edited["inputs"]["member"].update(label="新标签", values={"premium": "新高级", "regular": "新普通"})
        edited["parameters"]["standard_days"].update(source="新来源", label="新标签")
        edited["outputs"]["allowed"]["labels"] = {"true": "能", "false": "不能"}
        edited["outputs"]["days"].update(null_label="无借期", min=0, max=MAX_INT)
        edited["branches"][0]["label"] = "新标签"
        edited["default"]["label"] = "新标签"
        edited["inputs"] = dict(reversed(list(edited["inputs"].items())))
        self.assertEqual(behavior_digest(validate(edited)), self.digest)

    def test_resolving_parameters_preserves_behavior(self):
        edited = deepcopy(self.rule)
        parameter = edited["parameters"].pop("premium_days")
        edited["parameters"]["renewed_name"] = parameter
        edited["branches"][1]["result"]["days"] = {"param": "renewed_name"}
        edited["default"]["result"]["days"] = 14
        edited["parameters"].pop("standard_days")
        self.assertEqual(behavior_digest(validate(edited)), self.digest)

    def test_behavior_changes_require_reconfirmation(self):
        for snapshot in ("B.json", "C.json"):
            self.assertNotEqual(behavior_digest(load_rule(EXAMPLE / snapshot)), self.digest)
        for modification in (
            lambda rule: rule.update(id="library.other"),
            lambda rule: rule["inputs"]["member"].update(nullable=True),
            lambda rule: rule["inputs"]["member"]["values"].update(new="新等级"),
            lambda rule: rule["outputs"]["days"].update(max=40),
            lambda rule: rule["branches"][0]["when"].update(op="ne"),
            lambda rule: rule["default"]["result"].update(allowed=False),
            lambda rule: rule["branches"].reverse(),
            lambda rule: rule["parameters"]["premium_days"].update(value=31),
        ):
            edited = deepcopy(self.rule)
            modification(edited)
            self.assertNotEqual(behavior_digest(validate(edited)), self.digest)

    def test_nested_conditions_resolve_parameter_and_normalize_child_order(self):
        edited = deepcopy(self.rule)
        edited["inputs"]["elapsed"] = {"label": "已过", "type": "duration", "unit": "day"}
        edited["branches"][0]["when"] = {"not": {"all": [
            edited["branches"][0]["when"],
            {"input": "elapsed", "op": "gte", "value": {"param": "premium_days"}},
        ]}}
        original = behavior_digest(validate(edited))
        operands = edited["branches"][0]["when"]["not"]["all"]
        operands[1]["value"] = 30
        operands.reverse()
        self.assertEqual(behavior_digest(validate(edited)), original)
        operands[0]["value"] = 31
        self.assertNotEqual(behavior_digest(validate(edited)), original)


class ConsentTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory(dir=ROOT)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name) / "project"
        self.root.mkdir()
        self.rule = load_rule(EXAMPLE / "A.json")
        self.path = self.root / ".chartmaker/confirmations" / (self.rule["id"] + ".json")
        self.args = {"owner": "虚构负责人", "evidence": "已明确认可借阅样例",
                     "expected_behavior": behavior_digest(self.rule)}

    def test_pending_is_read_only_and_confirmation_requires_explicit_inputs(self):
        self.assertEqual(consent_status(self.root, self.rule),
                         {"status": "pending", "behavior": self.args["expected_behavior"]})
        for modifications in ({"owner": " "}, {"evidence": ""}, {"owner": None},
                              {"evidence": ["非文本"]}, {"expected_behavior": "0" * 64}):
            with self.subTest(modifications=modifications), self.assertRaises(RuleError):
                confirm(self.root, self.rule, **dict(self.args, **modifications))
        self.assertEqual(list(self.root.iterdir()), [])

    def test_confirm_reconfirm_and_metadata_only_edit(self):
        status = confirm(self.root, self.rule, **self.args)
        self.assertEqual(status, consent_status(self.root, self.rule))
        self.assertEqual(status["status"], "confirmed")
        self.assertEqual(status["owner"], self.args["owner"])
        self.assertEqual(status["evidence"], self.args["evidence"])
        self.assertEqual(status["behavior"], status["confirmed_behavior"])
        self.assertEqual(json.loads(self.path.read_text(encoding="utf-8")),
                         dict(rule=self.rule["id"], owner=self.args["owner"],
                              evidence=self.args["evidence"], behavior=status["behavior"]))
        original = self.path.read_bytes()
        edited = deepcopy(self.rule)
        edited["name"] = "新标题"
        self.assertEqual(consent_status(self.root, validate(edited)), status)
        changed = load_rule(EXAMPLE / "B.json")
        stale = consent_status(self.root, changed)
        self.assertEqual(stale["status"], "reconfirmation_required")
        self.assertEqual(stale["confirmed_behavior"], status["behavior"])
        self.assertEqual(stale["behavior"], behavior_digest(changed))
        with self.assertRaises(RuleError):
            confirm(self.root, changed, **self.args)
        self.assertEqual(self.path.read_bytes(), original)
        renewed = confirm(self.root, changed, **dict(self.args, expected_behavior=stale["behavior"]))
        self.assertEqual(renewed["status"], "confirmed")
        self.assertEqual(consent_status(self.root, self.rule)["status"], "reconfirmation_required")
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])

    def test_malformed_confirmation_is_never_replaced(self):
        self.path.parent.mkdir(parents=True)
        for data in (b"{", b'[{"behavior":1}]', b'\xff',
                     b'{"rule":"wrong","behavior":"invalid","owner":"n","evidence":"e"}',
                     json.dumps(dict(rule=self.rule["id"], behavior="0" * 64,
                                     owner="", evidence="test")).encode()):
            with self.subTest(data=data):
                self.path.write_bytes(data)
                with self.assertRaises(RuleError):
                    consent_status(self.root, self.rule)
                with self.assertRaises(RuleError):
                    confirm(self.root, self.rule, **self.args)
                self.assertEqual(self.path.read_bytes(), data)
        self.path.unlink()
        self.path.mkdir()
        with self.assertRaises(RuleError):
            consent_status(self.root, self.rule)

    def test_storage_refuses_symlinks_and_unsafe_rule_ids(self):
        outside = self.root.parent / "outside"
        outside.mkdir()
        config = self.root / ".chartmaker"
        config.symlink_to(outside, target_is_directory=True)
        for operation in (lambda: consent_status(self.root, self.rule),
                          lambda: confirm(self.root, self.rule, **self.args)):
            with self.assertRaises(RuleError):
                operation()
        config.unlink()
        config.mkdir()
        self.path.parent.symlink_to(outside, target_is_directory=True)
        with self.assertRaises(RuleError):
            confirm(self.root, self.rule, **self.args)
        self.path.parent.unlink()
        self.path.parent.mkdir()
        existing = outside / "existing.json"
        existing.write_text("private", encoding="utf-8")
        for target in (existing, outside / "missing.json"):
            self.path.symlink_to(target)
            with self.assertRaises(RuleError):
                consent_status(self.root, self.rule)
            with self.assertRaises(RuleError):
                confirm(self.root, self.rule, **self.args)
            self.assertTrue(self.path.is_symlink())
            self.path.unlink()
        self.assertEqual(existing.read_text(encoding="utf-8"), "private")
        self.assertEqual(list(outside.iterdir()), [existing])
        with self.assertRaises(RuleError):
            confirm(self.root, dict(self.rule, id="../escape"), **self.args)

    def test_failed_write_preserves_previous_record(self):
        confirm(self.root, self.rule, **self.args)
        original = self.path.read_bytes()
        for operation in ("fsync", "rename"):
            with self.subTest(operation=operation):
                with patch(f"chartmaker.consent.os.{operation}", side_effect=OSError("failure")):
                    with self.assertRaises(RuleError):
                        confirm(self.root, self.rule, **dict(self.args, evidence="新说明"))
                self.assertEqual(self.path.read_bytes(), original)
                self.assertEqual(list(self.path.parent.iterdir()), [self.path])
