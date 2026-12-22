import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from chartmaker.bundle import load_bundle
from chartmaker.timeline import compare_versions, select_pair
from examples.rehearse_warehouse import ACTION, LINKS, SAMPLE, STRUCTURE, rehearse


def files():
    return {path.relative_to(SAMPLE): path.read_bytes() for path in SAMPLE.rglob("*")
            if path.is_file() and "__pycache__" not in path.parts}


class RehearsalTests(unittest.TestCase):
    def test_warning_experiment_matches_recorded_results_and_preserves_sample(self):
        before = files()
        evidence, _ = rehearse()
        self.assertEqual(before, files())
        self.assertEqual(evidence, json.loads((SAMPLE / "results.json").read_bytes()))
        self.assertEqual(evidence["helper_before"], "passed")
        self.assertEqual(evidence["helper_after"], "needs_review")
        self.assertEqual(evidence["parameter_only"]["symbol"], "WAIT_SECONDS")
        self.assertEqual(evidence["skipped_reminder"]["symbol"], "decide")

    def test_offline_history_tracks_behavior_separately_from_backfill(self):
        run = subprocess.run([sys.executable, "-B", "-m", "examples.rehearse_warehouse", "--bundle"],
                             cwd=SAMPLE.parents[1], capture_output=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        with TemporaryDirectory(dir=SAMPLE.parent) as tmp:
            path = Path(tmp) / "offline.json"
            path.write_bytes(run.stdout)
            bundle = load_bundle(path)
        self.assertIsNone(bundle["working"])
        before, after = select_pair(bundle)
        self.assertEqual((before["id"], after["id"]), ("v1", "v2"))
        self.assertNotIn(LINKS, before["rules"])
        self.assertTrue(after["states"][LINKS]["backfill"])
        for version, window in ((before, 259200), (after, 345600)):
            self.assertEqual(version["rules"][ACTION]["parameters"]["window"]["value"], window)
            for state in version["states"].values():
                self.assertEqual((state["technical"], state["business"]), ("reviewed", "pending"))
        for private in (b"policy.py", b"WAIT_SECONDS", b"review_key", b"binding", b"revision"):
            self.assertNotIn(private, run.stdout)
        result = {item["rule"]: item for item in compare_versions(before, after)["rules"]}
        self.assertEqual(result[STRUCTURE]["kind"], "unchanged")
        self.assertEqual(result[LINKS]["kind"], "backfill")
        self.assertIsNone(result[LINKS]["report"])
        self.assertEqual(result[ACTION]["kind"], "changed")
        impact = result[ACTION]["report"]
        self.assertEqual(impact["coverage"], "partial")
        self.assertEqual({
            (item["inputs"]["state"], item["inputs"]["elapsed"],
             item["before"]["result"]["action"], item["after"]["result"]["action"])
            for item in impact["rows"] if item["kind"] == "changed"
        }, {
            (state, elapsed, old, "wait")
            for state, old in (("empty", "skip"), ("partial", "review"), ("broken", "review"))
            for elapsed in (259200, 259201, 345599)
        })
