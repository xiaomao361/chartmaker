"use strict";

const ts = require("typescript");
const {check, compareText, digest} = require("./files.cjs");
const {trackDirective} = require("./directives.cjs");

function parseComponent(path, source) {
  let compiler;
  try { compiler = require("@vue/compiler-sfc"); }
  catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    throw new Error(path + " 需要 Vue 解析器，请安装与项目 Vue 版本匹配的 @vue/compiler-sfc@^3.4.0", {cause: error});
  }
  // Parse only. Never resolve imports, preprocessors, src blocks or host config.
  const {descriptor, errors} = compiler.parse(source, {filename: path, sourceMap: false, ignoreEmpty: false});
  if (errors.length) {
    const first = errors[0];
    const pos = first.loc?.start;
    throw new Error(path + ":" + (pos?.line ?? 1) + ":" + (pos?.column ?? 1)
      + " 无法解析 Vue 单文件组件：" + first.message);
  }
  for (const block of [descriptor.script, descriptor.scriptSetup, descriptor.template].filter(Boolean)) {
    const at = path + ":" + block.loc.start.line;
    const languages = block.type === "template" ? ["html"] : ["js", "ts", "tsx"];
    check(!Object.hasOwn(block.attrs, "src"), at + " 不支持 Vue 外部 src");
    check(!Object.hasOwn(block.attrs, "lang") || languages.includes(block.lang),
      at + " 不支持 Vue " + block.type + " lang=" + block.lang);
  }
  if (descriptor.script && descriptor.scriptSetup) {
    check(descriptor.script.lang === descriptor.scriptSetup.lang,
      path + ":" + descriptor.scriptSetup.loc.start.line + " 两个 script 的 lang 必须一致");
  }
  return descriptor;
}

function unwrap(node) {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

function setup(index, path, expose) {
  for (const node of index.file.statements) {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || node.isTypeOnly) continue;
    if (ts.isExportAssignment(node) || ts.isExportDeclaration(node)
        || node.modifiers?.some(mod => mod.kind === ts.SyntaxKind.ExportKeyword)) {
      throw new Error(path + ":" + index.position(node.getStart(index.file)).line
        + " 不支持 script setup 中的运行时导出");
    }
  }
  for (const [symbol, targets] of index.bySymbol) {
    const target = targets.find(t => ts.isSourceFile(t.anchor.parent));
    if (target) expose(symbol, symbol, target.line);
  }
}

// Only the exported component options contribute members, never a similarly
// named nested object, an imported mixin or the result of a factory invocation.
function options(index, path, expose) {
  const defaults = index.file.statements.filter(node => ts.isExportAssignment(node) && !node.isExportEquals);
  if (!defaults.length) return;
  check(defaults.length === 1, path + " 默认导出有歧义");
  let value = unwrap(defaults[0].expression);
  if (ts.isCallExpression(value) && ts.isIdentifier(value.expression)
      && value.expression.text === "defineComponent" && value.arguments.length) {
    value = unwrap(value.arguments[0]);
  }
  if (!ts.isObjectLiteralExpression(value)) return;

  const sections = new Set();
  for (const prop of value.properties) {
    if (!prop.name || ts.isComputedPropertyName(prop.name)) {
      const at = path + ":" + index.position(prop.getStart(index.file)).line;
      check(!sections.size, at + " 动态属性或展开可能覆盖已声明的 Vue 选项");
      continue;
    }
    const section = prop.name?.text;
    if (section !== "computed" && section !== "methods") continue;
    const at = path + ":" + index.position(prop.getStart(index.file)).line;
    check(!sections.has(section), at + " 重复的 " + section + " 有歧义");
    sections.add(section);
    if (!ts.isPropertyAssignment(prop) || !ts.isObjectLiteralExpression(prop.initializer)) continue;
    // A named import of Vue's computed can coexist with the Options namespace.
    if (!index.bindings.has(section)) index.bindName("", section);
    for (const member of prop.initializer.properties) {
      const name = member.name;
      check(name && !ts.isComputedPropertyName(name), at + " 不支持 " + section + " 的动态属性或展开");
      const initializer = ts.isPropertyAssignment(member) && member.initializer;
      if (ts.isIdentifier(name) && (ts.isMethodDeclaration(member) || (initializer &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)
            || (section === "computed" && ts.isObjectLiteralExpression(initializer)))))) {
        const symbol = index.add(section, name, member);
        expose(name.text, symbol, index.position(member.getStart(index.file)).line);
      } else {
        // Unlinkable properties can still shadow an identifier in the same object.
        index.bindName(section, name.text);
      }
    }
  }
}

const bindings = new Set(["disabled", "hidden", "readonly", "required", "aria-disabled", "aria-hidden", "inert"]);

function directive(prop) {
  if (!prop.rawName) return;
  if (["if", "else-if", "show"].includes(prop.name)) return "v-" + prop.name;
  if (prop.name !== "bind") return;
  if (!prop.arg?.isStatic) return "v-bind";
  if (bindings.has(prop.arg.content)) return ":" + prop.arg.content;
}

function simpleName(node) {
  node = unwrap(node);
  while (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    node = unwrap(node.operand);
  }
  if (ts.isCallExpression(node) && node.arguments.every(arg => ts.isIdentifier(arg) || ts.isLiteralExpression(arg))) {
    node = unwrap(node.expression);
  }
  return ts.isIdentifier(node) ? node.text : null;
}

function conditions(path, template, exposed, usage, gaps, syntax, watched) {
  if (!template) return;
  check(template.ast, path + " 无法解析 Vue 模板");
  function visit(parent, route, scoped) {
    let ordinal = 0;
    let branch = false;
    for (const child of parent.children) {
      if (!child.tag) {
        if (child.loc.source.trim() && !child.loc.source.startsWith("<!--")) branch = false;
        continue;
      }
      const location = [...route, [child.tag, ordinal++]];
      const local = scoped || child.props.some(p => p.rawName && ["slot", "for"].includes(p.name));
      const branches = child.props.filter(p => p.rawName && ["if", "else-if", "else"].includes(p.name));
      check(branches.length <= 1 && (!branches.length || branches[0].name === "if" || branch),
        path + ":" + child.loc.start.line + " 无法解析 Vue 模板条件分支");
      branch = branches.length > 0 && branches[0].name !== "else";
      for (const prop of child.props) {
        if (prop.rawName && watched.has(prop.name)) {
          trackDirective(prop, child, {path, location, local, exposed, usage, gaps, syntax});
        }
      }
      const props = child.props.filter(directive).sort((a, b) => compareText(directive(a), directive(b)));
      const seen = new Set();
      for (const prop of props) {
        const kind = directive(prop);
        const at = path + ":" + prop.loc.start.line + " Vue 模板 " + kind;
        check(kind === "v-bind" || !seen.has(kind), at + " 重复条件有歧义");
        seen.add(kind);
        // Vue 3.5 accepts :disabled as shorthand for :disabled="disabled".
        const code = prop.exp?.content ?? (kind.startsWith(":") ? prop.arg.content : "");
        check(code.trim(), at + " 缺少条件表达式");
        const file = ts.createSourceFile("condition.ts", "(" + code + "\n)", ts.ScriptTarget.Latest, true);
        const expression = file.statements[0]?.expression;
        check(!file.parseDiagnostics.length && file.statements.length === 1 && expression
          && ts.isParenthesizedExpression(expression), at + " 无法解析条件表达式");
        const value = unwrap(expression);
        const name = simpleName(value);
        if (local || !name || kind === "v-bind") {
          gaps.push(at + " 复杂条件，请提取具名判断并关联");
        } else if (!usage.has(exposed.get(name))) {
          gaps.push(at + " 未关联具名判断 " + name);
        }

        // Keep conservative evidence even for complex conditions. This does
        // not assert that local variables or arbitrary expressions are covered.
        const symbols = new Set();
        function collect(node) {
          if (ts.isIdentifier(node) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) {
            const symbol = exposed.get(node.text);
            if (usage.has(symbol)) symbols.add(symbol);
          }
          ts.forEachChild(node, collect);
        }
        collect(value);
        const dynamicArg = kind === "v-bind" ? prop.arg?.content : null;
        const evidence = [location, local, kind, dynamicArg, prop.modifiers.map(m => m.content ?? m), syntax(value, file, true)];
        for (const symbol of symbols) {
          usage.get(symbol).push({evidence, directive: kind, line: prop.loc.start.line});
        }
      }
      visit(child, location, local);
    }
  }
  visit(template.ast, [], false);
}

function scanVue(path, source, {Index, parseSource, syntax}) {
  const {script, scriptSetup, template} = parseComponent(path, source);
  const counts = new Map(), exposed = new Map();
  function expose(name, symbol, line) {
    check(!exposed.has(name), path + ":" + line + " Vue 模板目标有歧义 " + name);
    exposed.set(name, symbol);
  }

  const parts = [script, scriptSetup].filter(Boolean).map(block => {
    // Preserve original line and column numbers without passing HTML to TS.
    const start = block.loc.start.offset;
    const padding = source.slice(0, start).replace(/[^\r\n\u2028\u2029]/g, " ");
    const filename = path + "." + (block.lang ?? "js");
    const index = new Index(parseSource(path, padding + block.content, filename), counts);
    index.blockStart = start;
    index.setup = block === scriptSetup;
    return index;
  });
  for (const index of parts) {
    if (index.setup) setup(index, path, expose);
    else options(index, path, expose);
  }

  function applyTemplate(links, gaps, watched) {
    const usage = new Map(links.map(link => [link.symbol, []]));
    conditions(path, template, exposed, usage, gaps, syntax, watched);
    for (const link of links) {
      const part = parts.find(index => index.bySymbol.has(link.symbol));
      const uses = usage.get(link.symbol);
      // Keep the v1 fingerprint stable. Navigation is always based on the
      // current source, even when only line numbers have changed.
      link.digest = digest(JSON.stringify(["vue-sfc-v1", part.setup, link.digest, uses.map(use => use.evidence)]));
      if (uses.length) link.template_conditions = uses.map(({directive, line}) => ({directive, line}));
    }
  }
  return {parts, applyTemplate};
}

module.exports = {scanVue};
