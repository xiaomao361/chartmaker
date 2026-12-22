"""Voluntary business confirmation, independent of technical checks."""

import hashlib
import json
import os
import re
import stat
from contextlib import ExitStack, contextmanager
from uuid import uuid4

from .schema import MAX_INT, NUMERIC, RuleError, _id, _object, _require, _text, parse_json, resolve


def _canonical(data):
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False,
                      allow_nan=False)


def _domain(spec):
    kind = spec["type"]
    domain = {"type": kind, "nullable": spec.get("nullable", False)}
    if kind == "enum":
        domain["values"] = sorted(spec["values"])
    if kind in NUMERIC:
        domain["min"] = spec.get("min", 0 if kind == "duration" else -MAX_INT)
        domain["max"] = spec.get("max", MAX_INT)
    if kind == "duration":
        domain["unit"] = spec["unit"]
    return domain


def _condition(rule, expression):
    if "not" in expression:
        return {"not": _condition(rule, expression["not"])}
    for operator in ("all", "any"):
        if operator in expression:
            children = [_condition(rule, item) for item in expression[operator]]
            # A pure conjunction or disjunction has no observable child order.
            return {operator: sorted(children, key=_canonical)}
    return {"input": expression["input"], "op": expression["op"],
            "value": resolve(rule, expression["value"])}


def _branch(rule, branch):
    behavior = {"id": branch["id"],
                "result": {key: resolve(rule, value) for key, value in branch["result"].items()}}
    if "when" in branch:
        behavior["when"] = _condition(rule, branch["when"])
    return behavior


def behavior_digest(rule) -> str:
    """Hash a validated definition with resolved operands and observable branch order.

    Descriptive metadata, unused parameters and equivalent explicit defaults are
    omitted. The normalization does not attempt general logical equivalence.
    """
    behavior = {
        "schema": rule["schema"],
        "id": rule["id"],
        "inputs": {key: _domain(spec) for key, spec in rule["inputs"].items()},
        "outputs": {key: _domain(spec) for key, spec in rule["outputs"].items()},
        "branches": [_branch(rule, branch) for branch in rule["branches"]],
        "default": _branch(rule, rule["default"]),
    }
    return hashlib.sha256(_canonical(behavior).encode("utf-8")).hexdigest()


_DIR_FLAGS = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
_SUPPORTED = (
    hasattr(os, "O_DIRECTORY") and hasattr(os, "O_NOFOLLOW")
    and {os.open, os.mkdir, os.rename, os.unlink} <= os.supports_dir_fd
)


@contextmanager
def _directory(root, *, create=False):
    """Use directory descriptors so storage is local to the supplied project."""
    _require(_SUPPORTED, "当前平台不支持确认记录所需的安全文件操作")
    with ExitStack() as stack:
        directory = os.open(root, _DIR_FLAGS)
        stack.callback(os.close, directory)
        for name in (".chartmaker", "confirmations"):
            if create:
                try:
                    os.mkdir(name, dir_fd=directory)
                except FileExistsError:
                    pass
            try:
                directory = os.open(name, _DIR_FLAGS, dir_fd=directory)
            except FileNotFoundError:
                if create:
                    raise
                yield None
                return
            stack.callback(os.close, directory)
        yield directory


def _validate_record(record, rule_id):
    _object(record, "confirmation", ("rule", "behavior", "owner", "evidence"))
    _require(record["rule"] == rule_id, "确认记录规则 ID 与文件名不一致")
    _text(record["behavior"], "confirmation.behavior")
    _require(re.fullmatch(r"[0-9a-f]{64}", record["behavior"]), "确认记录摘要格式无效")
    for key in ("owner", "evidence"):
        _text(record[key], f"confirmation.{key}")


def _read(directory, rule_id):
    if directory is None:
        return None
    try:
        fd = os.open(rule_id + ".json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                     dir_fd=directory)
    except FileNotFoundError:
        return None
    try:
        _require(stat.S_ISREG(os.fstat(fd).st_mode), "确认记录必须是普通文件")
        with os.fdopen(fd, encoding="utf-8", closefd=False) as file:
            record = parse_json(file.read())
    finally:
        os.close(fd)
    _validate_record(record, rule_id)
    return record


def _write(directory, filename, record):
    payload = (_canonical(record) + "\n").encode("utf-8")
    temporary = f".{uuid4().hex}.tmp"
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                 0o644, dir_fd=directory)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(payload)
            file.flush()
            os.fsync(file.fileno())
        os.rename(temporary, filename, src_dir_fd=directory, dst_dir_fd=directory)
    except BaseException:
        os.unlink(temporary, dir_fd=directory)
        raise


def _status(behavior, record):
    if record is None:
        return {"status": "pending", "behavior": behavior}
    return {
        "status": "confirmed" if record["behavior"] == behavior else "reconfirmation_required",
        "behavior": behavior,
        "confirmed_behavior": record["behavior"],
        "owner": record["owner"],
        "evidence": record["evidence"],
    }


def consent_status(root, rule) -> dict:
    """Read the last explicit confirmation without modifying project state."""
    _id(rule["id"], "rule.id")
    try:
        with _directory(root) as directory:
            return _status(behavior_digest(rule), _read(directory, rule["id"]))
    except (OSError, UnicodeError) as exc:
        raise RuleError(f"读取业务确认失败（{exc}）") from exc


def confirm(root, rule, *, owner, evidence, expected_behavior) -> dict:
    """Record explicit owner approval of exactly the reviewed business definition."""
    rule_id = rule["id"]
    _id(rule_id, "rule.id")
    behavior = behavior_digest(rule)
    _require(expected_behavior == behavior, "业务摘要已变化，请重新核对后确认")
    record = {"rule": rule_id, "behavior": behavior, "owner": owner, "evidence": evidence}
    _validate_record(record, rule_id)
    try:
        with _directory(root, create=True) as directory:
            # A corrupt or linked record must be surfaced before any replacement.
            _read(directory, rule_id)
            _write(directory, rule_id + ".json", record)
    except (OSError, UnicodeError) as exc:
        raise RuleError(f"保存业务确认失败（{exc}）") from exc
    return _status(behavior, record)
