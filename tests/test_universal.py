"""The standalone distribution must never include a host or a reading bundle."""

import tempfile
from pathlib import Path
import unittest
from zipfile import ZipFile

from chartmaker.universal import ASSETS, asset, export_assets, _srcdoc, project_payload


class UniversalReaderTests(unittest.TestCase):
    def test_allowlist_and_reproducible_zip(self):
        with tempfile.TemporaryDirectory() as tmp:
            first = Path(tmp) / "web.zip"
            second = Path(tmp) / "copy.zip"
            export_assets(first)
            export_assets(second)
            self.assertEqual(first.read_bytes(), second.read_bytes())
            with self.assertRaises(FileExistsError):
                export_assets(first)
            with ZipFile(first) as archive:
                self.assertEqual(set(archive.namelist()),
                                 {"index.html", "reader.css", "engine.js", "reader.js", "boot.js"})
                for name in ASSETS:
                    self.assertEqual(archive.read(name), asset(name))
                    self.assertNotIn(b"library.loan.duration", archive.read(name))
        for invalid in ("../reader.py", "web/boot.js", "history.json", "/index.html", ".chartmaker"):
            with self.assertRaises(ValueError):
                asset(invalid)

    def test_private_document_uses_the_same_resources_and_has_no_external_dependencies(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            history = root / ".chartmaker/history.json"
            history.parent.mkdir()
            example = Path(__file__).resolve().parents[1] / "examples/streamlit_host/library.json"
            history.write_bytes(example.read_bytes())
            data = project_payload(root, developer="true")
            self.assertIs(data["developer"], False)
            document = _srcdoc(data)
            for name in ("reader.css", "engine.js", "reader.js", "boot.js"):
                self.assertIn(asset(name).decode(), document)
            self.assertNotIn('<script src=', document)
            self.assertNotIn('<link rel="stylesheet"', document)
            self.assertNotIn(str(root), document)
            self.assertIn("library.loan.duration", document)
            self.assertNotIn(b"cm-payload", asset("index.html"))
