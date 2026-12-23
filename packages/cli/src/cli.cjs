#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const {parseArgs} = require("node:util");
const cm = require("@xiaomao361/chartmaker-core");
const {check, readFile, rootPath, withWriteLock} = require("./files.cjs");
const {loadProject, loadCatalog, initialize, review, instructions} = require("./project.cjs");
const display = require("./display.cjs");

const commands = {
  check: "FILE...                              校验规则与引用",
  show: "FILE [--related FILE]                  输出决策表和 Mermaid 图",
  eval: "FILE INPUTS [--related FILE]           用 JSON 试算",
  compare: "BEFORE AFTER [--related FILE] [--after-related FILE] [--limit N] [--json]",
  init: "ROOT DRAFT [--json]                    校验并新建项目清单",
  instructions: "ROOT                            预览项目指令",
  map: "ROOT [--json]                           业务地图与源码关联",
  review: "ROOT PATH... [--json]                查阅关联规则和复查范围",
  verify: "ROOT [--mode warn|strict] [--json]   分列实际变更和其他待复核位置，不更新基线",
  record: "ROOT ID RULE KIND --reason TEXT --revision TEXT --file PATH --check TEXT [--bind KEY]",
  changes: "ROOT                                读取技术核对记录",
  confirm: "ROOT RULE --owner NAME --evidence TEXT --accept DIGEST",
  snapshot: "ROOT VERSION [--backfill RULE]     记录项目版本",
  history: "ROOT|BUNDLE [--preview] [--backfill RULE] [--json]",
  diff: "ROOT|BUNDLE [--before ID --after ID] [--preview] [--backfill RULE] [--json]",
  export: "ROOT [--preview] [--backfill RULE]   导出阅读包",
};
const help = ["海图师 · Node CLI · chartmaker 或 cm", "",
  ...Object.entries(commands).map(([name, usage]) => "  " + name + " " + usage),
  "", "KIND 可取 add / modify / delete / backfill / no_change。--file、--check、--related、--after-related、--backfill 可重复。",
  "verify 默认为 warn。strict 下待复核退出 1，校验失败退出 2。只有负责人明确认可后才可执行 confirm。"].join("\n");

const spec = {
  check: [1, "+", []],
  show: [1, 1, ["related"]],
  eval: [2, 2, ["related"]],
  compare: [2, 2, ["related", "after-related", "limit", "json"]],
  init: [2, 2, ["json"]],
  instructions: [1, 1, []],
  map: [1, 1, ["json"]],
  review: [2, "+", ["json"]],
  verify: [1, 1, ["mode", "json"]],
  record: [4, 4, ["bind"], ["reason", "revision", "file", "check"]],
  changes: [1, 1, []],
  confirm: [2, 2, [], ["owner", "evidence", "accept"]],
  snapshot: [2, 2, ["backfill"]],
  history: [1, 1, ["preview", "backfill", "json"]],
  diff: [1, 1, ["preview", "backfill", "before", "after", "json"]],
  export: [1, 1, ["preview", "backfill"]],
};

function parse(action, args) {
  check(Object.hasOwn(spec, action), "未知命令，请运行 chartmaker --help");
  const [min, max, optional, required = []] = spec[action];
  const options = Object.create(null);
  for (const key of [...optional, ...required]) {
    const multiple = ["file", "check", "related", "after-related", "backfill"].includes(key);
    options[key] = {type: ["json", "preview"].includes(key) ? "boolean" : "string", multiple};
  }
  const {positionals, values, tokens} = parseArgs({args, options, allowPositionals: true, tokens: true});
  const syntax = "用法 " + action + " " + commands[action];
  check(positionals.length >= min && (max === "+" || positionals.length <= max), syntax);
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    check(options[token.name].multiple || !seen.has(token.name), "选项重复 --" + token.name);
    seen.add(token.name);
  }
  for (const key of required) check(seen.has(key), syntax);
  return {positionals, values};
}

function execute(action, args, options) {
  const [target, second, third, fourth] = args;
  const json = options.json;
  if (action === "check") return {validated: Object.keys(loadCatalog(args))};
  if (["eval", "compare", "show"].includes(action)) {
    const primary = (file, related = []) => Object.values(loadCatalog([file, ...related]))[0];
    const rule = primary(target, options.related);
    if (action === "show") return display.describe(rule);
    if (action === "eval") {
      const result = cm.evaluateJson(rule, second);
      process.exitCode = result.status === "known" ? 0 : 1;
      return result;
    }
    check(options.limit === undefined || /^\d+$/.test(options.limit), "--limit 需要正整数");
    const after = primary(second, options["after-related"]);
    const report = cm.compare(rule, after, Number(options.limit ?? 256));
    return json ? report : display.impact(report);
  }
  if (action === "verify") {
    const {verify, formatVerification} = require("./gate.cjs");
    const result = verify(target, options.mode);
    process.exitCode = result.exit_code;
    return json ? result : formatVerification(result);
  }
  if (["history", "diff", "export"].includes(action)) {
    const {readHistory, selectPair} = require("./history.cjs");
    check(!options.backfill || options.preview, "临时标注补录时须使用 --preview");
    const file = action !== "export" && fs.lstatSync(target).isFile();
    check(!file || !options.preview, "独立阅读包不含宿主工作区");
    const data = file ? cm.parseBundle(readFile(target)) : readHistory(rootPath(target), options);
    if (action === "export") return data;
    if (action === "history") return json ? data : display.history(data, options.preview);
    const result = cm.compareVersions(...selectPair(data, options.before, options.after));
    return json ? result : display.diff(result);
  }

  const root = rootPath(target);
  if (action === "changes") return require("./gate.cjs").loadRecords(root);
  if (action === "instructions") return instructions(root);
  if (action === "init" || action === "map") {
    const report = action === "init" ? initialize(root, cm.parseDocument(readFile(second))) : loadProject(root).report;
    return json ? report : display.map(report);
  }
  if (action === "review") {
    const result = review(loadProject(root), args.slice(1));
    return json ? result : display.review(result);
  }
  return withWriteLock(root, () => {
    if (action === "snapshot") return require("./history.cjs").snapshot(root, second, options.backfill);
    const project = loadProject(root);
    if (action === "confirm") {
      check(Object.hasOwn(project.catalog, second), "找不到规则 " + second);
      return require("./consent.cjs").confirm(root, project.catalog[second], options);
    }
    check(action === "record", "未知写入命令");
    const entry = {id: second, rule: third, kind: fourth, reason: options.reason,
      revision: options.revision, files: options.file, checks: options.check};
    return require("./gate.cjs").record(project, entry, options.bind);
  });
}

function main([action, ...args]) {
  if (action === "--version") return require("../package.json").version;
  if (!action || ["--help", "-h"].includes(action) || args[0] === "--help") return help;
  const {positionals, values} = parse(action, args);
  return execute(action, positionals, values);
}

try {
  const output = main(process.argv.slice(2));
  const rendered = typeof output === "string" ? output : JSON.stringify(output, null, 2);
  process.stdout.write(rendered.endsWith("\n") ? rendered : rendered + "\n");
} catch (error) {
  console.error("chartmaker · " + error.message);
  process.exitCode = 2;
}
