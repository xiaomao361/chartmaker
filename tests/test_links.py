import tempfile
import textwrap
import unittest
from pathlib import Path

from chartmaker.links import scan_links
from chartmaker.schema import RuleError


_RULE = "library.loan.duration"
_OTHER = "library.loan.eligibility"


class LinksTests(unittest.TestCase):
    def setUp(self):
        project = Path(__file__).resolve().parents[1]
        self.directory = tempfile.TemporaryDirectory(dir=project)
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)

    def source(self, path, source):
        file = self.root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(textwrap.dedent(source).lstrip("\n"), encoding="utf-8")
        return path

    def scan(self, sources, external=None):
        return scan_links(self.root, sources, external or [], {_RULE, _OTHER})

    def test_markers_on_functions_methods_and_named_parameters(self):
        path = self.source("src/loan.py", '''
            # @chartmaker: library.loan.duration role=parameter
            PREMIUM_DAYS: int = 30

            # @chartmaker: library.loan.duration
            # @chartmaker: library.loan.eligibility
            @(\n                unknown_decorator\n            )
            async def choose():
                raise RuntimeError()

            class Loan:
                # @chartmaker: library.loan.duration role=test
                @staticmethod
                def sample():
                    raise RuntimeError()

            text = "# @chartmaker: nonexistent"
            text = """
            # @chartmaker: nonexistent
            """
        ''')
        self.assertEqual(self.scan([path]), [
            {"rule": _RULE, "role": "parameter", "path": path,
             "symbol": "PREMIUM_DAYS", "line": 2, "origin": "marker"},
            {"rule": _RULE, "role": "implementation", "path": path,
             "symbol": "choose", "line": 9, "origin": "marker"},
            {"rule": _OTHER, "role": "implementation", "path": path,
             "symbol": "choose", "line": 9, "origin": "marker"},
            {"rule": _RULE, "role": "test", "path": path,
             "symbol": "Loan.sample", "line": 15, "origin": "marker"},
        ])

    def test_external_unmarked_target_outside_scan_list(self):
        path = self.source("legacy.py", """
            def duration():
                class Old:
                    async def choose(self):
                        raise RuntimeError()
            # @chartmaker: library.loan.eligibility
            def not_scanned(): pass
        """)
        link = {"rule": _RULE, "role": "implementation", "path": path,
                "symbol": "duration.Old.choose"}
        self.assertEqual(self.scan([], [link]), [dict(link, line=3, origin="external")])

    def test_bad_marker_or_missing_target(self):
        for source in (
            "# @chartmaker: nonexistent\ndef choose(): pass\n",
            f"# @chartmaker: {_RULE} role=bad\ndef choose(): pass\n",
            f"# @chartmaker: {_RULE} trailing\ndef choose(): pass\n",
            f"# @chartmaker {_RULE}\ndef choose(): pass\n",
            f"x = 1  # @chartmaker: {_RULE}\ndef choose(): pass\n",
            f"# @chartmaker: {_RULE}\n\ndef choose(): pass\n",
            f"# @chartmaker: {_RULE}\nclass Loan: pass\n",
            f"# @chartmaker: {_RULE}\nA = B = 1\n",
            f"# @chartmaker: {_RULE}\n",
            "def invalid syntax\n",
        ):
            with self.subTest(source=source):
                with self.assertRaises(RuleError):
                    self.scan([self.source("bad.py", source)])

    def test_duplicate_or_ambiguous_marker(self):
        for source in (
            f"# @chartmaker: {_RULE}\n# @chartmaker: {_RULE}\ndef choose(): pass\n",
            f"# @chartmaker: {_RULE}\ndef choose(): pass\ndef choose(): pass\n",
            f"class L:\n    # @chartmaker: {_RULE}\n    def choose(self): pass\nclass L: pass\n",
        ):
            with self.subTest(source=source):
                with self.assertRaises(RuleError):
                    self.scan([self.source("duplicate.py", source)])

    def test_duplicates_and_invalid_external_references(self):
        path = self.source("source.py", f"# @chartmaker: {_RULE}\ndef choose(): pass\n")
        valid = {"rule": _RULE, "role": "implementation", "path": path, "symbol": "choose"}
        for sources, references in (
            ([path, path], []),
            ([path], [valid]),
            ([], [valid, valid]),
            ([], [dict(valid, symbol="missing")]),
            ([], [dict(valid, role="bad")]),
            ([], [dict(valid, rule="missing")]),
            ([], [dict(valid, path="../bad.py")]),
            ([], [dict(valid, path="missing.py")]),
            ([], [dict(valid, extra=True)]),
        ):
            with self.subTest(sources=sources, references=references):
                with self.assertRaises(RuleError):
                    self.scan(sources, references)


if __name__ == "__main__":
    unittest.main()
