"""The portable reader contract. Never serialize a project index or audit log."""

from pathlib import Path
import re

from .inventory import inventory
from .schema import _list, _object, _require, _text, parse_json, validate

PROJECT_KEYS = ("name", "overview", "flow", "concepts", "structure", "relationships")
# Defense in depth for display fields. Curating human-readable text remains a
# publisher responsibility. Neither host files nor free-form logs are inputs.
_PRIVATE = re.compile(
    r"(?i)(?:\b[a-z]:[\\/]|(?:^|[\s（(：=])(?:/|~[/\\]|\.\.?[/\\])\S+"
    r"|[\w.-]+[/\\][\w./\\-]+\.(?:py|[cm]?[jt]s|vue|sql|env|ini|json|ya?ml)\b"
    r"|(?:api[_-]?key|password|secret|token|密码|密钥)\s*[:=：]\s*\S"
    r"|bearer\s+\S+|-----BEGIN [\w ]*PRIVATE KEY-----|://[^\s/]+:[^\s/]+@)"
)


def _check_text(value):
    if isinstance(value, dict):
        for key, item in value.items():
            _check_text(key)
            _check_text(item)
    elif isinstance(value, list):
        for item in value:
            _check_text(item)
    elif isinstance(value, str):
        _require(not _PRIVATE.search(value), "阅读字段疑似包含内部路径或凭据，请改为可展示的业务说明")


def project_view(report):
    project = {key: report[key] for key in PROJECT_KEYS}
    if "workflows" in report:
        project["workflows"] = report["workflows"]
    project["modules"] = []
    for module in report["modules"]:
        public = {key: module[key] for key in ("id", "name", "summary")}
        public["questions"] = [
            {key: q[key] for key in ("id", "question", "rule") if key in q}
            for q in module["questions"]
        ]
        project["modules"].append(public)
    return project


def validate_snapshot(snapshot, *, working=False):
    _object(snapshot, "snapshot", ("id", "project", "rules", "states"))
    name = snapshot["id"]
    _text(name, "项目版本号")
    _require((name == "working") == working and name == name.strip(), "项目版本号无效或使用保留名 working")
    rules, states = snapshot["rules"], snapshot["states"]
    _require(isinstance(rules, dict) and isinstance(states, dict)
             and states.keys() == rules.keys(), "规则与状态清单不一致")
    for key, rule in rules.items():
        validate(rule, known_ids=rules)
        _require(key == rule["id"], "快照规则 ID 不一致")
        state = states[key]
        _object(state, "state", ("technical", "business", "backfill"))
        _require(state["technical"] in ("needs_review", "reviewed"), "技术状态无效")
        _require(state["business"] in ("pending", "confirmed", "reconfirmation_required", "unknown"),
                 "业务状态无效")
        _require(type(state["backfill"]) is bool, "补录状态无效")

    project = snapshot["project"]
    _object(project, "project", (*PROJECT_KEYS, "modules"), ("workflows",))
    _list(project["modules"], "modules")
    modules = []
    for module in project["modules"]:
        _object(module, "module", ("id", "name", "summary", "questions"))
        # Reuse inventory's ID, reference and coverage checks without exposing entrypoints.
        modules.append({**module, "entrypoints": [module["id"]]})
    inventory(dict(project, modules=modules, schema=1, rules=[], sources=[], external=[]), rules)
    _check_text(snapshot)
    return snapshot


def validate_bundle(bundle):
    _object(bundle, "bundle", ("schema", "versions", "working"))
    _require(type(bundle["schema"]) is int and bundle["schema"] == 1, "不支持的阅读包版本")
    _list(bundle["versions"], "versions", empty=True)
    ids = set()
    for snapshot in bundle["versions"]:
        validate_snapshot(snapshot)
        _require(snapshot["id"] not in ids, "项目版本号重复")
        ids.add(snapshot["id"])
    if bundle["working"] is not None:
        validate_snapshot(bundle["working"], working=True)
    _require(ids or bundle["working"] is not None, "没有可以阅读的版本")
    return bundle


def load_bundle(path):
    """Read one self-contained file. No resolution of references outside this file."""
    return validate_bundle(parse_json(Path(path).read_text(encoding="utf-8")))
