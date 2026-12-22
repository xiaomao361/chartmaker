import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from chartmaker.fingerprints import differences, fingerprint, validate_fingerprint
from chartmaker.project import MANIFEST, load_project
from chartmaker.schema import RuleError


ROOT = Path(__file__).resolve().parents[1]
HOST = ROOT / "examples/library"
RULE = "library.loan.duration"


class FingerprintTests(unittest.TestCase):
    def setUp(self):
        sandbox = TemporaryDirectory(dir=ROOT)
        self.addCleanup(sandbox.cleanup)
        self.root = Path(sandbox.name)
        (self.root / ".chartmaker").mkdir()
        for name in (MANIFEST, "A.json", "lending.py", "test_lending.py"):
            (self.root / name).write_bytes((HOST / name).read_bytes())
        self.before = self.capture()

    def capture(self):
        return fingerprint(self.root, *load_project(self.root), RULE)

    def replace(self, old, new, name="lending.py"):
        path = self.root / name
        text = path.read_text(encoding="utf-8")
        self.assertIn(old, text)
        path.write_text(text.replace(old, new), encoding="utf-8")

    def test_stable_under_reordering_and_unrelated_changes(self):
        path = self.root / "A.json"
        data = json.loads(path.read_bytes())
        path.write_text(json.dumps(data, sort_keys=True), encoding="utf-8")
        self.replace("STANDARD_DAYS = 14", "PREMIUM_DAYS = 30 # same")
        self.replace("PREMIUM_DAYS = 30\n", "STANDARD_DAYS=14\n")
        self.replace('"""A small', 'raise RuntimeError()\n\ndef helper(): pass\n"""A small')
        (self.root / "generated.py").write_text("invalid!", encoding="utf-8")
        (self.root / ".chartmaker/record.json").write_text("{}", encoding="utf-8")
        self.assertEqual(self.before, self.capture())
        data["branches"].reverse()
        path.write_text(json.dumps(data), encoding="utf-8")
        self.assertEqual(differences(self.before, self.capture()), [{"kind": "definition_changed"}])

    def test_precise_targets(self):
        self.replace("def offer", "@decorator(42)\ndef offer")
        self.replace("PREMIUM_DAYS = 30", "PREMIUM_DAYS: int = 45")
        self.replace("return offer", "return other")
        self.replace("self.assertEqual", "self.assertNotEqual", "test_lending.py")
        changes = differences(self.before, self.capture())
        self.assertEqual([item["symbol"] for item in changes],
                         ["PREMIUM_DAYS", "desk_offer", "offer", "LoanTests.test_terms"])
        self.assertEqual([item["kind"] for item in changes], ["link_changed"] * 4)

    def test_marker_removed_and_stale_report(self):
        report, catalog = load_project(self.root)
        self.replace(f"# @chartmaker: {RULE}\n", "\n")
        with self.assertRaises(RuleError):
            fingerprint(self.root, report, catalog, RULE)
        after = self.capture()
        link = dict(path="lending.py", role="implementation", symbol="offer", origin="marker")
        self.assertEqual(differences(self.before, after), [dict(kind="link_removed", **link)])
        self.assertEqual(differences(after, self.before), [dict(kind="link_added", **link)])
        self.assertEqual(differences(None, after), [{"kind": "rule_added"}])
        self.assertEqual(differences(after, None), [{"kind": "rule_removed"}])
        self.replace("def offer", "def !")
        with self.assertRaises(RuleError):
            fingerprint(self.root, report, catalog, RULE)

    def test_invalid_archive(self):
        first = self.before["links"][0]
        bad = [dict(self.before, extra=None), dict(self.before, definition="A" * 64),
               dict(self.before, links=[first, dict(first, origin="external")]),
               dict(self.before, links=[first, first])]
        for key, value in (("path", "../invalid.py"), ("path", "x.json"), ("symbol", "foo."),
                           ("role", "unknown"), ("origin", None), ("digest", "1" * 63)):
            bad.append(dict(self.before, links=[dict(first, **{key: value})]))
        for archive in bad:
            with self.subTest(archive=archive), self.assertRaises(RuleError):
                validate_fingerprint(archive)
