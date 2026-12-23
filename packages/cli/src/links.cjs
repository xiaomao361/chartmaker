"use strict";

const {check, compareText, digest} = require("./files.cjs");
const {extname} = require("node:path");
const ts = require("typescript");

const extensions = new Map([
  [".js", ts.ScriptKind.JS], [".mjs", ts.ScriptKind.JS], [".cjs", ts.ScriptKind.JS],
  [".ts", ts.ScriptKind.TS], [".mts", ts.ScriptKind.TS], [".cts", ts.ScriptKind.TS],
  [".tsx", ts.ScriptKind.TSX],
]);
const roles = new Set(["implementation", "parameter", "test"]);
const identifier = /^[$_\p{ID_Start}][$\u200c\u200d_\p{ID_Continue}]*$/u;
const ruleId = /^[A-Za-z][A-Za-z0-9_.-]*$/;
const markerPrefix = /^\/\/\s*@chartmaker\b/;
const marker = /^\/\/\s*@chartmaker:\s+([A-Za-z][A-Za-z0-9_.-]*)(?:[ \t]+role=([A-Za-z]+))?[ \t]*$/;

function isSource(path) {
  return typeof path === "string" && (extensions.has(extname(path)) || extname(path) === ".vue");
}

function validateSymbol(symbol) {
  check(typeof symbol === "string" && symbol.split(".").every(part => identifier.test(part)),
    "无效的具名 JS/TS 关联目标");
}

function jsxText(node, file) {
  // getStart() would skip significant spaces in the text between JSX tags.
  const text = file.text.slice(node.pos, node.end);
  // Keep uncommon whitespace and entity spellings conservatively: JSX
  // compilers can differ in which whitespace they trim and when they decode
  // entities. Normalize only ordinary source line wrapping and indentation.
  if (/[\v\f\u0085\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]|&#(?:\d+|x[\da-fA-F]+);/.test(text)) {
    return text;
  }
  const lines = text.split(/\r\n|\r|\n/);
  return lines.map((line, i) => {
    if (i > 0) line = line.replace(/^[ \t]+/, "");
    if (i < lines.length - 1) line = line.replace(/[ \t]+$/, "");
    return line;
  }).filter(Boolean).join(" ");
}

// getChildren retains tokens that forEachChild does not visit (for example,
// ++/--, let/const/var and import/type modifiers). AST boundaries distinguish
// statements even where an optional semicolon was inserted by ASI.
function syntax(node, file, stripParens = false) {
  // Grouping can end an optional chain, e.g. (a?.b).c and a?.b.c.
  if (stripParens && ts.isParenthesizedExpression(node) && !ts.isOptionalChain(node.expression)) {
    return syntax(node.expression, file, true);
  }
  let children = node.getChildren(file).filter(child => !ts.isJSDoc(child));
  if (children.length) {
    // Only a trailing separator is optional. Keep comma operators and
    // separators around omitted array elements, as well as for-loop semicolons.
    if (node.kind === ts.SyntaxKind.SyntaxList && children.at(-1).kind === ts.SyntaxKind.CommaToken) {
      children = children.slice(0, -1);
    }
    if (node.kind !== ts.SyntaxKind.ForStatement) {
      children = children.filter(child => child.kind !== ts.SyntaxKind.SemicolonToken);
    }
    if (ts.isArrowFunction(node)) {
      children = children.filter(child => child.kind !== ts.SyntaxKind.OpenParenToken
        && child.kind !== ts.SyntaxKind.CloseParenToken);
    }
    if (node.kind === ts.SyntaxKind.SyntaxList && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      // Indentation-only lines and JSX comment containers do not contribute
      // children. Whitespace on a single line and explicit {" "} do.
      children = children.filter(child => !(ts.isJsxText(child) && jsxText(child, file) === "")
        && !(ts.isJsxExpression(child) && !child.expression && !child.dotDotDotToken));
    }
    return [node.kind, children.map(child => syntax(child, file, stripParens))];
  }
  if (node.kind === ts.SyntaxKind.SyntaxList || node.kind === ts.SyntaxKind.OmittedExpression) {
    return [node.kind, []];
  }
  let value = node.getText(file);
  // Normalize ordinary string quoting and escapes. String expression
  // statements may be directives, whose raw spelling is significant.
  if (ts.isStringLiteral(node)) {
    value = ts.isExpressionStatement(node.parent) ? value.slice(1, -1) : node.text;
  } else if (ts.isJsxText(node)) {
    value = jsxText(node, file);
  } else if (ts.isIdentifier(node) || ts.isNumericLiteral(node)) {
    value = node.text;
  }
  return [node.kind, value];
}

function fingerprint(file, target) {
  let representation = syntax(target.node, file);
  if (ts.isVariableDeclaration(target.node)) {
    // A selected variable has its own initializer, but its storage kind and
    // declaration modifiers are on the enclosing statement.
    const list = target.node.parent;
    const modifiers = target.anchor.modifiers || [];
    const prefix = list.getChildren(file).filter(child => child.kind !== ts.SyntaxKind.SyntaxList);
    representation = [modifiers.map(node => syntax(node, file)), prefix.map(node => syntax(node, file)), representation];
  }
  return digest(JSON.stringify(["ts-ast-v1", extname(file.fileName), representation]));
}

function push(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

class Index {
  constructor(file, bindings = new Map()) {
    this.file = file;
    this.byStart = new Map();
    this.bySymbol = new Map();
    this.bindings = bindings;
    this.visit(file, "");
  }

  name(scope, name) {
    return scope ? scope + "." + name : name;
  }

  position(offset) {
    const {line, character} = this.file.getLineAndCharacterOfPosition(offset);
    return {line: line + 1, column: character};
  }

  positionKey(offset) {
    const {line, column} = this.position(offset);
    return line + "/" + column;
  }

  bindName(scope, name) {
    const symbol = this.name(scope, name);
    this.bindings.set(symbol, (this.bindings.get(symbol) || 0) + 1);
    return symbol;
  }

  bindPattern(scope, name) {
    if (ts.isIdentifier(name)) {
      this.bindName(scope, name.text);
    } else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
      for (const element of name.elements) {
        if (ts.isBindingElement(element)) this.bindPattern(scope, element.name);
      }
    }
  }

  add(scope, name, node, anchor = node, mark = true) {
    const symbol = this.bindName(scope, name.text);
    const start = ts.getNonDecoratorTokenPosOfNode(anchor, this.file);
    const target = {symbol, line: this.position(start).line, node, anchor};
    push(this.bySymbol, symbol, target);
    if (mark) {
      push(this.byStart, this.positionKey(start), target);
      for (const decorator of ts.getDecorators(anchor) || []) {
        push(this.byStart, this.positionKey(decorator.getStart(this.file)), target);
      }
    }
    return symbol;
  }

  visitFunction(node, scope) {
    for (const parameter of node.parameters) {
      if (ts.isIdentifier(parameter.name) && parameter.initializer && node.body) {
        this.add(scope, parameter.name, parameter);
      } else {
        this.bindPattern(scope, parameter.name);
      }
    }
    if (node.body) this.visit(node.body, scope);
  }

  visitInitializer(node, scope) {
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      this.visitFunction(node, scope);
    } else if (ts.isClassExpression(node)) {
      this.visitClass(node, scope);
    }
  }

  visitClass(node, scope) {
    for (const member of node.members) {
      if (ts.isConstructorDeclaration(member)) {
        const symbol = member.body ? this.add(scope, {text: "constructor"}, member) : this.bindName(scope, "constructor");
        this.visitFunction(member, symbol);
        continue;
      }
      const name = member.name;
      if (!name) continue;
      if (ts.isIdentifier(name)) {
        if ((ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member))
            && member.body) {
          const symbol = this.add(scope, name, member);
          this.visitFunction(member, symbol);
        } else if (ts.isPropertyDeclaration(member) && member.initializer) {
          const symbol = this.add(scope, name, member);
          this.visitInitializer(member.initializer, symbol);
        } else {
          this.bindName(scope, name.text);
        }
      } else {
        // A string/computed literal member cannot itself be linked as a
        // declaration, but can collide with an ordinary identifier member.
        const literal = ts.isComputedPropertyName(name) ? name.expression : name;
        if (ts.isStringLiteral(literal) && identifier.test(literal.text)) {
          this.bindName(scope, literal.text);
        }
      }
    }
  }

  visit(node, scope) {
    if (ts.isFunctionDeclaration(node)) {
      if (!node.name) return;
      const symbol = node.body ? this.add(scope, node.name, node) : this.bindName(scope, node.name.text);
      this.visitFunction(node, symbol);
      return;
    }
    if (ts.isClassDeclaration(node)) {
      if (node.name) this.visitClass(node, this.bindName(scope, node.name.text));
      return;
    }
    if (ts.isVariableStatement(node)) {
      const declarations = node.declarationList.declarations;
      for (const declaration of declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer) {
          const symbol = this.add(scope, declaration.name, declaration, node);
          this.visitInitializer(declaration.initializer, symbol);
        } else {
          this.bindPattern(scope, declaration.name);
        }
      }
      // Even an unsupported declarator makes a shared marker ambiguous.
      const key = this.positionKey(node.getStart(this.file));
      if (declarations.length > 1 && this.byStart.get(key)?.length === 1) {
        this.byStart.get(key).push(null);
      }
      return;
    }
    if (ts.isVariableDeclaration(node)) {
      this.bindPattern(scope, node.name);
      return;
    }
    if (ts.isImportClause(node) || ts.isNamespaceImport(node) || ts.isImportSpecifier(node)
        || ts.isImportEqualsDeclaration(node)) {
      if (node.name) this.bindName(scope, node.name.text);
      if (ts.isImportClause(node) && node.namedBindings) this.visit(node.namedBindings, scope);
      return;
    }
    if (ts.isModuleDeclaration(node)) {
      if (ts.isIdentifier(node.name)) this.bindName(scope, node.name.text);
      return;
    }
    // Do not attribute declarations inside unsupported anonymous callbacks,
    // object/class expressions or function expressions to an outer symbol.
    if (ts.isFunctionLike(node) || ts.isClassExpression(node)) return;
    ts.forEachChild(node, child => this.visit(child, scope));
  }

  resolve(symbol, at) {
    const candidates = this.bySymbol.get(symbol) || [];
    check(candidates.length, at + " 未找到目标 " + symbol);
    const parts = symbol.split(".");
    const unique = parts.every((_, i) => this.bindings.get(parts.slice(0, i + 1).join(".")) === 1);
    check(candidates.length === 1 && unique, at + " 目标有歧义 " + symbol);
    return candidates[0];
  }
}

// The AST token spans are aware of regex literals and template interpolation.
// Scan only the gaps between them, so marker-like strings never become comments.
function singleLineComments(file) {
  const comments = [];
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, file.text);
  let previousEnd = 0;
  function gap(start) {
    scanner.setTextPos(previousEnd);
    while (scanner.getTextPos() < start) {
      const kind = scanner.scan();
      if (kind === ts.SyntaxKind.SingleLineCommentTrivia && scanner.getTextPos() <= start) {
        comments.push({offset: scanner.getTokenPos(), text: scanner.getTokenText()});
      }
    }
  }
  function walk(node) {
    if (ts.isJSDoc(node)) return;
    const children = node.getChildren(file);
    if (children.length) {
      for (const child of children) walk(child);
    } else if (node.kind !== ts.SyntaxKind.SyntaxList && node.kind !== ts.SyntaxKind.OmittedExpression) {
      const start = ts.isJsxText(node) ? node.pos : node.getStart(file);
      if (start > previousEnd) gap(start);
      previousEnd = Math.max(previousEnd, node.end);
    }
  }
  walk(file);
  if (previousEnd < file.text.length) gap(file.text.length);
  return comments;
}

function markerLinks(index, path, catalog) {
  const markers = new Map();
  for (const comment of singleLineComments(index.file)) {
    if (!markerPrefix.test(comment.text)) continue;
    const {line, column} = index.position(comment.offset);
    const at = path + ":" + line;
    check(comment.offset - column >= (index.blockStart ?? 0)
      && !index.file.text.slice(comment.offset - column, comment.offset).trim(), at + " 标记必须独占一行");
    const match = marker.exec(comment.text);
    check(match, at + " 标记格式无效");
    const [, rule, role = "implementation"] = match;
    check(roles.has(role), at + " 无效关联角色 " + role);
    check(Object.hasOwn(catalog, rule), at + " 未定义规则 " + rule);
    markers.set(line + "/" + column, {line, column, rule, role});
  }
  return [...markers.values()].map(({line, column, rule, role}) => {
    const at = path + ":" + line;
    let next = line + 1;
    while (markers.has(next + "/" + column)) next++;
    const candidates = index.byStart.get(next + "/" + column) || [];
    check(candidates.length, at + " 标记后缺少同一缩进的可关联目标");
    check(candidates.length === 1, at + " 标记后的目标有歧义");
    const target = index.resolve(candidates[0].symbol, at);
    return link(index, path, rule, role, target, "marker");
  });
}

function link(index, path, rule, role, target, origin) {
  return {rule, role, path, symbol: target.symbol, line: target.line, origin,
    digest: fingerprint(index.file, target)};
}

// The TS parser accepts type annotations even in .js. The additional JS
// syntax pass uses only the provided source file, never imports or tsconfig.
function diagnostics(file) {
  if (file.parseDiagnostics.length || file.scriptKind !== ts.ScriptKind.JS) return file.parseDiagnostics;
  const host = {
    getSourceFile: name => name === file.fileName ? file : undefined,
    fileExists: name => name === file.fileName, readFile: () => undefined,
    getDefaultLibFileName: () => "", getCurrentDirectory: () => "",
    useCaseSensitiveFileNames: () => true, getCanonicalFileName: name => name,
    getNewLine: () => "\n", writeFile: () => {},
  };
  const options = {allowJs: true, noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.Latest};
  return ts.createProgram([file.fileName], options, host).getSyntacticDiagnostics(file);
}

function parseSource(path, source, filename = path) {
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, extensions.get(extname(filename)));
  const [diagnostic] = diagnostics(file);
  if (diagnostic) {
    const {line, character} = file.getLineAndCharacterOfPosition(diagnostic.start || 0);
    throw new Error(path + ":" + (line + 1) + ":" + (character + 1) + " 无法解析 JS/TS 源码："
      + ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
  }
  return file;
}

function scanLinks(sources, external, catalog, readSource, gaps = [], {directives, configuration} = {}) {
  check(Array.isArray(sources) && Array.isArray(external), "sources 和 external 需要数组");
  const watched = require("./directives.cjs").directiveNames(directives);
  const indexes = new Map();
  const seen = new Set();
  const links = [];
  function indexFor(path) {
    check(isSource(path), path + " 仅支持 JS/TS 和 Vue 单文件组件");
    if (!indexes.has(path)) {
      const source = readSource(path);
      check(typeof source === "string", path + " 需要 UTF-8 源码");
      indexes.set(path, extname(path) === ".vue"
        ? require("./vue.cjs").scanVue(path, source, {Index, parseSource, syntax})
        : {parts: [new Index(parseSource(path, source))]});
    }
    return indexes.get(path);
  }

  function add(value) {
    const key = JSON.stringify([value.rule, value.role, value.path, value.symbol]);
    check(!seen.has(key), "重复源码关联 " + key);
    seen.add(key);
    links.push(value);
  }

  const scanned = new Set();
  for (const path of sources) {
    check(!scanned.has(path), "重复扫描路径 " + path);
    scanned.add(path);
    for (const part of indexFor(path).parts) {
      for (const value of markerLinks(part, path, catalog)) add(value);
    }
  }

  for (const [i, entry] of external.entries()) {
    const at = "external[" + i + "]";
    const fields = ["rule", "role", "path", "symbol"];
    check(entry && typeof entry === "object" && !Array.isArray(entry)
      && Object.keys(entry).length === fields.length && fields.every(key => Object.hasOwn(entry, key)),
    at + " 字段无效");
    const {rule, role, path, symbol} = entry;
    check(typeof rule === "string" && ruleId.test(rule) && Object.hasOwn(catalog, rule), at + " 未定义规则 " + rule);
    check(roles.has(role), at + " 无效关联角色 " + role);
    validateSymbol(symbol);
    const index = indexFor(path).parts.find(part => part.bySymbol.has(symbol));
    check(index, at + " 未找到目标 " + symbol);
    add(link(index, path, rule, role, index.resolve(symbol, at), "external"));
  }

  // Only after processing both origins do we know which template conditions
  // have an explicit source link. No template creates a link on its own.
  for (const [path, index] of indexes) {
    if (index.applyTemplate) index.applyTemplate(links.filter(link => link.path === path), gaps, watched);
  }
  if (configuration) configuration.push(...require("./config.cjs").configurationGaps(indexes, links));
  return links.sort((a, b) => compareText(a.path, b.path) || a.line - b.line
    || compareText(a.rule, b.rule) || compareText(a.role, b.role));
}

module.exports = {scanLinks, validateSymbol, isSource};
