import copy
import json
import shutil
from tempfile import TemporaryDirectory
import unittest

from chartmaker.bundle import validate_bundle
from chartmaker.history import HISTORY, read_history, snapshot
from chartmaker.inventory import inventory, render_map
from chartmaker.project import MANIFEST
from chartmaker.schema import RuleError
from tests.test_cli import ROOT, cli


RULE = "library.loan.duration"


def workflows():
    return [
        {
            "id": "checkout.process", "title": "外借流程", "module": "desk", "start": "begin",
            "nodes": [
                {"id": "begin", "kind": "start", "label": "开始", "rules": []},
                {"id": "check", "kind": "decision", "label": "资料齐备？", "tone": "info",
                 "rules": [RULE]},
                {"id": "record", "kind": "step", "label": "登记", "workflow": "registration",
                 "detail": "填写登记信息"},
                {"id": "retry", "kind": "step", "label": "补充资料", "tone": "warning"},
                {"id": "reject", "kind": "step", "label": "退还", "tone": "danger"},
                {"id": "finish", "kind": "end", "label": "办理完毕", "tone": "success"},
            ],
            "edges": [
                {"from": "begin", "to": "check"},
                {"from": "check", "to": "record", "label": "齐备"},
                {"from": "check", "to": "retry", "label": "可补充"},
                {"from": "check", "to": "reject", "label": "无法补充"},
                {"from": "retry", "to": "check", "label": "补充完成", "back": True},
                {"from": "record", "to": "finish"},
                {"from": "reject", "to": "finish"},
            ],
        },
        {
            "id": "registration", "title": "登记流程", "module": "loan", "start": "begin",
            "nodes": [
                {"id": "begin", "kind": "start", "label": "开始"},
                {"id": "submit", "kind": "step", "label": "保存登记", "tone": "neutral",
                 "workflow": "checkout.process", "rules": [RULE]},
                {"id": "finish", "kind": "end", "label": "完成"},
            ],
            "edges": [{"from": "begin", "to": "submit"}, {"from": "submit", "to": "finish"}],
        },
    ]


class ModuleWorkflowTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory(dir=ROOT)
        self.addCleanup(directory.cleanup)
        self.root = ROOT / directory.name / "library"
        shutil.copytree(ROOT / "examples/library", self.root, ignore=shutil.ignore_patterns("__pycache__"))
        self.manifest_path = self.root / MANIFEST
        self.manifest = json.loads(self.manifest_path.read_bytes())
        self.catalog = {RULE: json.loads((self.root / "A.json").read_bytes())}

    def test_optional_workflows_and_map(self):
        self.assertNotIn("workflows", inventory(self.manifest, self.catalog))
        self.assertEqual(inventory(dict(self.manifest, workflows=[]), self.catalog)["workflows"], [])
        graphs = workflows()
        report = inventory(dict(self.manifest, workflows=graphs), self.catalog)
        self.assertEqual(report["workflows"], graphs)
        self.assertEqual(report["modules"], inventory(self.manifest, self.catalog)["modules"])
        rendered = render_map(report)
        for expected in ("## 模块流程", "外借流程", "登记流程", 'n1{"资料齐备？"}',
                         'n1 -->|"齐备"| n2', 'n3 -.->|"补充完成"| n1', 'n2 --> n5', 'n4 --> n5',
                         "填写登记信息", f"规则：{RULE}", "关联流程：registration"):
            self.assertIn(expected, rendered)

    def test_safe_mermaid_only_generated_identifiers(self):
        graphs = workflows()
        malicious = '"}|]`\nflowchart LR\n<script> & %%'
        graph = graphs[0]
        graph["nodes"][1]["label"] = malicious
        graph["edges"][1]["label"] = malicious
        rendered = render_map(inventory(dict(self.manifest, workflows=graphs), self.catalog))
        diagram = rendered.split("```mermaid\n", 1)[1].split("```", 1)[0]
        self.assertNotIn("<script>", diagram)
        self.assertNotIn("\nflowchart LR\n", diagram)
        self.assertNotIn("%%", diagram)
        self.assertIn("＂}｜]｀", diagram)
        self.assertNotIn('check{"', diagram)

    def test_invalid_graphs_rejected_as_rule_errors(self):
        mutations = {
            "duplicate workflow": lambda gs, g, ns, es: gs.append(copy.deepcopy(g)),
            "missing module": lambda gs, g, ns, es: g.update(module="missing"),
            "invalid workflow id": lambda gs, g, ns, es: g.update(id="!invalid"),
            "extra workflow field": lambda gs, g, ns, es: g.update(source="unknown"),
            "invalid title": lambda gs, g, ns, es: g.update(title=" "),
            "missing start": lambda gs, g, ns, es: g.update(start="missing"),
            "nonstart declared": lambda gs, g, ns, es: g.update(start="check"),
            "repeated start": lambda gs, g, ns, es: ns[1].update(kind="start"),
            "duplicate node": lambda gs, g, ns, es: ns.append(copy.deepcopy(ns[0])),
            "invalid kind": lambda gs, g, ns, es: ns[1].update(kind="parallel"),
            "invalid tone": lambda gs, g, ns, es: ns[1].update(tone="red"),
            "invalid label": lambda gs, g, ns, es: ns[1].update(label=None),
            "invalid detail": lambda gs, g, ns, es: ns[1].update(detail=[]),
            "unknown rule": lambda gs, g, ns, es: ns[1].update(rules=["unknown"]),
            "invalid rule ref": lambda gs, g, ns, es: ns[1].update(rules=[{}]),
            "duplicate rule": lambda gs, g, ns, es: ns[1].update(rules=[RULE, RULE]),
            "invalid rules field": lambda gs, g, ns, es: ns[1].update(rules="bad"),
            "missing workflow": lambda gs, g, ns, es: ns[1].update(workflow="missing"),
            "self workflow": lambda gs, g, ns, es: ns[1].update(workflow=g["id"]),
            "unknown edge endpoint": lambda gs, g, ns, es: es[0].update(to="missing"),
            "duplicate edge": lambda gs, g, ns, es: es.append(copy.deepcopy(es[0])),
            "extra edge field": lambda gs, g, ns, es: es[0].update(tone="warning"),
            "nontrivially invalid edge label": lambda gs, g, ns, es: es[2].update(label=" "),
            "unlabeled decision": lambda gs, g, ns, es: es[2].pop("label"),
            "duplicate decision label": lambda gs, g, ns, es: es[2].update(label=es[1]["label"]),
            "single decision option": lambda gs, g, ns, es: g.update(edges=[es[0], es[1], es[4], es[5], es[6]]),
            "start multiple outgoing": lambda gs, g, ns, es: es.append({"from": "begin", "to": "finish"}),
            "step multiple outgoing": lambda gs, g, ns, es: es.append({"from": "record", "to": "retry"}),
            "end outgoing": lambda gs, g, ns, es: es.append({"from": "finish", "to": "reject"}),
            "missing step outgoing": lambda gs, g, ns, es: es.pop(5),
            "unreachable forward node": lambda gs, g, ns, es: ns.append({"id": "unused", "kind": "end", "label": "不可达"}),
            "unmarked cycle": lambda gs, g, ns, es: es[4].pop("back"),
            "back must be true": lambda gs, g, ns, es: es[4].update(back=False),
            "back must be boolean": lambda gs, g, ns, es: es[4].update(back=1),
            "back requires label": lambda gs, g, ns, es: es[4].pop("label"),
            "back cannot target start": lambda gs, g, ns, es: es[4].update(to="begin"),
            "back cannot self-loop": lambda gs, g, ns, es: es[4].update(to="retry"),
            "back cannot target sibling": lambda gs, g, ns, es: es[4].update(to="record"),
        }
        for name, mutate in mutations.items():
            with self.subTest(name=name):
                graphs = workflows()
                graph = graphs[0]
                mutate(graphs, graph, graph["nodes"], graph["edges"])
                with self.assertRaises(RuleError):
                    inventory(dict(self.manifest, workflows=graphs), self.catalog)
        no_exit = workflows()
        graph = no_exit[0]
        graph["nodes"] = graph["nodes"][:2] + [graph["nodes"][3], graph["nodes"][4]]
        graph["edges"] = [graph["edges"][i] for i in (0, 2, 3, 4)] + [
            {"from": "reject", "to": "check", "back": True, "label": "再核对"}]
        with self.assertRaisesRegex(RuleError, "无法到达结束"):
            inventory(dict(self.manifest, workflows=no_exit), self.catalog)
        # Ending the other branch is insufficient if the rework can never exit.
        trapped = workflows()
        graph = trapped[0]
        graph["nodes"].append({"id": "trap", "kind": "step", "label": "等待"})
        graph["edges"][2]["to"] = "trap"
        graph["edges"][4]["to"] = "trap"
        graph["edges"].append({"from": "trap", "to": "retry"})
        with self.assertRaisesRegex(RuleError, "无法到达结束"):
            inventory(dict(self.manifest, workflows=trapped), self.catalog)

    def test_plain_overlay_history_export_and_new_version(self):
        snapshot(self.root, "initial")
        before = read_history(self.root)
        self.manifest["workflows"] = workflows()
        self.manifest_path.write_text(json.dumps(self.manifest), encoding="utf-8")
        old = (self.root / HISTORY).read_bytes()
        preview = read_history(self.root, preview=True)
        self.assertEqual(preview["working"]["project"]["workflows"], workflows())
        self.assertEqual((self.root / HISTORY).read_bytes(), old)
        self.assertEqual(snapshot(self.root, "initial"), {"action": "coverage_updated", "version": "initial", "count": 1})
        data = read_history(self.root)
        self.assertEqual(data["versions"], before["versions"])
        self.assertNotIn("workflows", data["versions"][0]["project"])
        self.assertEqual(data["working"]["project"]["workflows"], workflows())
        self.assertEqual(snapshot(self.root, "initial")["action"], "unchanged")
        exported = cli("export", str(self.root))
        self.assertEqual(exported.returncode, 0, exported.stderr)
        self.assertEqual(json.loads(exported.stdout), data)
        mapped = cli("map", str(self.root), "--json")
        self.assertEqual(mapped.returncode, 0, mapped.stderr)
        self.assertEqual(json.loads(mapped.stdout)["workflows"], workflows())
        shutil.copyfile(self.root / "B.json", self.root / "A.json")
        self.assertEqual(snapshot(self.root, "next")["action"], "created")
        current = read_history(self.root)
        self.assertEqual(current["versions"][0], before["versions"][0])
        self.assertEqual(current["versions"][-1]["project"]["workflows"], workflows())
        self.assertIsNone(current["working"])

    def test_bundle_revalidates_graph_and_excludes_private_text(self):
        self.manifest["workflows"] = workflows()
        self.manifest_path.write_text(json.dumps(self.manifest), encoding="utf-8")
        snapshot(self.root, "initial")
        bundle = read_history(self.root)
        for target, field, invalid in (
            ("node", "rules", ["missing.rule"]), ("node", "workflow", "missing.flow"),
            ("node", "detail", "src/private.py"), ("edge", "label", "token=sample"),
            ("edge", "back", False),
        ):
            data = copy.deepcopy(bundle)
            graph = data["versions"][0]["project"]["workflows"][0]
            item = graph["nodes"][1] if target == "node" else graph["edges"][4]
            item[field] = invalid
            with self.subTest(field=field), self.assertRaises(RuleError):
                validate_bundle(data)


if __name__ == "__main__":
    unittest.main()
