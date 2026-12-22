"""Combine an explicit project inventory with the validated rule and source indexes."""

from collections import defaultdict
from pathlib import Path

from .inventory import inventory, render_map
from .links import scan_links
from .paths import project_file, relative_path
from .records import create_json
from .render import _md, describe
from .schema import RuleError, _list, load_catalog, parse_json

MANIFEST = ".chartmaker/project.json"
ASSETS = Path(__file__).resolve().parent / "assets"
if not ASSETS.is_dir():
    ASSETS = Path(__file__).resolve().parents[1] / "skills/chartmaker-maintain/assets"
SCOPE = "仅核对已声明文件和关联。未登记的新判断、调用方和已移除标记仍需人工复查。"


def _index(root, manifest):
    paths = manifest.get("rules") if isinstance(manifest, dict) else None
    _list(paths, "project.rules", empty=True)
    catalog = load_catalog(project_file(root, path) for path in paths)
    report = inventory(manifest, catalog)
    links = scan_links(root, manifest["sources"], manifest["external"], catalog)
    for rule_id, path in zip(catalog, paths):
        report["rules"][rule_id]["path"] = path
    report["links"] = links
    report["unlinked"] = sorted(catalog.keys() - {link["rule"] for link in links})
    return report, catalog


def initialize(root, manifest):
    """Validate a prepared draft before creating anything in an existing project."""
    root = Path(root)
    if not root.is_dir() or root.is_symlink():
        raise RuleError("需要已有项目目录，不能使用符号链接")
    report, _ = _index(root, manifest)
    directory = root / ".chartmaker"
    directory.mkdir(exist_ok=True)
    create_json(directory, "project.json", manifest)
    return report


def load_project(root):
    manifest = parse_json(project_file(root, MANIFEST).read_text(encoding="utf-8"))
    return _index(root, manifest)


def _link_lines(links):
    roles = {"implementation": "实现", "parameter": "参数", "test": "测试"}
    for link in links:
        origin = "外部引用" if link["origin"] == "external" else "源码标记"
        yield (f"- {_md(link['rule'])} · {roles[link['role']]} · {_md(link['symbol'])}"
               f"（{_md(link['path'])} 第 {link['line']} 行，{origin}）")


def project_markdown(report):
    lines = [render_map(report), "## 源码关联", "", SCOPE, ""]
    lines.extend(_link_lines(report["links"]))
    lines.extend(f"- {_md(item)} 尚无源码关联" for item in report["unlinked"])
    if not report["rules"]:
        lines.append("暂无可关联规则。")
    return "\n".join(lines) + "\n"


def review(report, catalog, files):
    """Find direct file matches and callers documented through rule references."""
    by_file, referenced_by = defaultdict(set), defaultdict(set)
    for rule_id, rule in report["rules"].items():
        by_file[rule["path"]].add(rule_id)
        for target in rule["references"]:
            referenced_by[target].add(rule_id)
    for link in report["links"]:
        by_file[link["path"]].add(link["rule"])
    paths = [relative_path(path).as_posix() for path in files]
    matches = {path: sorted(by_file[path]) for path in paths}
    direct = {item for ids in matches.values() for item in ids}
    included = direct.copy()
    pending = list(direct)
    while pending:
        for parent in referenced_by[pending.pop()] - included:
            included.add(parent)
            pending.append(parent)
    return {
        "scope": SCOPE,
        "files": matches,
        "unmatched": [path for path, ids in matches.items() if not ids],
        "callers": sorted(included - direct),
        "rules": {key: catalog[key] for key in sorted(included)},
        "paths": {key: report["rules"][key]["path"] for key in sorted(included)},
        "links": [link for link in report["links"] if link["rule"] in included],
        "questions": {key: report["references"][key] for key in sorted(included)},
    }


def review_markdown(result):
    lines = ["# 变更范围复查", "", result["scope"], ""]
    for path, rules in result["files"].items():
        match = "、".join(rules) or "未找到直接关联，请检查新增判断或已移除标记"
        lines.append(f"- {_md(path)} · {_md(match)}")
    for key, rule in result["rules"].items():
        reason = "间接关联（规则引用）" if key in result["callers"] else "直接关联"
        lines.extend(["", f"## {reason} · {_md(result['paths'][key])}", ""])
        for item in result["questions"][key]:
            lines.append(f"- {_md(item['module'])} / {_md(item['question'])}")
        lines.extend(_link_lines(link for link in result["links"] if link["rule"] == key))
        lines.extend(["", describe(rule)])
    return "\n".join(lines) + "\n"


def instructions_preview(root):
    """Return a proposed merge only. Never replace or normalize user-owned text."""
    path = Path(root) / "AGENTS.md"
    existing = ""
    if path.exists() or path.is_symlink():
        existing = project_file(root, "AGENTS.md").read_bytes().decode("utf-8")
    snippet = (ASSETS / "AGENTS.fragment.md").read_text(encoding="utf-8")
    start, end = "<!-- chartmaker:begin -->", "<!-- chartmaker:end -->"
    if start in existing or end in existing:
        if (existing.count(start) == existing.count(end) == 1
                and snippet.strip() in existing.replace("\r\n", "\n")):
            return existing
        raise RuleError("已有项目指令片段不完整或曾被修改，请逐条合并并保留原约束")
    joiner = "" if not existing else "\n" if existing.endswith("\n") else "\n\n"
    return existing + joiner + snippet
