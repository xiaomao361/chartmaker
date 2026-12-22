"""Recreate the synthetic reader resource with the normal project snapshot API."""

import json
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

from chartmaker.history import read_history, snapshot
from chartmaker.project import MANIFEST

EXAMPLES = Path(__file__).resolve().parent
LIBRARY = EXAMPLES / "library"


def build():
    with TemporaryDirectory(dir=EXAMPLES) as tmp:
        root = Path(tmp)
        (root / ".chartmaker").mkdir()
        project = json.loads((LIBRARY / MANIFEST).read_text(encoding="utf-8"))
        # Only the rule definitions are versioned in this scenario.
        # Do not attribute host verification or owner approval to these snapshots.
        project.update(sources=[], external=[], rules=["terms.json"])
        (root / MANIFEST).write_text(json.dumps(project), encoding="utf-8")
        for name in "ABC":
            copyfile(LIBRARY / f"{name}.json", root / "terms.json")
            snapshot(root, name)
        return read_history(root)


if __name__ == "__main__":
    print(json.dumps(build(), ensure_ascii=False, indent=2))
