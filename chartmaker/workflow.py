"""Project subcommands for the local development workflow."""

import json
from pathlib import Path

from .bundle import load_bundle
from .consent import confirm
from .gate import MODES, bind_review
from .history import read_history, snapshot
from .timeline import compare_versions, format_comparison, select_pair
from .project import (initialize, instructions_preview, load_project, project_markdown,
                      review, review_markdown)
from .records import FIELDS, KINDS, load_records, record_change
from .schema import parse_json


def add_commands(commands):
    help_text = {
        "snapshot": "需求收口时记录项目业务版本",
        "history": "读取已记录的项目版本，可预览当前工作版",
        "export": "输出独立阅读包 JSON",
        "diff": "比较相邻或指定的两份项目版本",
        "init": "校验项目草稿，新建项目说明和地图",
        "instructions": "预览合并后的项目指令，不写 AGENTS.md",
        "map": "查看模块、已识别问题范围与源码关联",
        "review": "按变更文件查阅关联规则与复查范围",
        "record": "新增一份已核对的变更记录",
        "changes": "读取变更记录",
        "verify": "只读校验本次改动和核对依据，供本地与构建复用",
        "confirm": "仅在业务负责人明确认可后登记当前行为摘要",
    }
    for action, description in help_text.items():
        cmd = commands.add_parser(action, help=description)
        cmd.set_defaults(workflow=True)
        target = "宿主目录或独立阅读包 JSON" if action in ("history", "diff") else "宿主项目根目录"
        cmd.add_argument("root", type=Path, help=target)
        if action == "snapshot":
            cmd.add_argument("version", help="项目版本号，working 为预览保留名")
        if action in ("history", "export", "diff"):
            cmd.add_argument("--preview", action="store_true", help="用当前工作区替代已收口的覆盖视图")
        if action in ("history", "diff"):
            cmd.add_argument("--json", action="store_true")
        if action in ("history", "export", "diff", "snapshot"):
            cmd.add_argument("--backfill", action="append", default=[], help="显式标注既有规则补录，可重复")
        if action == "diff":
            cmd.add_argument("--before")
            cmd.add_argument("--after")
        if action == "init":
            cmd.add_argument("draft", type=Path, help="项目清单草稿 JSON 路径")
        if action == "review":
            cmd.add_argument("files", nargs="+", help="相对于宿主项目的路径")
        if action in ("map", "review", "init"):
            cmd.add_argument("--json", action="store_true")
        if action == "verify":
            cmd.add_argument("--mode", choices=MODES, default="warn")
            cmd.add_argument("--json", action="store_true")
        if action == "confirm":
            cmd.add_argument("rule")
            cmd.add_argument("--owner", required=True)
            cmd.add_argument("--evidence", required=True)
            cmd.add_argument("--accept", required=True, help="负责人已明确认可的当前行为摘要")
        if action == "record":
            cmd.add_argument("--bind", help="绑定 verify 输出的本次核对码。省略时只登记，不更新基线")
            cmd.add_argument("id")
            cmd.add_argument("rule")
            cmd.add_argument("kind", choices=KINDS)
            for flag in ("reason", "revision"):
                cmd.add_argument("--" + flag, required=True)
            cmd.add_argument("--file", dest="files", action="append", required=True)
            cmd.add_argument("--check", dest="checks", action="append", required=True)


def run(args):
    root = args.root
    reader_file = args.action in ("history", "diff") and root.is_file()
    if (not reader_file and not root.is_dir()) or root.is_symlink():
        raise ValueError("需要已有项目目录，不能使用符号链接")
    if args.action == "instructions":
        return instructions_preview(root)
    if args.action == "snapshot":
        result = snapshot(root, args.version, backfill=args.backfill)
    elif args.action in ("history", "export", "diff"):
        if args.backfill and not args.preview:
            raise ValueError("临时标注补录时须使用 --preview")
        if reader_file:
            if args.preview:
                raise ValueError("独立阅读包不含宿主工作区")
            result = load_bundle(root)
        else:
            result = read_history(root, preview=args.preview, backfill=args.backfill)
        if args.action == "diff":
            start, end = select_pair(result, args.before, args.after)
            result = compare_versions(start, end)
            if not args.json:
                return format_comparison(result, start, end)
        elif args.action == "history" and not args.json:
            lines = ["项目记录顺序（不代表部署）"]
            lines.extend(f"{i}. {v['id']} · {len(v['rules'])} 条规则"
                         for i, v in enumerate(result["versions"], 1))
            if result["working"] is not None:
                lines.append("working · " + ("工作区预览" if args.preview else "当前覆盖清单"))
            return "\n".join(lines) + "\n"
    elif args.action == "changes":
        result = load_records(root)
    elif args.action == "init":
        result = initialize(root, parse_json(args.draft.read_text(encoding="utf-8")))
    else:
        result, catalog = load_project(root)
        if args.action == "review":
            result = review(result, catalog, args.files)
        elif args.action == "confirm":
            if args.rule not in catalog:
                raise ValueError(f"找不到规则 {args.rule}")
            result = confirm(root, catalog[args.rule], owner=args.owner, evidence=args.evidence,
                             expected_behavior=args.accept)
        elif args.action == "record":
            entry = {key: vars(args)[key] for key in FIELDS}
            if args.bind is not None:
                entry["binding"] = bind_review(root, result, catalog, args.rule, args.bind)
            path = record_change(root, entry, catalog)
            result = {"record": path.relative_to(root).as_posix(), "entry": entry}
    if getattr(args, "json", True):
        return json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    return review_markdown(result) if args.action == "review" else project_markdown(result)
