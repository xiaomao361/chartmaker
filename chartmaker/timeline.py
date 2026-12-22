"""Compare the project snapshots carried with a Chartmaker release."""

from .compare import compare
from .consent import behavior_digest
from .render import _md, impact
from .schema import RuleError


def select_pair(bundle, before=None, after=None):
    """Choose recorded versions by ID or default to the latest official pair."""
    versions = bundle["versions"]
    if before is None and after is None:
        if len(versions) < 2:
            raise RuleError("至少需要两份正式版本才能默认比较")
        return versions[-2], versions[-1]
    if before is None or after is None:
        raise RuleError("任选版本比较需要同时指定起止版本")
    by_id = {snapshot["id"]: snapshot for snapshot in versions}
    if bundle["working"] is not None:
        by_id["working"] = bundle["working"]
    for version in (before, after):
        if version not in by_id:
            raise RuleError(f"未找到项目版本 {version}")
    return by_id[before], by_id[after]


def compare_versions(before, after):
    """Report definition changes separately from evaluated result differences."""
    left, right = before["rules"], after["rules"]
    rules = []
    for rule_id in sorted(left.keys() | right.keys()):
        report = None
        if rule_id not in left:
            kind = "backfill" if after["states"][rule_id]["backfill"] else "added"
        elif rule_id not in right:
            kind = "backfill" if before["states"][rule_id]["backfill"] else "removed"
        else:
            report = compare(left[rule_id], right[rule_id])
            if behavior_digest(left[rule_id]) == behavior_digest(right[rule_id]):
                kind = "unchanged"
            elif report["coverage"] == "display_only":
                kind = "unknown"
            else:
                kind = "changed"
        rules.append({"rule": rule_id, "kind": kind, "report": report})
    return {"before": before["id"], "after": after["id"], "rules": rules}


def format_comparison(comparison, before, after):
    """Reuse the rule impact renderer with the recorded snapshot definitions."""
    labels = {
        "added": "规则新增",
        "removed": "规则移除",
        "backfill": "规则补录",
        "changed": "行为定义变化",
        "unchanged": "行为定义一致",
        "unknown": "行为定义变化，结果影响未知",
    }
    lines = [
        f"# 项目版本比较 · {_md(comparison['before'])} → {_md(comparison['after'])}",
        "", "这里展示项目记录的版本历史，实际部署情况需另行核实。", "",
    ]
    if not comparison["rules"]:
        lines.append("两版均暂无已记录规则。")
    for item in comparison["rules"]:
        rule_id, kind = item["rule"], item["kind"]
        old = before["rules"].get(rule_id)
        new = after["rules"].get(rule_id)
        rule = new if new is not None else old
        lines.extend([f"## {_md(rule['name'])}（{_md(rule_id)}）", "", f"**{labels[kind]}**", ""])
        if kind == "backfill":
            missing = before["id"] if old is None else after["id"]
            lines.extend([f"项目版本 {_md(missing)} 的记录范围及该规则业务结果未知。", ""])
        elif item["report"] is not None:
            rendered = impact(old, new, item["report"])
            # Nest the rule impact headings under the corresponding project rule.
            lines.extend("##" + line if line.startswith("#") else line
                         for line in rendered.splitlines())
            lines.append("")
    return "\n".join(lines).rstrip() + "\n"
