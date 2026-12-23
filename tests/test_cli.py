import json
from pathlib import Path
import subprocess
import sys
import unittest

from chartmaker import __version__

ROOT = Path(__file__).resolve().parents[1]
A = "examples/library/A.json"
C = "examples/library/C.json"


def cli(*args):
    return subprocess.run(
        [sys.executable, "-B", "-m", "chartmaker", *args],
        cwd=ROOT, capture_output=True, encoding="utf-8", check=False,
    )


class CommandTests(unittest.TestCase):
    def test_version(self):
        result = cli("--version")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), f"chartmaker {__version__}")

    def test_packaged_rules_match_library(self):
        for name in ("A.json", "B.json", "C.json"):
            with self.subTest(name=name):
                self.assertEqual((ROOT / "chartmaker/demo" / name).read_bytes(),
                                 (ROOT / "examples/library" / name).read_bytes())

    def test_demo(self):
        demo = cli("demo")
        self.assertEqual(demo.returncode, 0, demo.stderr)
        self.assertIn("## 决策表", demo.stdout)
        self.assertIn("```mermaid", demo.stdout)
        self.assertIn("借期增加 15 天", demo.stdout)
        self.assertIn("跳过：阅览限制", demo.stdout)
        self.assertEqual(demo.stdout.count("完整分析"), 2)
        saved = ROOT / "examples/library/report.md"
        self.assertEqual(demo.stdout, saved.read_text(encoding="utf-8"))

    def test_json_comparison(self):
        output = cli("compare", A, C, "--json")
        self.assertEqual(output.returncode, 0, output.stderr)
        report = json.loads(output.stdout)
        self.assertEqual(report["after"]["version"], "C")
        self.assertEqual(report["counts"]["changed"], 1)
        self.assertEqual(report["coverage"], "complete")

    def test_unknown_is_reported_to_callers(self):
        output = cli("eval", A, '{"collection":"reference"}')
        self.assertEqual(output.returncode, 1)
        self.assertEqual(json.loads(output.stdout)["issues"], ["missing:member"])

    def test_bad_request_does_not_produce_a_partial_report(self):
        for args in [("check", A, C), ("eval", A, '{"x":1,"x":2}'),
                     ("compare", A, C, "--limit", "100000000000000000")]:
            with self.subTest(args=args):
                output = cli(*args)
                self.assertEqual(output.returncode, 2, output.stderr)
                self.assertEqual(output.stdout, "")
                self.assertNotIn("Traceback", output.stderr)
