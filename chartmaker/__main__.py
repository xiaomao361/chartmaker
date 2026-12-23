"""Command-line entry point. Local rule analysis and project maintenance."""

import argparse
import json
from pathlib import Path

from . import __version__, workflow
from .compare import compare
from .engine import evaluate
from .gate import format_verification, verify
from .render import describe, impact
from .schema import load_catalog, load_rule, parse_json


def _json(value):
    return json.dumps(value, indent=2, ensure_ascii=False)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="python3 -m chartmaker", description="海图师 · 规则校验与版本比较")
    parser.add_argument("--version", action="version", version=f"chartmaker {__version__}")
    commands = parser.add_subparsers(dest="action", required=True)
    check = commands.add_parser("check", help="校验同一快照下的规则及引用")
    check.add_argument("files", nargs="+")
    show = commands.add_parser("show", help="生成规则说明、决策表和 Mermaid 流程图")
    run = commands.add_parser("eval", help="按 JSON 输入求值，输出结构化路径")
    diff = commands.add_parser("compare", help="比较同一规则的两个版本")
    for cmd in (show, run, diff):
        cmd.add_argument("file", help="规则 JSON 文件")
        cmd.add_argument("--related", action="append", default=[], help="同一快照中的关联规则，可重复")
    run.add_argument("inputs", help="JSON 对象")
    diff.add_argument("after", help="新版 JSON 文件")
    diff.add_argument("--after-related", action="append", default=[], help="新版关联规则，可重复")
    diff.add_argument("--limit", type=int, default=256)
    diff.add_argument("--json", action="store_true", help="输出机器可读比较报告")
    demo = commands.add_parser("demo", help="运行内置借阅样例")
    demo.add_argument("--limit", type=int, default=256)
    workflow.add_commands(commands)
    args = parser.parse_args(argv)

    try:
        if args.action == "verify":
            result = verify(args.root, args.mode)
            print(_json(result) if args.json else format_verification(result))
            return result["exit_code"]
        if getattr(args, "workflow", False):
            print(workflow.run(args), end="")
        elif args.action == "demo":
            demo_dir = Path(__file__).resolve().parent / "demo"
            base, *variants = [load_rule(demo_dir / f"{v}.json") for v in "ABC"]
            parts = [describe(base)]
            for variant in variants:
                parts.append(impact(base, variant, compare(base, variant, args.limit)))
            print("\n".join(parts), end="")
        elif args.action == "check":
            print(_json({"validated": list(load_catalog(args.files))}))
        else:
            rule = next(iter(load_catalog([args.file, *args.related]).values()))
            if args.action == "show":
                print(describe(rule), end="")
            elif args.action == "eval":
                decision = evaluate(rule, parse_json(args.inputs))
                print(_json(decision))
                return 0 if decision["status"] == "known" else 1
            elif args.action == "compare":
                after = next(iter(load_catalog([args.after, *args.after_related]).values()))
                report = compare(rule, after, args.limit)
                if args.json:
                    print(_json(report))
                else:
                    print(impact(rule, after, report), end="")
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
