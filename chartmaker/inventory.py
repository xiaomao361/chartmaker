"""Project map and coverage of explicitly identified business questions."""

from .render import _md
from .schema import _id, _list, _object, _require, _text
from .workflows import validate_workflows, workflow_markdown


_STATUS = {
    "unknown": "范围未知",
    "none": "未梳理",
    "partial": "部分梳理",
    "complete": "约定范围已梳理",
}
_SCOPE = "覆盖仅限当前已识别问题清单。新增发现的问题会扩充分母。"


def _texts(values, at, *, empty=False, unique=False):
    _list(values, at, empty=empty)
    for value in values:
        _text(value, at)
    if unique:
        _require(len(set(values)) == len(values), f"{at} 存在重复项")


def inventory(manifest, catalog):
    """Validate a project manifest and report coverage against a validated rule catalog."""
    keys = ("schema", "name", "overview", "flow", "modules", "rules", "sources", "external")
    details = ("concepts", "structure", "relationships")
    _object(manifest, "project", keys, (*details, "workflows"))
    for key in details:
        _texts(manifest.get(key, []), "project." + key, empty=True)
    _require(type(manifest["schema"]) is int and manifest["schema"] == 1,
             "project 仅支持 schema 1")
    for key in ("name", "overview"):
        _text(manifest[key], f"project.{key}")
    _texts(manifest["flow"], "project.flow")
    _list(manifest["modules"], "project.modules")
    for key in ("rules", "sources"):
        _texts(manifest[key], f"project.{key}", empty=True, unique=True)
    _list(manifest["external"], "project.external", empty=True)

    modules = []
    module_ids = set()
    question_ids = set()
    references = {rule_id: [] for rule_id in catalog}
    for index, module in enumerate(manifest["modules"]):
        at = f"project.modules[{index}]"
        _object(module, at, ("id", "name", "summary", "entrypoints"), ("questions",))
        module_id = module["id"]
        _id(module_id, at + ".id")
        _require(module_id not in module_ids, f"{at} 重复模块 ID {module_id}")
        module_ids.add(module_id)
        for key in ("name", "summary"):
            _text(module[key], f"{at}.{key}")
        _texts(module["entrypoints"], at + ".entrypoints", unique=True)
        _list(module.get("questions", []), at + ".questions", empty=True)

        questions = []
        linked = set()
        for qindex, question in enumerate(module.get("questions", [])):
            qat = f"{at}.questions[{qindex}]"
            _object(question, qat, ("id", "question"), ("rule",))
            question_id = question["id"]
            _id(question_id, qat + ".id")
            _require(question_id not in question_ids, f"{qat} 重复问题 ID {question_id}")
            question_ids.add(question_id)
            _text(question["question"], qat + ".question")
            if "rule" in question:
                rule_id = question["rule"]
                _id(rule_id, qat + ".rule")
                _require(rule_id in catalog, f"{qat} 未找到规则 {rule_id}")
                _require(rule_id not in linked, f"{qat} 同一模块重复关联规则 {rule_id}")
                linked.add(rule_id)
                references[rule_id].append({"module": module_id, "question": question_id})
            questions.append({**question, "covered": "rule" in question})

        covered = len(linked)
        total = len(questions) or None
        if total is None:
            status = "unknown"
        elif covered == 0:
            status = "none"
        elif covered == total:
            status = "complete"
        else:
            status = "partial"
        modules.append({
            "id": module_id,
            "name": module["name"],
            "summary": module["summary"],
            "entrypoints": list(module["entrypoints"]),
            "status": status,
            "covered": covered,
            "total": total,
            "questions": questions,
        })

    report = {
        "name": manifest["name"],
        "overview": manifest["overview"],
        "flow": list(manifest["flow"]),
        "scope": _SCOPE,
        **{key: list(manifest.get(key, [])) for key in details},
        "modules": modules,
        "rules": {rule_id: {"name": rule["name"], "references": list(rule["notes"]["references"])}
                  for rule_id, rule in catalog.items()},
        "references": references,
        "unlisted": sorted(rule_id for rule_id, links in references.items() if not links),
    }
    if "workflows" in manifest:
        report["workflows"] = validate_workflows(manifest["workflows"], module_ids, catalog)
    return report


def render_map(report):
    """Render a human-readable map with the scope, gaps and rule references visible."""
    lines = [f"# {_md(report['name'])}", "", _md(report["overview"]), "", "## 业务主流程", ""]
    lines.extend(f"{i}. {_md(step)}" for i, step in enumerate(report["flow"], start=1))
    if report.get("workflows"):
        lines.extend(["", "## 模块流程", ""])
        names = {module["id"]: module["name"] for module in report["modules"]}
        for workflow in report["workflows"]:
            lines.extend(workflow_markdown(workflow, names[workflow["module"]]))
            lines.append("")
    lines.extend(["", "## 模块与覆盖", "", report["scope"]])
    for module in report["modules"]:
        total = module["total"] if module["total"] is not None else "未知"
        lines.extend([
            "", f"### {_md(module['name'])}（{_md(module['id'])}）", "",
            _md(module["summary"]), "",
            f"**{_STATUS[module['status']]}**（{module['covered']}/{total}）",
        ])
        if not module["questions"]:
            lines.extend(["", "尚无已识别问题清单。"])
        else:
            lines.append("")
            for question in module["questions"]:
                status = f"规则 {_md(question['rule'])}" if question["covered"] else "未关联规则"
                lines.append(f"- {_md(question['question'])}（{_md(question['id'])}） · {status}")
        lines.extend(["", "入口", "", *[f"- {_md(entry)}" for entry in module["entrypoints"]]])
    lines.extend(["", "## 规则引用", ""])
    if not report["rules"]:
        lines.append("暂无规则。")
    for rule_id, rule in sorted(report["rules"].items()):
        lines.append(f"- {_md(rule['name'])}（{_md(rule_id)}）")
        linked = report["references"][rule_id]
        if linked:
            questions = "、".join(f"{_md(link['module'])} / {_md(link['question'])}" for link in linked)
            lines.append(f"  - 清单关联：{questions}")
        if rule["references"]:
            lines.append("  - 引用规则：" + "、".join(_md(ref) for ref in rule["references"]))
    lines.extend(["", "## 未入清单规则", ""])
    if report["unlisted"]:
        lines.extend(f"- {_md(rule_id)}" for rule_id in report["unlisted"])
    else:
        lines.append("无。")
    return "\n".join(lines) + "\n"
