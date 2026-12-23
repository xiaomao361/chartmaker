"""Validate documented module workflows and render their directed maps."""

from collections import defaultdict

from .render import _diagram_text, _md
from .schema import _id, _list, _object, _require, _text


_KINDS = ("start", "step", "decision", "end")
_TONES = ("info", "success", "warning", "danger", "neutral")


def _reachable(starts, outgoing):
    seen = set(starts)
    pending = list(seen)
    while pending:
        for target in outgoing[pending.pop()]:
            if target not in seen:
                seen.add(target)
                pending.append(target)
    return seen


def validate_workflows(workflows, module_ids, rule_ids):
    _list(workflows, "project.workflows", empty=True)
    ids = set()
    references = []
    for index, workflow in enumerate(workflows):
        at = f"project.workflows[{index}]"
        _object(workflow, at, ("id", "title", "module", "start", "nodes", "edges"))
        for key in ("id", "module", "start"):
            _id(workflow[key], f"{at}.{key}")
        key = workflow["id"]
        _require(key not in ids, f"{at} 重复流程 ID {key}")
        ids.add(key)
        _text(workflow["title"], f"{at}.title")
        _require(workflow["module"] in module_ids, f"{at} 未找到模块 {workflow['module']}")
        _list(workflow["nodes"], f"{at}.nodes")
        nodes = {}
        for number, node in enumerate(workflow["nodes"]):
            location = f"{at}.nodes[{number}]"
            _object(node, location, ("id", "label", "kind"), ("detail", "rules", "workflow", "tone"))
            node_id = node["id"]
            _id(node_id, f"{location}.id")
            _require(node_id not in nodes, f"{location} 重复节点 ID {node_id}")
            nodes[node_id] = node
            _text(node["label"], f"{location}.label")
            _require(node["kind"] in _KINDS, f"{location} 节点类型无效")
            if "detail" in node:
                _text(node["detail"], f"{location}.detail")
            if "tone" in node:
                _require(node["tone"] in _TONES, f"{location} tone 无效")
            rules = node.get("rules", [])
            _list(rules, f"{location}.rules", empty=True)
            for rule_id in rules:
                _id(rule_id, f"{location}.rules")
                _require(rule_id in rule_ids, f"{location} 未找到规则 {rule_id}")
            _require(len(rules) == len(set(rules)), f"{location} 重复规则引用")
            if "workflow" in node:
                target = node["workflow"]
                _id(target, f"{location}.workflow")
                _require(target != key, f"{location} 流程不能引用自身")
                references.append((location, target))
        start = workflow["start"]
        starts = {node_id for node_id, node in nodes.items() if node["kind"] == "start"}
        _require(starts == {start}, f"{at}.start 必须指向唯一开始节点")
        _validate_edges(workflow["edges"], nodes, start, f"{at}.edges")
    for location, target in references:
        _require(target in ids, f"{location} 未找到流程 {target}")
    return workflows


def _validate_edges(edges, nodes, start, at):
    _list(edges, at)
    outgoing, forward, incoming = defaultdict(list), defaultdict(list), defaultdict(list)
    indegree, seen, back = dict.fromkeys(nodes, 0), set(), []
    for index, edge in enumerate(edges):
        location = f"{at}[{index}]"
        _object(edge, location, ("from", "to"), ("label", "back"))
        source, target = edge["from"], edge["to"]
        for node_id in (source, target):
            _id(node_id, location)
            _require(node_id in nodes, f"{location} 未找到节点 {node_id}")
        _require((source, target) not in seen, f"{location} 重复连线 {source} → {target}")
        seen.add((source, target))
        if "label" in edge:
            _text(edge["label"], f"{location}.label")
        outgoing[source].append(edge)
        incoming[target].append(source)
        if "back" in edge:
            _require(edge["back"] is True, f"{location}.back 只允许 true")
            _require("label" in edge, f"{location} 回边需要标签")
            _require(source != target and all(nodes[n]["kind"] in ("step", "decision")
                                               for n in (source, target)),
                     f"{location} 回边必须连接不同的步骤或判断节点")
            back.append((source, target))
        else:
            forward[source].append(target)
            indegree[target] += 1

    ends = set()
    for node_id, node in nodes.items():
        kind = node["kind"]
        choices = outgoing[node_id]
        if kind == "decision":
            labels = [edge.get("label") for edge in choices]
            _require(len(labels) >= 2 and None not in labels and len(set(labels)) == len(labels),
                     f"{at} 判断节点 {node_id} 需要至少两条拥有不同标签的出边")
        elif kind == "end":
            ends.add(node_id)
            _require(not choices, f"{at} 结束节点 {node_id} 不能有出边")
        else:
            _require(len(choices) == 1, f"{at} 节点 {node_id} 需要恰好一条出边")

    # Kahn's algorithm seeded only at the start. Successful traversal proves
    # that the forward graph is acyclic and every node is reachable from start.
    _require(indegree[start] == 0, f"{at} 开始节点不能有入边")
    pending = [start]
    count = 0
    while pending:
        node_id = pending.pop()
        count += 1
        for target in forward[node_id]:
            indegree[target] -= 1
            if indegree[target] == 0:
                pending.append(target)
    _require(count == len(nodes), f"{at} 正向流程存在环或不可达节点")
    for source, target in back:
        _require(source in _reachable([target], forward),
                 f"{at} 回边 {source} → {target} 必须指向严格上游节点")
    _require(_reachable(ends, incoming) == nodes.keys(), f"{at} 存在无法到达结束的节点")


def workflow_markdown(workflow, module_name):
    """Use generated diagram IDs; all untrusted display text stays inside labels."""
    lines = [f"### {_md(workflow['title'])}（{_md(workflow['id'])}）", "",
             f"模块：{_md(module_name)}", "", "```mermaid", "flowchart TD"]
    ids = {node["id"]: f"n{index}" for index, node in enumerate(workflow["nodes"])}
    shapes = {"start": ('(["', '"])'), "end": ('(["', '"])'),
              "step": ('["', '"]'), "decision": ('{"', '"}')}
    for node in workflow["nodes"]:
        left, right = shapes[node["kind"]]
        lines.append(f"    {ids[node['id']]}{left}{_diagram_text(node['label'])}{right}")
    for edge in workflow["edges"]:
        label = _diagram_text(edge.get("label", "")).replace("|", "｜")
        source, target = ids[edge["from"]], ids[edge["to"]]
        arrow = "-.->" if edge.get("back") else "-->"
        label = f'|"{label}"|' if label else ""
        lines.append(f"    {source} {arrow}{label} {target}")
    lines.extend(["```", ""])
    for node in workflow["nodes"]:
        details = []
        if "detail" in node:
            details.append(_md(node["detail"]))
        if node.get("rules"):
            details.append("规则：" + "、".join(_md(key) for key in node["rules"]))
        if "workflow" in node:
            details.append("关联流程：" + _md(node["workflow"]))
        if details:
            lines.append(f"- {_md(node['label'])} · " + " · ".join(details))
    return lines
