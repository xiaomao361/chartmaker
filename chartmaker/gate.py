"""Read-only build checks and explicit developer review binding."""

from pathlib import Path

from .bindings import binding, delta, latest_reviews
from .consent import consent_status
from .fingerprints import fingerprint
from .project import load_project
from .records import load_records
from .schema import _require

MODES = ("warn", "strict")
SCOPE = "只检查已登记规则与显式关联。指纹变化提示复核，不能推断业务变化或发现全部新判断。"


def _capture(root, report, catalog, rule_id, previous):
    path = report["rules"].get(rule_id, {}).get("path")
    snapshot = fingerprint(root, report, catalog, rule_id) if path else None
    return binding(rule_id, previous["id"] if previous else None, path, snapshot)


def bind_review(root, report, catalog, rule_id, expected_key):
    """Recompute from the current checkout, rejecting stale or cross-rule keys."""
    previous = latest_reviews(load_records(root)).get(rule_id)
    _require(rule_id in catalog or previous, f"找不到待核对规则 {rule_id}")
    proof = _capture(root, report, catalog, rule_id, previous)
    _require(expected_key == proof["key"], f"{rule_id} 核对码不匹配，请重新检查当前版本")
    return proof


def _business(root, rule):
    if rule is None:
        return None
    try:
        status = consent_status(root, rule)
        # A build report needs the decision and digest, not the owner's evidence.
        return {"status": status["status"], "behavior": status["behavior"]}
    except (ValueError, OSError) as exc:
        return {"status": "unknown", "error": str(exc)}


def _gaps(report):
    gaps = []
    for module in report["modules"]:
        if module["status"] != "complete":
            total = module["total"] if module["total"] is not None else "未知"
            gaps.append(f"{module['name']} 已梳理 {module['covered']}/{total}")
    for key in report["unlisted"]:
        gaps.append(f"{key} 未列入问题清单")
    for key in report["rules"]:
        roles = {link["role"] for link in report["links"] if link["rule"] == key}
        for role, name in [("implementation", "实现"), ("test", "测试")]:
            if role not in roles:
                gaps.append(f"{key} 未关联{name}")
    return gaps


def _inspect(root):
    report, catalog = load_project(root)
    records = load_records(root)
    latest = latest_reviews(records)
    return inspect_index(root, report, catalog, latest)


def inspect_index(root, report, catalog, latest):
    """Inspect one already-loaded project, e.g. when capturing reader state."""
    gaps = _gaps(report)
    rows = []
    for rule_id in sorted(catalog.keys() | latest.keys()):
        previous = latest.get(rule_id)
        if rule_id not in catalog and previous["kind"] == "delete":
            continue
        current = _capture(root, report, catalog, rule_id, previous)
        changes = delta(previous, current)
        for change in changes:
            if change["kind"] == "link_removed":
                gaps.append(f"{rule_id} 原关联已移除 {change['path']} · {change['symbol']}")
        if not previous:
            gaps.append(f"{rule_id} 尚无已绑定的技术核对记录")
        rows.append({
            "rule": rule_id,
            "technical": "needs_review" if changes else "reviewed",
            "baseline": current["previous"],
            "review_key": current["key"],
            "changes": changes,
            "business": _business(root, catalog.get(rule_id)),
        })
    if not rows:
        gaps.append("当前没有可检查的规则")
    return rows, gaps


def verify(root, mode="warn"):
    """Inspect one project. No writes, code imports from the host, or baseline updates."""
    _require(mode in MODES, "检查模式须为 warn 或 strict")
    result = {"mode": mode, "scope": SCOPE, "rules": [], "gaps": []}
    try:
        root = Path(root)
        _require(root.is_dir() and not root.is_symlink(), "项目根目录无效")
        result["rules"], result["gaps"] = _inspect(root)
    except (OSError, ValueError, RecursionError) as exc:
        result.update(status="invalid", error=str(exc))
    else:
        if not result["rules"]:
            result["status"] = "uncovered"
        elif any(row["technical"] == "needs_review" for row in result["rules"]):
            result["status"] = "needs_review"
        else:
            result["status"] = "passed"
    result["exit_code"] = 0 if mode == "warn" else {
        "invalid": 2, "needs_review": 1, "uncovered": 0, "passed": 0,
    }[result["status"]]
    return result


_STATUS = {"passed": "已核对", "needs_review": "需复核", "invalid": "无法校验",
           "uncovered": "无可检查规则"}
_BUSINESS = {"pending": "待确认", "confirmed": "已确认",
             "reconfirmation_required": "待重新确认", "unknown": "确认记录无法读取"}
_CHANGES = {"rule_added": "规则首次核对", "rule_removed": "规则移除",
            "rule_moved": "规则移动", "definition_changed": "规则定义变化",
            "link_added": "关联新增", "link_removed": "关联移除", "link_changed": "定义内容变化"}
_ROLE = {"implementation": "实现", "parameter": "参数", "test": "测试"}


def format_verification(result):
    mode = "警告" if result["mode"] == "warn" else "严格"
    action = "阻断" if result["exit_code"] else "允许继续"
    lines = [f"海图师 · {mode}模式 · {_STATUS[result['status']]} · {action}", result["scope"]]
    if "error" in result:
        lines.append(result["error"])
    for row in result["rules"]:
        base = row["baseline"] or "无"
        tech = "需复核" if row["technical"] == "needs_review" else "已核对"
        lines.append(f"\n{row['rule']} · 技术{tech} · 上次记录 {base}")
        for change in row["changes"]:
            details = [change.get("from"), change["path"], _ROLE.get(change.get("role")),
                       change.get("symbol"), change.get("origin")]
            lines.append("- " + " · ".join([_CHANGES[change["kind"]], *filter(None, details)]))
        if row["changes"]:
            lines.append(f"核对码 {row['review_key']}")
        business = row["business"]
        if business:
            lines.append(f"业务{_BUSINESS[business['status']]} · "
                         + (business.get("behavior") or business["error"]))
    if result["gaps"]:
        lines.extend(["", "覆盖缺口", *["- " + gap for gap in result["gaps"]]])
    return "\n".join(lines)
