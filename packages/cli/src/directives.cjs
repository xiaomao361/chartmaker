"use strict";

const ts = require("typescript");
const {check} = require("./files.cjs");

const builtins = new Set(["if", "else", "else-if", "for", "on", "bind", "model", "show", "slot",
  "text", "html", "pre", "cloak", "once", "memo"]);

function directiveNames(extra = []) {
  check(Array.isArray(extra) && new Set(extra).size === extra.length,
    "vue_directives 需要不重复的指令名称数组");
  const names = new Set(["auth", "permission"]);
  for (const name of extra) {
    check(typeof name === "string" && /^v-[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)
      && !builtins.has(name.slice(2)), "vue_directives 只接受 v-access 形式的自定义指令名");
    names.add(name.slice(2));
  }
  return names;
}

function expression(code) {
  if (!code?.trim()) return;
  const file = ts.createSourceFile("directive.ts", "(" + code + "\n)", ts.ScriptTarget.Latest, true);
  const node = file.statements[0]?.expression;
  if (file.parseDiagnostics.length || file.statements.length !== 1 || !node || !ts.isParenthesizedExpression(node)) return;
  return {file, value: node.expression};
}

function unwrap(node) {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

// An imported permission constant may have no local definition. Only use
// registered handlers on THIS element. Never guess from nearby buttons.
function trackDirective(prop, element, {path, location, local, exposed, usage, gaps, syntax}) {
  const directive = "v-" + prop.name;
  const line = prop.loc.start.line;
  const at = path + ":" + line + " Vue 模板 " + directive;
  const symbols = new Set();
  function associate(identifier) {
    const symbol = exposed.get(identifier);
    if (usage.has(symbol)) symbols.add(symbol);
  }
  let value = null;
  if (prop.exp) {
    const parsed = expression(prop.exp.content);
    check(parsed, at + " 无法解析权限表达式");
    value = syntax(parsed.value, parsed.file, true);
    function collect(node) {
      if (ts.isIdentifier(node) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
          && !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)) associate(node.text);
      ts.forEachChild(node, collect);
    }
    collect(parsed.value);
  }
  const events = [];
  let uncertain = local || (prop.arg && !prop.arg.isStatic);
  for (const event of element.props) {
    if (!event.rawName || event.name !== "on") continue;
    const parsed = expression(event.exp?.content);
    if (!event.arg?.isStatic || !parsed) {
      uncertain = true;
      continue;
    }
    const handler = unwrap(parsed.value);
    const target = ts.isCallExpression(handler) ? unwrap(handler.expression) : handler;
    if (!ts.isIdentifier(target)) {
      uncertain = true;
      continue;
    }
    if (usage.has(exposed.get(target.text))) {
      associate(target.text);
      events.push([event.rawName, syntax(handler, parsed.file, true)]);
    }
  }
  if (!symbols.size) {
    gaps.push(at + " 未关联权限判断或同一元素的具名事件处理函数，请核对并登记");
    return;
  }
  if (uncertain) gaps.push(at + " 含局部作用域或动态绑定，请核对权限和处理函数的实际指向");
  // Include arguments and modifiers in the proof, but never export their
  // values, the expression, or the event source in the review payload.
  const evidence = [location, local, prop.rawName, value, events];
  for (const symbol of symbols) usage.get(symbol).push({evidence, directive, line});
}

module.exports = {directiveNames, trackDirective};
