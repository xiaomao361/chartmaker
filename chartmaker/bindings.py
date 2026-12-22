"""Content-bound technical reviews. A record points to one prior review of its rule."""

from collections import defaultdict
from hashlib import sha256
import json

from .fingerprints import differences, validate_fingerprint
from .paths import relative_path
from .schema import _object, _require, _text


def binding(rule, previous, path, snapshot):
    """The key identifies what was inspected, independent of the new record's text."""
    data = {"schema": 1, "previous": previous, "path": path, "snapshot": snapshot}
    payload = json.dumps([rule, data], sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return {**data, "key": sha256(payload.encode("utf-8")).hexdigest()}


def validate_binding(entry):
    value = entry["binding"]
    _object(value, "binding", ("schema", "previous", "path", "snapshot", "key"))
    _require(type(value["schema"]) is int and value["schema"] == 1, "核对记录版本无效")
    if value["previous"] is not None:
        _text(value["previous"], "binding.previous")
    if entry["kind"] == "delete":
        _require(value["snapshot"] is None and value["path"] is None, "删除记录应标记规则移除")
    else:
        relative_path(value["path"])
        validate_fingerprint(value["snapshot"])
    expected = binding(entry["rule"], value["previous"], value["path"], value["snapshot"])
    _require(expected == value, f"记录 {entry['id']} 与核对码不一致")


def delta(previous, current):
    old = previous["binding"] if previous else {}
    before, after = old.get("snapshot"), current["snapshot"]
    changes = differences(before, after)
    old_path, path = old.get("path"), current["path"]
    if old_path and path and old_path != path:
        changes.append({"kind": "rule_moved", "path": path, "from": old_path})
    for change in changes:
        change.setdefault("path", path or old_path)
    # A first review (or deletion) covers all explicitly associated definitions.
    if bool(before) != bool(after):
        kind = "link_added" if after else "link_removed"
        for link in (after or before)["links"]:
            changes.append({"kind": kind, **{k: v for k, v in link.items() if k != "digest"}})
    return changes


def check_scope(previous, entry):
    changes = delta(previous, entry["binding"])
    _require(changes, f"{entry['rule']} 没有待核对的内容变化")
    missing = {item["path"] for item in changes} - set(entry["files"])
    _require(not missing, f"核对范围缺少文件 {sorted(missing)}")


def latest_reviews(records):
    """Resolve chains without timestamps or filename ordering. Never guess across forks."""
    chains = defaultdict(dict)
    for entry in records:
        if "binding" not in entry:  # P2 registration alone is not evidence for current code.
            continue
        rule = entry["rule"]
        parent = entry["binding"]["previous"]
        _require(parent not in chains[rule], f"{rule} 有冲突的核对记录，请检查合并结果")
        chains[rule][parent] = entry
    latest = {}
    for rule, successors in chains.items():
        parent = None
        while parent in successors:
            entry = successors.pop(parent)
            check_scope(latest.get(rule), entry)
            latest[rule] = entry
            parent = entry["id"]
        _require(not successors, f"{rule} 核对记录断链或存在循环")
    return latest
