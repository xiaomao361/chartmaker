import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from chartmaker.records import create_json, load_records, record_change
from chartmaker.schema import RuleError


ROOT = Path(__file__).resolve().parents[1]
KNOWN_IDS = {"library.loan.duration"}


class ChangeRecordsTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory(dir=ROOT)
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / "project"
        self.config = self.root / ".chartmaker"
        self.changes = self.config / "changes"
        self.config.mkdir(parents=True)
        self.entry = {
            "id": "2026-12-22-1",
            "rule": "library.loan.duration",
            "kind": "modify",
            "reason": "延长借期",
            "revision": "a1b2c3d4",
            "files": ["src/loans.py", "tests/test_loans.py"],
            "checks": ["普通馆藏高级会员用例通过"],
        }

    def test_history_does_not_require_current_rule(self):
        self.assertEqual(load_records(self.root), [])
        for index, kind in enumerate(("add", "modify", "backfill", "no_change", "delete")):
            entry = dict(self.entry, id=f"change-{index}", kind=kind)
            path = record_change(self.root, entry, () if kind == "delete" else KNOWN_IDS)
            self.assertEqual(path, self.changes / f"change-{index}.json")
            self.assertEqual(json.loads(path.read_text(encoding="utf-8")), entry)
        self.assertEqual([entry["kind"] for entry in load_records(self.root)],
                         ["add", "modify", "backfill", "no_change", "delete"])

    def test_invalid_record_and_unknown_rule(self):
        invalid = [
            dict(self.entry, id="../escape"),
            dict(self.entry, id="/absolute"),
            dict(self.entry, id="nested/file"),
            dict(self.entry, id="nested\\file"),
            dict(self.entry, kind="incorrect"),
            dict(self.entry, reason=" "),
            dict(self.entry, revision=""),
            dict(self.entry, files=[]),
            dict(self.entry, files=["../escape"]),
            dict(self.entry, files=["/absolute"]),
            dict(self.entry, files=["C:/absolute"]),
            dict(self.entry, files=["a//b"]),
            dict(self.entry, checks=[]),
            dict(self.entry, checks=[" "]),
            dict(self.entry, checks="passed"),
            dict(self.entry, unexpected="field"),
            {key: value for key, value in self.entry.items() if key != "revision"},
        ]
        for entry in invalid:
            with self.subTest(entry=entry), self.assertRaises(RuleError):
                record_change(self.root, entry, KNOWN_IDS)
        with self.assertRaises(RuleError):
            record_change(self.root, self.entry, ())
        with self.assertRaises(RuleError):
            record_change(self.root, dict(self.entry, kind="delete"), KNOWN_IDS)
        self.assertFalse(self.changes.exists())

    def test_duplicate_id_preserves_original(self):
        path = record_change(self.root, self.entry, KNOWN_IDS)
        original = path.read_bytes()
        with self.assertRaises(RuleError):
            record_change(self.root, dict(self.entry, reason="另一次修改"), KNOWN_IDS)
        self.assertEqual(path.read_bytes(), original)
        self.assertEqual(list(self.changes.iterdir()), [path])

    def test_concurrent_duplicate_id_publishes_one_record(self):
        def attempt(entry):
            try:
                record_change(self.root, entry, KNOWN_IDS)
                return entry
            except RuleError:
                return None

        with ThreadPoolExecutor(max_workers=2) as pool:
            outcomes = list(pool.map(attempt, (self.entry, dict(self.entry, reason="另一次修改"))))
        saved = [entry for entry in outcomes if entry is not None]
        self.assertEqual(len(saved), 1)
        self.assertEqual(load_records(self.root), saved)
        self.assertEqual(len(list(self.changes.iterdir())), 1)

    def test_failed_publication_leaves_no_partial_record(self):
        for operation in ("fsync", "link"):
            with self.subTest(operation=operation):
                with patch(f"chartmaker.records.os.{operation}", side_effect=OSError("failure")):
                    with self.assertRaises(RuleError):
                        record_change(self.root, self.entry, KNOWN_IDS)
                self.assertEqual(list(self.changes.iterdir()), [])

    def test_malformed_history_blocks_loading_and_adding(self):
        self.changes.mkdir()
        path = self.changes / "old.json"
        for data in (b"{", b'{"id":"old","id":"old"}', b"\xff",
                     json.dumps(self.entry).encode()):
            with self.subTest(data=data):
                path.write_bytes(data)
                with self.assertRaises(RuleError):
                    load_records(self.root)
                with self.assertRaises(RuleError):
                    record_change(self.root, self.entry, KNOWN_IDS)
                self.assertEqual(path.read_bytes(), data)
                self.assertEqual(list(self.changes.iterdir()), [path])
        path.unlink()
        path.mkdir()
        with self.assertRaises(RuleError):
            load_records(self.root)

    def test_symlinked_record_or_directory_is_rejected(self):
        outside = self.root.parent / "outside"
        outside.mkdir()
        self.changes.symlink_to(outside, target_is_directory=True)
        with self.assertRaises(RuleError):
            record_change(self.root, self.entry, KNOWN_IDS)
        with self.assertRaises(RuleError):
            load_records(self.root)
        self.assertEqual(list(outside.iterdir()), [])
        self.changes.unlink()
        self.changes.mkdir()
        outside_file = outside / "entry.json"
        outside_file.write_text(json.dumps(self.entry), encoding="utf-8")
        record_path = self.changes / (self.entry["id"] + ".json")
        record_path.symlink_to(outside_file)
        with self.assertRaises(RuleError):
            record_change(self.root, self.entry, KNOWN_IDS)
        with self.assertRaises(RuleError):
            load_records(self.root)
        self.assertEqual(json.loads(outside_file.read_text(encoding="utf-8")), self.entry)
        record_path.unlink()
        self.changes.rmdir()
        self.config.rmdir()
        self.config.symlink_to(outside, target_is_directory=True)
        with self.assertRaises(RuleError):
            record_change(self.root, self.entry, KNOWN_IDS)
        self.assertEqual(list(outside.iterdir()), [outside_file])

    def test_create_json_refuses_overwriting_and_unsafe_names(self):
        path = create_json(self.config, "project.json", {"name": "海图师"})
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), {"name": "海图师"})
        for name in ("project.json", "../escape", "/absolute"):
            with self.subTest(name=name), self.assertRaises(RuleError):
                create_json(self.config, name, {"name": "overwrite"})
        self.assertEqual(list(self.config.iterdir()), [path])
