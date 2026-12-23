"""Cross-check a real npm installation. Invoked by core-smoke.mjs --interop."""

from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys

from chartmaker.bundle import load_bundle, validate_bundle
from chartmaker.compare import compare
from chartmaker.render import describe
from chartmaker.schema import load_catalog
from chartmaker.timeline import compare_versions
from examples.build_library import build

ROOT = Path(__file__).resolve().parents[1]
LOAN = "library.loan.duration"

# The consumer only receives JSON via stdin. Emit an independently modified
# working snapshot so Python checks Node output, not just an echoed fixture.
CONSUMER = """
const fs = require('node:fs');
const cm = require('@xiaomao361/chartmaker-core');
const {history, warehouse} = JSON.parse(fs.readFileSync(0, 'utf8'));
const bundle = cm.parseBundle(history);
const [a, b, c] = bundle.versions;
const rules = [...bundle.versions.map(v => v.rules['library.loan.duration']),
               ...Object.values(warehouse).map(rule => cm.validateRule(rule, warehouse))];
const last = bundle.working = structuredClone(c);
last.id = 'working';
const id = 'library.loan.duration';
last.rules[id] = cm.simulate(last.rules[id], 'standard', 'days', 21);
last.states[id] = {technical:'needs_review', business:'reconfirmation_required', backfill:false};
fs.writeFileSync('node.json', cm.stringifyBundle(bundle), {flag:'wx'});
const result = {
  versions: [cm.compareVersions(a, b), cm.compareVersions(a, c), cm.compareVersions(c, last)],
  warehouse: Object.values(warehouse).map(rule => cm.compare(rule, rule)),
  render: rules.map(rule => [cm.decisionTable(rule), cm.mermaid(rule)]),
};
process.stdout.write(JSON.stringify(result));
"""


def render(rule):
    markdown = describe(rule)
    table = markdown.split("## 决策表\n\n", 1)[1].split("\n\n", 1)[1].split("\n\n## 流程图", 1)[0]
    diagram = markdown.split("\n```mermaid\n", 1)[1].split("\n```", 1)[0]
    return [table + "\n", diagram + "\n"]


def check(cwd):
    history = build()
    warehouse = load_catalog(sorted((ROOT / "examples/warehouse/rules").glob("*.json")))
    request = {"history": json.dumps(history), "warehouse": warehouse}
    proc = subprocess.run(["node", "-e", CONSUMER], input=json.dumps(request), text=True,
                          stdout=subprocess.PIPE, check=True, cwd=cwd, encoding="utf-8", timeout=30)
    a, b, c = history["versions"]
    working = history["working"] = deepcopy(c)
    working["id"] = "working"
    working["rules"][LOAN]["default"]["result"]["days"] = 21
    working["states"][LOAN].update(technical="needs_review", business="reconfirmation_required", backfill=False)
    expected = {
        "versions": [compare_versions(a, b), compare_versions(a, c), compare_versions(c, working)],
        "warehouse": [compare(rule, rule) for rule in warehouse.values()],
        "render": [render(rule) for rule in [*(v["rules"][LOAN] for v in history["versions"]), *warehouse.values()]],
    }

    def equal(name, left, right):
        # Python equality alone would equate true with 1.
        if json.dumps(left, sort_keys=True) != json.dumps(right, sort_keys=True):
            raise AssertionError(f"Node/Python mismatch in {name}")

    equal("reading bundle", load_bundle(cwd / "node.json"), validate_bundle(history))
    result = json.loads(proc.stdout)
    for key, value in expected.items():
        equal(key, result[key], value)
    print("Node ↔ Python: A/B/C + working, 3 warehouse reports and 6 tables/diagrams matched.")


if __name__ == "__main__":
    check(Path(sys.argv[1]))
