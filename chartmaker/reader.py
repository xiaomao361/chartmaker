"""Read-only Streamlit views. The host owns access and supplies a lazy loader."""

from .inventory import _SCOPE
from .render import (
    _COVERAGE, _KINDS, _branch_name, _branch_result, _condition, _diagram_text,
    _difference, _domain, _label, _path_text, format_inputs, format_result,
)


_BUSINESS = {"pending": "待确认", "confirmed": "已确认",
             "reconfirmation_required": "待重新确认", "unknown": "未知"}
_TECHNICAL = {"reviewed": "已核对", "needs_review": "待复核"}
_CHANGES = {"added": "新增规则", "removed": "移除规则", "backfill": "补录，历史未覆盖",
            "changed": "行为定义变化", "unchanged": "行为定义一致", "unknown": "结果影响未知"}


def embed(*, enabled=False, load, st=None) -> bool:
    """Render in the current host view only. Never create pages, files or routes."""
    if enabled is not True or not callable(load):
        return False
    if st is None:
        try:
            import streamlit as st
        except ImportError:
            return False
    try:
        from .bundle import validate_bundle

        bundle = validate_bundle(load())
        _reader(st, bundle)
    except Exception:
        # Validation, loading and rendering errors may contain private paths or data.
        st.error("无法显示项目规则。请由宿主检查阅读包和阅读器配置。")
        return False
    return True


def _pick(st, title, items, label, index=0):
    # Only indices go through the widget. Keep host text out of Markdown labels.
    labels = [_diagram_text(label(item)).replace("[", "［").replace("]", "］") for item in items]
    if len(set(labels)) != len(labels):
        labels = [f"{i} · {value}" for i, value in enumerate(labels, 1)]
    selected = st.selectbox(title, range(len(items)), index=index, format_func=labels.__getitem__)
    return items[selected]


def _version(snapshot):
    return "当前工作版（预览）" if snapshot["id"] == "working" else snapshot["id"]


def _reader(st, bundle):
    versions = list(bundle["versions"])
    if bundle["working"] is not None:
        versions.append(bundle["working"])
    st.caption("版本按项目记录排序，不代表实际部署。工作版可包含补录和未收口的变化。")
    view = st.radio("阅读内容", ["项目与规则", "版本比较"], horizontal=True)
    if view == "版本比较":
        # Prefer the latest two official snapshots, even with a preview present.
        official = len(bundle["versions"])
        end = official - 1 if official >= 2 else len(versions) - 1
        current = _pick(st, "比较终点", versions, _version, end)
        _comparison(st, versions, current)
        return

    current = _pick(st, "阅读版本", versions, _version, len(versions) - 1)
    project = current["project"]
    st.text(project["name"])
    modules = {m["id"]: m for m in project["modules"]}
    names = {None: "项目概览", "*": "全部规则",
             **{key: f"{m['name']} · {key}" for key, m in modules.items()}}
    section = _pick(st, "进入模块", list(names), names.get)
    if section is None:
        _overview(st, project)
        return
    rules = current["rules"]
    if section == "*":
        if not rules:
            st.text("本版尚未收录规则。")
            return
        rule_id = _pick(st, "选择规则", list(rules), lambda k: f"{rules[k]['name']} · {k}")
    else:
        module = modules[section]
        st.text(f"{module['summary']} · {_scope(module)}")
        if not module["questions"]:
            st.text("尚无已识别问题清单。")
            return
        question = _pick(st, "业务问题", module["questions"],
                         lambda q: f"{q['question']} · {q['id']}")
        if "rule" not in question:
            st.text("这个问题尚未关联规则，判断结果未知。")
            return
        rule_id = question["rule"]

    rule, state = rules[rule_id], current["states"][rule_id]
    st.text(f"{rule['name']} · {rule_id} · 规则版本 {rule['version']}")
    status = f"业务确认：{_BUSINESS[state['business']]}　技术核对：{_TECHNICAL[state['technical']]}"
    st.text(status + ("　补录规则" if state["backfill"] else ""))
    st.text(rule["notes"]["description"])
    if st.radio("查看规则", ["判断依据", "两版影响"], horizontal=True) == "两版影响":
        _comparison(st, versions, current, rule_id)
    else:
        _definition(st, rule, rules)


def _scope(module):
    questions = module["questions"]
    if not questions:
        return "范围未知"
    n = sum("rule" in q for q in questions)
    total = len(questions)
    status = "未梳理" if not n else ("部分梳理" if n < total else "约定范围已梳理")
    return f"{status}（{n}/{total}）"


def _overview(st, project):
    st.text(project["overview"])
    st.subheader("业务流程", anchor=False)
    for i, step in enumerate(project["flow"], 1):
        st.text(f"{i}. {step}")
    st.subheader("模块与已识别范围", anchor=False)
    st.caption(_SCOPE)
    st.dataframe([{"模块": m["name"], "职责": m["summary"], "范围": _scope(m)}
                  for m in project["modules"]], hide_index=True)
    st.subheader("易混淆概念", anchor=False)
    st.text("\n".join(project["concepts"]) or "暂未记录。")
    with st.expander("技术结构与数据关系"):
        for title, key in (("技术结构", "structure"), ("数据关系", "relationships")):
            st.caption(title)
            st.text("\n".join(project[key]) or "暂未记录。")


def _decision_table(rule):
    previous = []
    rows = []
    for branch in rule["branches"]:
        condition = _condition(rule, branch["when"])
        rows.append({"路径": _branch_name(branch), "有效条件": " 且 ".join([*previous, condition]),
                     "结果": _branch_result(rule, branch)})
        previous.append(f"未命中（{condition}）")
    default = rule["default"]
    rows.append({"路径": _branch_name(default) + " · 默认", "有效条件": " 且 ".join(previous),
                 "结果": _branch_result(rule, default)})
    return rows


def _flowchart(rule):
    # Node IDs and edges are generated locally. Quoted DOT labels cannot contain
    # quotes, escapes, line breaks or HTML delimiters from the rule.
    lines = ["digraph rule {", 'node [shape=box, style=rounded];',
             'start [label="有效输入"];', "start -> check0;"]
    for i, branch in enumerate(rule["branches"]):
        condition = _diagram_text(_condition(rule, branch["when"]))
        name = _diagram_text(branch["label"])
        result = _diagram_text(_branch_result(rule, branch))
        lines.extend([
            f'check{i} [shape=diamond, label="{name}\\n{condition}"];',
            f'result{i} [label="{result}"];',
            f'check{i} -> result{i} [label="命中"];',
            f'check{i} -> check{i + 1} [label="未命中"];',
        ])
    default = rule["default"]
    name = _diagram_text(default["label"])
    result = _diagram_text(_branch_result(rule, default))
    lines.append(f'check{len(rule["branches"])} [label="默认 · {name}\\n{result}"];')
    return "\n".join([*lines, "}"])


def _definition(st, rule, rules):
    st.subheader("决策表", anchor=False)
    st.caption("从上到下首次命中即返回。输入缺失或无效时结果未知。空值可判等，大小比较不命中。")
    st.dataframe(_decision_table(rule), hide_index=True)
    st.subheader("判断流程", anchor=False)
    st.graphviz_chart(_flowchart(rule))
    st.subheader("例外与依据", anchor=False)
    notes = rule["notes"]
    st.caption("例外")
    st.text("\n".join(notes["exceptions"]) or "暂未记录。")
    st.caption("规则来源")
    st.text("\n".join(notes["sources"]))
    if rule["parameters"]:
        st.dataframe([{"参数": p["label"], "取值": _label(p, p["value"]), "来源": p["source"]}
                      for p in rule["parameters"].values()], hide_index=True)
    st.caption("关联规则")
    st.text("\n".join(f"{rules[k]['name']} · {k}" for k in notes["references"]) or "暂无关联。")
    with st.expander("有效输入范围"):
        for field in rule["inputs"].values():
            st.text(f"{field['label']}：{_domain(field)}")


def _comparison(st, versions, current, focus=None):
    from .timeline import compare_versions

    if len(versions) == 1:
        st.text("只有一个项目版本，暂无可比较的版本。")
        return
    others = [v for v in versions if v is not current]
    base = _pick(st, "比较起点", others, _version, max(0, versions.index(current) - 1))
    st.text(f"{_version(base)} → {_version(current)}")
    entries = compare_versions(base, current)["rules"]
    if not entries:
        st.text("两版均未收录规则。")
        return
    rules = {**base["rules"], **current["rules"]}
    changes = {entry["rule"]: entry for entry in entries}
    if focus is None:
        st.dataframe([{"规则": rules[k]["name"], "标识": k, "变化": _CHANGES[e["kind"]]}
                      for k, e in changes.items()], hide_index=True)
        focus = _pick(st, "查看影响", list(changes), lambda k: f"{rules[k]['name']} · {k}")
    entry = changes[focus]
    st.text(_CHANGES[entry["kind"]])
    if entry["report"] is None:
        missing = base if focus not in base["rules"] else current
        st.text(f"{_version(missing)} 未收录这条规则，无法判断两版结果差异。")
        return
    _impact(st, base["rules"][focus], current["rules"][focus], entry["report"])


def _impact(st, before, after, report):
    st.text(_COVERAGE[report["coverage"]])
    for reason in report["reasons"]:
        st.text(reason)
    rows = report["rows"]
    if not rows:
        return
    counts = "，".join(f"{_KINDS[k]} {n} 组" for k, n in report["counts"].items() if n)
    st.text(f"已分析 {len(rows)} 组输入。{counts}")

    def inputs(row):
        return format_inputs(before if row["kind"] == "removed" else after, row["inputs"])

    st.dataframe([{"输入": inputs(r), "起点结果": format_result(before, r["before"]),
                   "当前结果": format_result(after, r["after"]), "影响": _difference(before, after, r)}
                  for r in rows], hide_index=True)
    first = next((i for i, row in enumerate(rows) if row["kind"] != "unchanged"), 0)
    row = _pick(st, "查看命中路径", rows, inputs, first)
    for title, rule, evaluation in (("起点", before, row["before"]), ("当前", after, row["after"])):
        st.caption(title)
        st.text(format_result(rule, evaluation))
        st.text(_path_text(rule, evaluation))
