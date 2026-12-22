"""Explicit development change records, stored individually in the project."""

import json
import os
import re
import stat
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from .bindings import latest_reviews, validate_binding
from .paths import relative_path
from .schema import RuleError, _id, _list, _object, _require, _text, parse_json


KINDS = ("add", "modify", "delete", "backfill", "no_change")
FIELDS = ("id", "rule", "kind", "reason", "revision", "files", "checks")
_DIR_FLAGS = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
_SAFE_NAME = r"[A-Za-z0-9][A-Za-z0-9_.-]*"
_SUPPORTED = (
    hasattr(os, "O_DIRECTORY") and hasattr(os, "O_NOFOLLOW")
    and {os.open, os.mkdir, os.unlink, os.link} <= os.supports_dir_fd
    and os.link in os.supports_follow_symlinks
    and os.listdir in os.supports_fd
)


def _validate(entry):
    _object(entry, "change", FIELDS, ("binding",))
    _text(entry["id"], "change.id")
    _require(re.fullmatch(_SAFE_NAME, entry["id"]),
             "change.id 必须是安全的单个文件名")
    _id(entry["rule"], "change.rule")
    _require(entry["kind"] in KINDS, "change.kind 无效")
    for key in ("reason", "revision"):
        _text(entry[key], f"change.{key}")
    for key in ("files", "checks"):
        _list(entry[key], f"change.{key}")
        for item in entry[key]:
            _text(item, f"change.{key}")
            if key == "files":
                relative_path(item)
    if "binding" in entry:
        validate_binding(entry)


@contextmanager
def _changes(root, *, create=False):
    """Open directories relative to trusted descriptors without following links."""
    _require(_SUPPORTED, "当前平台不支持变更记录所需的安全文件操作")
    root_fd = os.open(root, _DIR_FLAGS)
    try:
        config_fd = os.open(".chartmaker", _DIR_FLAGS, dir_fd=root_fd)
        try:
            if create:
                try:
                    os.mkdir("changes", dir_fd=config_fd)
                except FileExistsError:
                    pass
            try:
                changes_fd = os.open("changes", _DIR_FLAGS, dir_fd=config_fd)
            except FileNotFoundError:
                if create:
                    raise
                yield None
                return
            try:
                yield changes_fd
            finally:
                os.close(changes_fd)
        finally:
            os.close(config_fd)
    finally:
        os.close(root_fd)


def _read_records(directory):
    records = []
    for filename in sorted(os.listdir(directory)):
        if not filename.endswith(".json"):
            continue
        fd = os.open(filename, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                     dir_fd=directory)
        try:
            _require(stat.S_ISREG(os.fstat(fd).st_mode),
                     f"变更记录 {filename} 必须是普通文件")
            with os.fdopen(fd, encoding="utf-8", closefd=False) as file:
                entry = parse_json(file.read())
        finally:
            os.close(fd)
        _validate(entry)
        _require(filename == entry["id"] + ".json", f"变更记录 {filename} ID 与文件名不一致")
        records.append(entry)
    return records


def load_records(root: Path) -> list[dict]:
    """Load historical entries without requiring their rules to still exist."""
    try:
        with _changes(root) as directory:
            return [] if directory is None else _read_records(directory)
    except (OSError, UnicodeError) as exc:
        raise RuleError(f"读取变更记录失败（{exc}）") from exc


def _publish_json(directory, filename, data):
    payload = (json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")
    temporary = f".{uuid4().hex}.tmp"
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                 0o644, dir_fd=directory)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(payload)
            file.flush()
            os.fsync(file.fileno())
        os.link(temporary, filename, src_dir_fd=directory, dst_dir_fd=directory,
                follow_symlinks=False)
    finally:
        os.unlink(temporary, dir_fd=directory)


def create_json(directory: Path, filename: str, data: dict) -> Path:
    """Publish JSON in an existing directory without replacing any file."""
    _require(isinstance(filename, str) and re.fullmatch(_SAFE_NAME, filename),
             "需要安全的单个文件名")
    _require(_SUPPORTED, "当前平台不支持变更记录所需的安全文件操作")
    try:
        fd = os.open(directory, _DIR_FLAGS)
        try:
            _publish_json(fd, filename, data)
        finally:
            os.close(fd)
    except FileExistsError as exc:
        raise RuleError(f"文件已存在 {filename}") from exc
    except (OSError, ValueError, TypeError) as exc:
        raise RuleError(f"保存 JSON 失败（{exc}）") from exc
    return directory / filename


def record_change(root: Path, entry: dict, known_ids) -> Path:
    """Validate and publish a complete new entry without replacing any file."""
    _validate(entry)
    if entry["kind"] == "delete":
        _require(entry["rule"] not in known_ids, "删除登记要求规则已移除")
    else:
        _require(entry["rule"] in known_ids, "变更登记引用了不存在的规则")
    filename = entry["id"] + ".json"
    try:
        with _changes(root, create=True) as directory:
            # Serialize the read/check/create sequence for competing writers.
            import fcntl
            fcntl.flock(directory, fcntl.LOCK_EX)
            history = _read_records(directory)
            latest_reviews([*history, entry])
            _publish_json(directory, filename, entry)
    except FileExistsError as exc:
        raise RuleError(f"变更记录已存在 {entry['id']}") from exc
    except (OSError, UnicodeError) as exc:
        raise RuleError(f"保存变更记录失败（{exc}）") from exc
    return root / ".chartmaker" / "changes" / filename
