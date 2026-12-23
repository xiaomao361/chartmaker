"""Fingerprint explicit Python associations without executing host code."""

import ast
from hashlib import sha256
import json
from operator import itemgetter
import re

from .links import _ROLES, _marker_links, _read
from .paths import project_file, relative_path
from .schema import RuleError, _list, _object, _require, _text


_FIELDS = ("path", "symbol", "role", "origin")
_key = itemgetter(*_FIELDS)


def _digest(text):
    return sha256(text.encode("utf-8")).hexdigest()


def _syntax(value):
    # ast.dump is a diagnostic format: Python 3.15, for instance, hides Load().
    # Keep semantic fields and list order, ignoring offsets and empty extensions.
    if isinstance(value, ast.AST):
        fields = {key: _syntax(item) for key, item in ast.iter_fields(value)
                  if item is not None and item != []}
        return [type(value).__name__, fields]
    if isinstance(value, list):
        return [_syntax(item) for item in value]
    return repr(value)  # preserves bytes, complex constants, Ellipsis, etc.


def _check_digest(value):
    _require(isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value),
             "指纹需要 64 位小写十六进制 SHA-256 摘要")


def validate_fingerprint(value):
    """Validate an archived fingerprint independently of current project files."""
    _object(value, "fingerprint", ("definition", "links"))
    _check_digest(value["definition"])
    _list(value["links"], "fingerprint.links", empty=True)
    seen = set()
    for link in value["links"]:
        _object(link, "fingerprint.link", (*_FIELDS, "digest"))
        _check_digest(link["digest"])
        # Historical review chains can include links from the Node CLI.
        # Live Python source scanning still accepts only .py definitions.
        suffix = relative_path(link["path"]).suffix
        _text(link["symbol"], "symbol")
        symbol = link["symbol"]
        if suffix != ".py":
            _require(suffix in {".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".tsx", ".vue"},
                     "指纹关联文件类型无效")
            symbol = symbol.replace("$", "_")
            symbol = re.sub(r"(?<=[^.])[\u200c\u200d]", "_", symbol)
        _require(all(part.isidentifier() for part in symbol.split(".")), "无效指纹符号")
        _require(link["role"] in _ROLES, "无效指纹角色")
        _require(link["origin"] in ("marker", "external"), "无效指纹来源")
        identity = _key(link)[:3]
        _require(identity not in seen, "重复指纹关联")
        seen.add(identity)


def fingerprint(root, report, catalog, rule_id):
    """Use a validated project index. Only definitions linked to this rule count."""
    _require(rule_id in catalog and rule_id in report["rules"], f"未定义规则 {rule_id}")
    definition = json.dumps(catalog[rule_id], ensure_ascii=False, sort_keys=True,
                            separators=(",", ":"), allow_nan=False)
    indexes = {}
    links = []
    for link in report["links"]:
        if link["rule"] != rule_id:
            continue
        path, symbol = link["path"], link["symbol"]
        at = f"{path}:{link['line']} {symbol}"
        try:
            if path not in indexes:
                index, tokens = _read(project_file(root, path), path)
                # External-only files need not participate in marker discovery.
                expected = [item for item in report["links"]
                            if item["path"] == path and item["origin"] == "marker"]
                if expected:
                    actual = list(_marker_links(path, index, tokens, catalog))
                    marker_key = itemgetter("rule", *_FIELDS)
                    _require(sorted(expected, key=marker_key) == sorted(actual, key=marker_key),
                             f"{path} 标记与项目索引不一致")
                indexes[path] = index
            target = indexes[path].resolve(symbol, at)
            _require(target.line == link["line"], f"{at} 定义位置与项目索引不一致")
            digest = _digest(json.dumps(_syntax(target.node), sort_keys=True, separators=(",", ":")))
        except (RecursionError, OverflowError) as exc:
            raise RuleError(f"{at} 无法解析 Python 定义") from exc
        links.append({**{field: link[field] for field in _FIELDS}, "digest": digest})
    value = {"definition": _digest(definition), "links": sorted(links, key=_key)}
    validate_fingerprint(value)
    return value


def differences(previous, current):
    """Return changes in stable order. None denotes a missing rule."""
    for value in (previous, current):
        if value is not None:
            validate_fingerprint(value)
    if previous is None:
        return [] if current is None else [{"kind": "rule_added"}]
    if current is None:
        return [{"kind": "rule_removed"}]

    changes = []
    if previous["definition"] != current["definition"]:
        changes.append({"kind": "definition_changed"})
    before = {_key(link): link["digest"] for link in previous["links"]}
    after = {_key(link): link["digest"] for link in current["links"]}
    for key in sorted(before.keys() | after.keys()):
        if key not in after:
            kind = "link_removed"
        elif key not in before:
            kind = "link_added"
        elif before[key] != after[key]:
            kind = "link_changed"
        else:
            continue
        changes.append({"kind": kind, **dict(zip(_FIELDS, key))})
    return changes
