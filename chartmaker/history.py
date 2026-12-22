"""Project history and read-only work previews, independent of Git or deployment."""

import json
import os
from pathlib import Path
from uuid import uuid4

from .bindings import latest_reviews
from .bundle import project_view, validate_bundle, validate_snapshot
from .consent import behavior_digest
from .gate import inspect_index
from .paths import project_file
from .project import load_project
from .records import load_records
from .schema import _require, _text, parse_json

HISTORY = ".chartmaker/history.json"


def _read(root):
    path = Path(root) / HISTORY
    if not path.exists() and not path.is_symlink():
        return {"schema": 1, "versions": [], "working": None}
    data = parse_json(project_file(root, HISTORY).read_text(encoding="utf-8"))
    _require(validate_bundle(data)["versions"], "项目历史缺少首份基线")
    return data


def _current(data):
    if data["working"] is not None:
        return data["working"]
    return data["versions"][-1] if data["versions"] else {"rules": {}, "states": {}}


def _working(root, data, backfill):
    report, catalog = load_project(root)
    latest = latest_reviews(load_records(root))
    rows, _ = inspect_index(root, report, catalog, latest)
    old = _current(data)
    marked = set(backfill)
    _require(marked <= catalog.keys(), "补录规则不在当前项目清单中")
    states = {}
    for row in rows:
        key = row["rule"]
        if key not in catalog:
            continue
        known = old["states"].get(key)
        if known:
            _require(key not in marked or known["backfill"], f"{key} 已有正式记录，不能改为补录")
            supplement = known["backfill"]
        else:
            # Only trust a backfill registration bound to the current contents.
            supplement = key in marked or (row["technical"] == "reviewed"
                                          and latest[key]["kind"] == "backfill")
        states[key] = {"technical": row["technical"], "business": row["business"]["status"],
                       "backfill": supplement}
    return validate_snapshot({"id": "working", "project": project_view(report),
                              "rules": catalog, "states": states}, working=True)


def read_history(root, *, preview=False, backfill=()):
    """By default read just the recorded file, even when live sources are absent."""
    data = _read(root)
    if preview:
        data["working"] = _working(root, data, backfill)
    _require(data["versions"] or data["working"], "暂无正式记录，请先建立基线或预览工作版")
    return data


def _business_changed(old, current):
    before, after = old["rules"], current["rules"]
    if before.keys() - after.keys():
        return True
    for key, rule in after.items():
        if key not in before:
            if not current["states"][key]["backfill"]:
                return True
        elif behavior_digest(before[key]) != behavior_digest(rule):
            return True
    return False


def _save(directory, data):
    payload = (json.dumps(validate_bundle(data), ensure_ascii=False, indent=2) + "\n").encode()
    name = f".{uuid4().hex}.tmp"
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644, dir_fd=directory)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, "history.json", src_dir_fd=directory, dst_dir_fd=directory)
    except BaseException:
        os.unlink(name, dir_fd=directory)
        raise


def snapshot(root, version, *, backfill=()):
    """Publish one closeout. Non-behavioral changes update only the current view."""
    _require(os.name == "posix" and hasattr(os, "O_NOFOLLOW"),
             "记录项目历史需要 POSIX 目录操作与文件锁")
    import fcntl

    _text(version, "项目版本号")
    _require(version != "working" and version == version.strip(), "项目版本号无效或使用保留名 working")
    root = Path(root)
    _require(root.is_dir() and not root.is_symlink(), "项目根目录无效")
    directory = os.open(root / ".chartmaker", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(directory, fcntl.LOCK_EX)
        data = _read(root)
        versions = data["versions"]
        current = _working(root, data, backfill)
        if not versions or _business_changed(_current(data), current):
            _require(all(item["id"] != version for item in versions), "项目版本号已使用，不能覆盖历史")
            versions.append(dict(current, id=version))
            data["working"] = None
            action = "created"
        else:
            closed = dict(versions[-1], id="working")
            overlay = None if closed == current else current
            action = "unchanged" if data["working"] == overlay else "coverage_updated"
            data["working"] = overlay
        if action != "unchanged":
            _save(directory, data)
        return {"action": action, "version": versions[-1]["id"], "count": len(versions)}
    finally:
        os.close(directory)
