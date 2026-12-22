import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from chartmaker.project import (ASSETS, MANIFEST, initialize, instructions_preview,
                                load_project, review)
from chartmaker.schema import RuleError, load_rule
from tests.test_cli import cli


ROOT = Path(__file__).resolve().parents[1]
HOST = ROOT / "examples/library"
RULE = "library.loan.duration"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


class ProjectTests(unittest.TestCase):
    def setUp(self):
        sandbox = TemporaryDirectory(dir=ROOT)
        self.addCleanup(sandbox.cleanup)
        self.root = Path(sandbox.name)
        self.draft = read_json(HOST / MANIFEST)
        for path in self.draft["rules"] + self.draft["sources"]:
            shutil.copyfile(HOST / path, self.root / path)

    def command(self, action, *args):
        result = cli(action, str(self.root), *args)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_from_global_map_to_module_and_review(self):
        initial = self.command("init", str(ASSETS / "project.json"), "--json")
        self.assertEqual(initial["modules"][0]["status"], "none")
        manifest = self.root / MANIFEST
        saved = manifest.read_bytes()
        repeated = cli("init", str(self.root), str(HOST / MANIFEST))
        self.assertEqual(repeated.returncode, 2)
        self.assertEqual(manifest.read_bytes(), saved)
        manifest.write_text(json.dumps(self.draft), encoding="utf-8")
        report = self.command("map", "--json")
        self.assertEqual([m["status"] for m in report["modules"]],
                         ["unknown", "partial", "complete", "none"])
        self.assertEqual(len(report["links"]), 5)
        self.assertEqual([l["symbol"] for l in report["links"] if l["origin"] == "external"],
                         ["desk_offer"])
        result = self.command("review", "test_lending.py", "new.py", "--json")
        self.assertEqual(result["unmatched"], ["new.py"])
        self.assertEqual(result["rules"][RULE], read_json(HOST / "A.json"))
        self.assertEqual({item["module"] for item in result["questions"][RULE]}, {"desk", "loan"})
        self.assertEqual({link["role"] for link in result["links"]},
                         {"implementation", "test", "parameter"})
        self.assertEqual(manifest.read_text(encoding="utf-8"), json.dumps(self.draft))

    def test_untrusted_manifest_and_broken_sources_do_not_initialize(self):
        (self.root / "redirect.json").symlink_to(self.root / "A.json")
        for path in ("../bad.json", "redirect.json", "/etc/hosts", "missing.json"):
            with self.subTest(path=path), self.assertRaises(RuleError):
                initialize(self.root, dict(self.draft, rules=[path]))
        (self.root / "lending.py").write_text("not valid Python", encoding="utf-8")
        with self.assertRaises(RuleError):
            initialize(self.root, self.draft)
        self.assertFalse((self.root / ".chartmaker").exists())

    def test_instructions_preview_preserves_previous_constraints(self):
        agents = self.root / "AGENTS.md"
        fragment = instructions_preview(self.root)
        self.assertFalse(agents.exists())
        original = "# 原有约束\r\n禁止发布。"
        agents.write_bytes(original.encode())
        preview = instructions_preview(self.root)
        self.assertTrue(preview.startswith(original))
        self.assertTrue(preview.endswith(fragment))
        self.assertEqual(agents.read_bytes(), original.encode())
        agents.write_bytes(preview.encode())
        self.assertEqual(instructions_preview(self.root), preview)
        edited = preview.replace("## 业务判断维护", "## 本项目定制")
        agents.write_bytes(edited.encode())
        with self.assertRaises(RuleError):
            instructions_preview(self.root)
        self.assertEqual(agents.read_bytes(), edited.encode())

    def test_reverse_references_include_transitive_cycles_once(self):
        for key, target in (("renew", RULE), ("extend", "renew"), (RULE, "extend")):
            rule = read_json(HOST / "A.json")
            rule.update(id=key)
            rule["notes"]["references"] = [target]
            path = "A.json" if key == RULE else f"{key}.json"
            if key != RULE:
                self.draft["rules"].append(path)
            (self.root / path).write_text(json.dumps(rule), encoding="utf-8")
        initialize(self.root, self.draft)
        report, catalog = load_project(self.root)
        self.assertEqual(report["unlinked"], ["extend", "renew"])
        result = review(report, catalog, ["A.json"])
        self.assertEqual(result["callers"], ["extend", "renew"])
        self.assertEqual(len(result["rules"]), 3)

    def test_record_and_read_back_without_rewriting_the_map(self):
        initialize(self.root, self.draft)
        path = self.root / MANIFEST
        original = path.read_bytes()
        result = self.command("record", "review-1", RULE, "no_change", "--revision", "fixture-A",
                              "--file", "lending.py", "--reason", "只更新注释",
                              "--check", "核对四组输入", "--check", "核对业务参数")
        self.assertEqual(self.command("changes"), [result["entry"]])
        self.assertEqual(result["entry"]["revision"], "fixture-A")
        self.assertEqual(path.read_bytes(), original)

    def test_saved_map_and_skill_starter(self):
        result = cli("map", str(HOST))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, (HOST / "map.md").read_text(encoding="utf-8"))
        manifest = read_json(ASSETS / "project.json")
        rule_path = ASSETS / "rule.json"
        shutil.copyfile(rule_path, self.root / "rule.json")
        manifest["rules"].append("rule.json")
        manifest["modules"][0]["questions"][0]["rule"] = load_rule(rule_path)["id"]
        result = initialize(self.root, manifest)
        self.assertEqual(result["modules"][0]["status"], "complete")
        self.assertEqual(result["unlinked"], [RULE])

    def test_rename_then_remove_association_leaves_visible_gap(self):
        initialize(self.root, self.draft)
        source = self.root / "test_lending.py"
        source.write_text(source.read_text(encoding="utf-8").replace("test_terms", "test_days"),
                          encoding="utf-8")
        result = self.command("review", source.name, "--json")
        self.assertIn("LoanTests.test_days", [link["symbol"] for link in result["links"]])
        source.write_text("def test_days(): pass\n", encoding="utf-8")
        result = self.command("review", source.name, "--json")
        self.assertEqual(result["unmatched"], [source.name])
        self.assertFalse(result["rules"])
        self.assertEqual(self.command("changes"), [])

    def test_library_works_without_chartmaker_imports(self):
        result = subprocess.run([sys.executable, "-B", "-S", "-m", "unittest", "test_lending"],
                                cwd=HOST, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
