"""Render validated rules and evaluation results as readable Markdown."""

import html
import re

from .engine import resolve
from .schema import MAX_INT, enum_keys


_UNITS = {"day": "天", "hour": "小时", "minute": "分钟", "second": "秒"}
_OPERATORS = {"eq": "等于", "ne": "不等于", "lt": "小于", "lte": "不超过",
              "gt": "大于", "gte": "不少于"}
_COVERAGE = {"complete": "完整分析", "partial": "部分分析", "display_only": "仅展示"}
_KINDS = {"changed": "结果改变", "unchanged": "结果不变", "added": "新增适用范围",
          "removed": "移除适用范围", "unknown": "结果未知"}


def _one_line(value):
    return " ".join(str(value).split())


def _md(value):
    escaped = html.escape(_one_line(value), quote=False)
    return re.sub(r"([\\`*_\[\]#|~])", r"\\\1", escaped)


def _diagram_text(value):
    # Source text stays inside one quoted label. Characters that Mermaid or
    # Markdown could interpret as syntax use visually similar Unicode forms.
    return _one_line(value).translate(str.maketrans({
        '"': '＂', "\\": "＼", "`": "｀", "<": "＜", ">": "＞",
        "&": "＆", "#": "＃", "%": "％",
    }))


def _label(spec, value):
    if value is None:
        return spec.get("null_label", "空值")
    if spec.get("type") == "enum" and isinstance(value, str):
        return spec.get("values", {}).get(value, str(value))
    if spec.get("type") == "boolean" and type(value) is bool:
        return spec.get("labels", {}).get(str(value).lower(), "是" if value else "否")
    if spec.get("type") == "duration":
        return f"{value} {_UNITS[spec['unit']]}"
    if spec.get("decimal_places") and type(value) is int:
        places = spec["decimal_places"]
        whole, fraction = divmod(abs(value), 10**places)
        digits = f"{fraction:0{places}d}".rstrip("0")
        sign = "-" if value < 0 else ""
        return f"{sign}{whole}.{digits}" if digits else f"{sign}{whole}"
    return str(value)


def _format_values(specs, values):
    return "，".join(
        f"{specs.get(key, {}).get('label', key)}：{_label(specs.get(key, {}), value)}"
        for key, value in values.items()
    )


def format_inputs(rule, inputs):
    """Return a plain-text description of inputs, preserving missing values."""
    known = []
    for key, spec in rule["inputs"].items():
        value = _label(spec, inputs[key]) if key in inputs else "缺失"
        known.append(f"{spec['label']}：{value}")
    known.extend(f"{key}：{value}" for key, value in inputs.items() if key not in rule["inputs"])
    return "，".join(known) or "无输入"


def format_comparison_inputs(before, after, row):
    """Describe a comparison row using each applicable version's display scale."""
    inputs = row["inputs"]
    if row["kind"] == "removed":
        return format_inputs(before, inputs)
    current = format_inputs(after, inputs)
    if row["kind"] != "added" and any(
        before["inputs"][key].get("decimal_places") != after["inputs"][key].get("decimal_places")
        for key in inputs
    ):
        previous = format_inputs(before, inputs)
        return f"起点（{previous}） → 目标（{current}）"
    return current


def format_result(rule, result):
    """Return a plain-text description of an evaluation, including unknowns."""
    if result["status"] != "known" or result["result"] is None:
        issues = "；".join(_issue(rule, issue) for issue in result.get("issues", []))
        return f"未知（{issues}）" if issues else "未知"
    return _format_values(rule["outputs"], result["result"])


def _issue(rule, issue):
    code, _, key = issue.partition(":")
    name = rule["inputs"].get(key, {}).get("label", key)
    if code == "invalid_inputs":
        return "输入格式无效"
    if code == "missing":
        return f"缺少输入 {name}"
    if code == "invalid":
        return f"{name}的取值无效"
    if code == "unexpected":
        return f"未知输入 {name}"
    return issue


def _operand(rule, spec, operand):
    value = _label(spec, resolve(rule, operand))
    if isinstance(operand, dict) and "param" in operand:
        parameter = rule["parameters"][operand["param"]]
        return f"{value}（参数 {parameter['label']}）"
    return value


def parameter_labels(rule) -> dict[str, str]:
    """Format parameter values according to the fields that reference them."""
    uses = {key: {} for key in rule["parameters"]}

    def record(group, key, operand):
        if isinstance(operand, dict):
            uses[operand["param"]][(group, key)] = rule[group][key]

    def visit(condition):
        if "input" in condition:
            record("inputs", condition["input"], condition["value"])
        elif "not" in condition:
            visit(condition["not"])
        else:
            for child in condition.get("all", condition.get("any")):
                visit(child)

    for branch in rule["branches"]:
        visit(branch["when"])
    for branch in [*rule["branches"], rule["default"]]:
        for key, operand in branch["result"].items():
            record("outputs", key, operand)

    labels = {}
    for key, parameter in rule["parameters"].items():
        value = parameter["value"]
        fields = uses[key]
        scales = {spec.get("decimal_places", 0) for spec in fields.values()}
        if not any(scales):
            labels[key] = _label(parameter, value)
            continue
        texts = [_label(spec, value) for spec in fields.values()]
        if len(scales) == 1 and len(set(texts)) == 1:
            labels[key] = texts[0]
        else:
            labels[key] = "，".join(
                f"{'输入' if group == 'inputs' else '输出'} {spec['label']}：{_label(spec, value)}"
                for (group, _), spec in fields.items()
            )
    return labels


def _condition(rule, condition):
    if "all" in condition:
        return "（" + " 且 ".join(_condition(rule, item) for item in condition["all"]) + "）"
    if "any" in condition:
        return "（" + " 或 ".join(_condition(rule, item) for item in condition["any"]) + "）"
    if "not" in condition:
        return f"非（{_condition(rule, condition['not'])}）"
    spec = rule["inputs"][condition["input"]]
    value = _operand(rule, spec, condition["value"])
    return f"{spec['label']} {_OPERATORS[condition['op']]} {value}"


def _branch_name(branch):
    return f"{branch['label']}（{branch['id']}）"


def _branch_result(rule, branch):
    return "，".join(
        f"{rule['outputs'][key]['label']}：{_operand(rule, rule['outputs'][key], value)}"
        for key, value in branch["result"].items()
    )


def _domain(spec):
    input_type = spec["type"]
    if input_type == "enum":
        values = "、".join(f"{spec['values'][key]}（{key}）" for key in enum_keys(spec))
    elif input_type == "boolean":
        values = "、".join(_label(spec, value) for value in (True, False))
    else:
        lower = spec.get("min", 0 if input_type == "duration" else -MAX_INT)
        upper = spec.get("max", MAX_INT)
        places = spec.get("decimal_places")
        precision = f"最多 {places} 位小数" if places else "整数"
        values = f"{precision}，不低于 {_label(spec, lower)}，不超过 {_label(spec, upper)}"
    if spec.get("nullable"):
        values += "，允许空值"
        if "null_label" in spec:
            values += f"（{spec['null_label']}）"
    return values


def _flowchart(rule):
    branches = rule["branches"]
    first = "check0" if branches else "default_result"
    lines = ["```mermaid", "flowchart TD", '    start([有效输入])', f"    start --> {first}"]
    for index, branch in enumerate(branches):
        condition = _diagram_text(_condition(rule, branch["when"]))
        label = _diagram_text(_branch_name(branch))
        result = _diagram_text(_branch_result(rule, branch))
        following = f"check{index + 1}" if index + 1 < len(branches) else "default_result"
        lines.extend([
            f'    check{index}{{"{label} · {condition}"}}',
            f'    check{index} -->|命中| result{index}["{result}"]',
            f"    check{index} -->|未命中| {following}",
            f"    result{index} --> finish",
        ])
    default = _diagram_text(f"{_branch_name(rule['default'])} · {_branch_result(rule, rule['default'])}")
    lines.extend([f'    default_result["{default}"] --> finish', '    finish([返回结果])', "```"])
    return lines


def _table_row(*cells):
    return "| " + " | ".join(_md(cell) for cell in cells) + " |"


def describe(rule):
    """Describe the effective conditions, outcomes, and ordered decision flow."""
    notes = rule.get("notes", {})
    lines = [f"# {_md(rule['name'])}", "", f"规则 {_md(rule['id'])} · 版本 {_md(rule['version'])}"]
    if notes.get("description"):
        lines.extend(["", _md(notes["description"])])
    lines.extend(["", "## 有效输入", "", "| 输入 | 取值范围 |", "| --- | --- |"])
    for spec in rule["inputs"].values():
        lines.append(_table_row(spec["label"], _domain(spec)))
    if rule["parameters"]:
        lines.extend(["", "## 参数和来源", "", "| 参数 | 取值 | 来源 |", "| --- | --- | --- |"])
        labels = parameter_labels(rule)
        for key, spec in rule["parameters"].items():
            lines.append(_table_row(f"{spec['label']}（{key}）", labels[key], spec["source"]))
    for key, title in (("exceptions", "例外"), ("sources", "依据"), ("references", "关联规则")):
        if notes.get(key):
            lines.extend(["", f"## {title}", "", *[f"- {_md(item)}" for item in notes[key]]])

    lines.extend([
        "", "## 决策表", "", "按照分支顺序执行，首次命中即返回。前序分支未命中是后续分支的有效限制。",
        "无效或缺失输入的求值结果为未知。空值可参与等值判断，大小比较不命中。",
        "", "| 路径 | 有效限制 | 返回结果 |", "| --- | --- | --- |",
    ])
    preceding = []
    for branch in rule["branches"]:
        condition = _condition(rule, branch["when"])
        effective = " 且 ".join([*preceding, condition])
        lines.append(_table_row(_branch_name(branch), effective, _branch_result(rule, branch)))
        preceding.append(f"未命中（{condition}）")
    default = rule["default"]
    lines.append(_table_row(f"{_branch_name(default)} · 默认", " 且 ".join(preceding) or "所有有效输入",
                            _branch_result(rule, default)))
    lines.extend(["", "## 流程图", "", "每个分支包含一个完整判定，组合条件在同一节点内表示。", "", *_flowchart(rule)])
    return "\n".join(lines) + "\n"


def _path_text(rule, evaluation):
    branches = rule["branches"]
    default = rule["default"]
    by_id = {item["id"]: item for item in [*branches, default]}
    steps = []
    for item in evaluation.get("path", []):
        name = _branch_name(by_id[item["id"]])
        if item["id"] == default["id"] and item["matched"]:
            steps.append(f"{name}：默认返回")
        else:
            steps.append(f"{name}：{'命中' if item['matched'] else '未命中'}")

    selected = evaluation.get("branch")
    if evaluation["status"] != "known" or selected is None:
        steps.append("命中路径未知")
    elif selected != default["id"]:
        index = next(index for index, branch in enumerate(branches) if branch["id"] == selected)
        skipped = [_branch_name(branch) for branch in branches[index + 1:]]
        skipped.append(_branch_name(default))
        steps.append(f"首次命中返回，跳过：{'、'.join(skipped)}")
    return " → ".join(steps)


def _difference(before, after, row):
    if row["kind"] != "changed":
        return _KINDS[row["kind"]]
    old, new = row["before"]["result"], row["after"]["result"]
    changes = []
    for key, old_value in old.items():
        if key not in new or key not in before["outputs"] or key not in after["outputs"]:
            continue
        old_spec = before["outputs"][key]
        new_spec = after["outputs"][key]
        new_value = new[key]
        if (type(old_value) is int and type(new_value) is int and old_value != new_value
                and old_spec["type"] == new_spec["type"]
                and old_spec.get("unit") == new_spec.get("unit")):
            verb = "增加" if new_value > old_value else "减少"
            delta = _label(new_spec, abs(new_value - old_value))
            changes.append(f"{new_spec['label']}{verb} {delta}")
    return "，".join(changes) or _KINDS[row["kind"]]


def impact(before, after, report):
    """Explain comparison coverage, differences, and the two evaluation paths."""
    old_version, new_version = _md(before["version"]), _md(after["version"])
    lines = [f"# {_md(after['name'])} · {old_version} → {new_version}", "",
             f"**{_COVERAGE[report['coverage']]}**"]
    if report.get("reasons"):
        lines.extend(["", *[f"- {_md(reason)}" for reason in report["reasons"]]])
    rows = report["rows"]
    counts = report["counts"]
    if rows:
        lines.extend(["", f"已分析 {len(rows)} 组输入。" + "，".join(
            f"{_KINDS[kind]} {count} 组" for kind, count in counts.items() if count) + "。", "",
            _table_row("输入", before["version"] + " 结果", after["version"] + " 结果", "影响"),
            "| --- | --- | --- | --- |",
        ])
        for row in rows:
            lines.append(_table_row(format_comparison_inputs(before, after, row),
                                    format_result(before, row["before"]), format_result(after, row["after"]),
                                    _difference(before, after, row)))
    affected = [row for row in rows if row["kind"] != "unchanged"]
    if affected:
        lines.extend(["", "## 受影响输入的命中路径"])
        for row in affected:
            lines.extend(["", f"### {_md(format_comparison_inputs(before, after, row))}", "",
                          f"- {old_version}：{_md(_path_text(before, row['before']))}",
                          f"- {new_version}：{_md(_path_text(after, row['after']))}"])
    return "\n".join(lines) + "\n"
