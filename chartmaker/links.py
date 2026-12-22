"""Locate rule associations in Python source without importing project code."""

import ast
from collections import Counter, defaultdict
from dataclasses import dataclass
import io
from pathlib import Path
import re
import tokenize

from .paths import project_file
from .schema import RuleError, _id, _list, _object, _require, _text


_ROLES = ("implementation", "parameter", "test")
_MARKER_PREFIX = re.compile(r"#\s*@chartmaker\b")
_MARKER = re.compile(r"#\s*@chartmaker:\s+([A-Za-z][A-Za-z0-9_.-]*)(?:[ \t]+role=([A-Za-z]+))?[ \t]*")


@dataclass(frozen=True)
class _Target:
    symbol: str
    line: int
    node: ast.AST


class _Index(ast.NodeVisitor):
    def __init__(self, tree, tokens):
        self.scope = []
        self.by_start = defaultdict(list)
        self.by_symbol = defaultdict(list)
        self.bindings = Counter()
        self.ats = [token.start for token in tokens if token.type == tokenize.OP and token.string == "@"]
        self.visit(tree)

    def _name(self, name):
        return ".".join([*self.scope, name])

    def _add(self, node, name):
        symbol = self._name(name)
        target = _Target(symbol, node.lineno, node)
        self.bindings[symbol] += 1
        self.by_symbol[symbol].append(target)
        self.by_start[node.lineno, node.col_offset].append(target)
        for decorator in getattr(node, "decorator_list", ()):
            # The expression can start on a later line, e.g. @(\n decorator\n).
            position = max(pos for pos in self.ats if pos[1] == node.col_offset
                           and pos <= (decorator.lineno, decorator.col_offset))
            self.by_start[position].append(target)

    def _visit_body(self, node):
        self.scope.append(node.name)
        for statement in node.body:
            self.visit(statement)
        self.scope.pop()

    def visit_ClassDef(self, node):
        self.bindings[self._name(node.name)] += 1
        self._visit_body(node)

    def visit_FunctionDef(self, node):
        self._add(node, node.name)
        self._visit_body(node)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Assign(self, node):
        for target in node.targets:
            if isinstance(target, ast.Name):
                self._add(node, target.id)

    def visit_AnnAssign(self, node):
        if isinstance(node.target, ast.Name) and node.value is not None:
            self._add(node, node.target.id)

    def resolve(self, symbol, at):
        candidates = self.by_symbol.get(symbol, ())
        _require(candidates, f"{at} 未找到目标 {symbol}")
        parts = symbol.split(".")
        unique = all(self.bindings[".".join(parts[:i])] == 1 for i in range(1, len(parts) + 1))
        _require(len(candidates) == 1 and unique, f"{at} 目标有歧义 {symbol}")
        return candidates[0]


def _read(file, path):
    try:
        with tokenize.open(file) as stream:
            source = stream.read()
        tokens = list(tokenize.generate_tokens(io.StringIO(source).readline))
        tree = ast.parse(source, filename=path)
    except (OSError, UnicodeError, SyntaxError, tokenize.TokenError, LookupError) as exc:
        raise RuleError(f"{path} 无法解析 Python 源码：{exc}") from exc
    return _Index(tree, tokens), tokens


def _marker_links(path, index, tokens, known_ids):
    markers = {}
    for token in tokens:
        if token.type != tokenize.COMMENT or not _MARKER_PREFIX.match(token.string):
            continue
        line, column = token.start
        at = f"{path}:{line}"
        _require(not token.line[:column].strip(), f"{at} 标记必须独占一行")
        match = _MARKER.fullmatch(token.string)
        _require(match, f"{at} 标记格式无效")
        rule, role = match.groups()
        role = role or "implementation"
        _require(role in _ROLES, f"{at} 无效关联角色 {role}")
        _require(rule in known_ids, f"{at} 未定义规则 {rule}")
        markers[line, column] = (rule, role)

    for (line, column), (rule, role) in markers.items():
        at = f"{path}:{line}"
        next_line = line + 1
        while (next_line, column) in markers:
            next_line += 1
        candidates = index.by_start.get((next_line, column), ())
        _require(candidates, f"{at} 标记后缺少同一缩进的可关联目标")
        _require(len(candidates) == 1, f"{at} 标记后的目标有歧义")
        target = index.resolve(candidates[0].symbol, at)
        yield _link(rule, role, path, target, "marker")


def _link(rule, role, path, target, origin):
    return {"rule": rule, "role": role, "path": path, "symbol": target.symbol,
            "line": target.line, "origin": origin}


def scan_links(root, sources, external, known_ids):
    """Scan explicit Python paths and resolve external links to named definitions.

    Markers occupy consecutive lines immediately before a definition, decorator
    or named assignment with the same indentation. External-only files are
    parsed to resolve specified symbols; discovery is limited to ``sources``.
    Qualified symbols describe lexical scopes (e.g. ``Loan.duration``).
    """
    root = Path(root).resolve()
    _list(sources, "sources", empty=True)
    _list(external, "external", empty=True)
    indexes = {}
    seen = set()
    links = []

    def index_for(relative):
        _text(relative, "关联路径")
        file = project_file(root, relative).resolve()
        path = file.relative_to(root).as_posix()
        _require(Path(path).suffix == ".py", f"{path} 仅支持 Python 文件")
        if path not in indexes:
            indexes[path] = _read(file, path)
        return path, indexes[path]

    def add(link):
        key = tuple(link[field] for field in ("rule", "role", "path", "symbol"))
        _require(key not in seen, f"重复源码关联 {' / '.join(key)}")
        seen.add(key)
        links.append(link)

    scanned = set()
    for relative in sources:
        path, (index, tokens) = index_for(relative)
        _require(path not in scanned, f"重复扫描路径 {path}")
        scanned.add(path)
        for link in _marker_links(path, index, tokens, known_ids):
            add(link)

    for i, entry in enumerate(external):
        at = f"external[{i}]"
        _object(entry, at, ("rule", "role", "path", "symbol"))
        rule, role, symbol = entry["rule"], entry["role"], entry["symbol"]
        _id(rule, at)
        _require(rule in known_ids, f"{at} 未定义规则 {rule}")
        _require(role in _ROLES, f"{at} 无效关联角色 {role!r}")
        _text(symbol, at + ".symbol")
        path, (index, _) = index_for(entry["path"])
        target = index.resolve(symbol, at)
        add(_link(rule, role, path, target, "external"))

    return sorted(links, key=lambda link: (link["path"], link["line"], link["rule"], link["role"]))
