"use strict";

const path = require("node:path");
const {parseDocument, validateProject, validateRule} = require("@xiaomao361/chartmaker-core");
const {check, text, shape, id, rootPath, relativePath, readJson, readSource, readFile, createJson} = require("./files.cjs");
const {matchesConfiguration} = require("./config.cjs");

const MANIFEST = ".chartmaker/project.json";
const SCOPE = "仅核对已声明文件和关联。未登记的新判断、调用方和已移除标记仍需人工复查。";

function loadCatalog(paths, read = file => parseDocument(readFile(file))) {
  const entries = new Map();
  for (const file of paths) {
    const rule = read(file);
    id(rule?.id, file);
    check(!entries.has(rule.id), file + " 重复规则 " + rule.id);
    entries.set(rule.id, rule);
  }
  const rules = Object.fromEntries(entries);
  for (const [key, rule] of entries) {
    try { validateRule(rule, rules); }
    catch (e) { throw new Error(key + " · " + e.message, {cause: e}); }
  }
  return rules;
}

function uniqueTexts(values, at) {
  check(Array.isArray(values) && new Set(values).size === values.length, at + " 需要无重复项的数组");
  for (const item of values) text(item, at);
}

function inventory(manifest, catalog) {
  const {name, overview, flow, concepts = [], structure = [], relationships = [], workflows} = manifest;
  const view = {name, overview, flow, concepts, structure, relationships};
  if (workflows !== undefined) view.workflows = workflows;
  check(Array.isArray(manifest.modules), "modules 需要数组");
  view.modules = manifest.modules.map(item => {
    shape(item, "module", ["id", "name", "summary", "entrypoints"], ["questions"]);
    uniqueTexts(item.entrypoints, "module.entrypoints");
    check(item.entrypoints.length, "模块需要入口");
    const {entrypoints, ...module} = item;
    return {questions: [], ...module};
  });
  validateProject(view, catalog);
  const keys = Object.keys(catalog);
  const references = Object.fromEntries(keys.map(key => [key, []]));
  const modules = view.modules.map((item, i) => {
    let covered = 0;
    const questions = item.questions.map(q => {
      const linked = Object.hasOwn(q, "rule");
      if (linked) {
        covered++;
        references[q.rule].push({module: item.id, question: q.id});
      }
      return {...q, covered: linked};
    });
    const total = questions.length || null;
    const status = !total ? "unknown" : !covered ? "none" : covered === total ? "complete" : "partial";
    return {...item, entrypoints: manifest.modules[i].entrypoints, status, covered, total, questions};
  });
  const rules = Object.fromEntries(keys.map((key, i) => [key, {
    name: catalog[key].name, references: catalog[key].notes.references, path: manifest.rules[i],
  }]));
  return {...view, modules, rules, references, scope: "覆盖仅限当前已识别问题清单。新增发现的问题会扩充分母。",
    unlisted: keys.filter(key => !references[key].length).sort()};
}

function index(root, manifest) {
  shape(manifest, "project", ["schema", "name", "overview", "flow", "modules", "rules", "sources", "external"],
    ["concepts", "structure", "relationships", "workflows", "vue_directives"]);
  check(manifest.schema === 1, "project 仅支持 schema 1");
  for (const field of ["rules", "sources"]) uniqueTexts(manifest[field], field);
  check(Array.isArray(manifest.external), "external 需要数组");
  const catalog = loadCatalog(manifest.rules, file => readJson(root, file));
  const report = inventory(manifest, catalog);
  const {scanLinks} = require("./links.cjs");
  const gaps = [], configuration = [];
  const links = scanLinks(manifest.sources, manifest.external, catalog, file => readSource(root, file),
    gaps, {directives: manifest.vue_directives, configuration});
  if (gaps.length) report.template_gaps = gaps;
  if (configuration.length) report.configuration_gaps = configuration;
  report.links = links.map(({digest, ...link}) => link);
  const linked = new Set(links.map(link => link.rule));
  report.unlinked = Object.keys(catalog).filter(key => !linked.has(key)).sort();
  return {root, report, catalog, links};
}

function loadProject(root) {
  const base = rootPath(root);
  return index(base, readJson(base, MANIFEST));
}

function initialize(root, draft) {
  const project = index(rootPath(root), draft);
  createJson(project.root, MANIFEST, draft);
  return project.report;
}

function review({report, catalog}, paths) {
  const byFile = new Map(), parents = new Map();
  function add(map, key, value) {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(value);
  }
  for (const [key, item] of Object.entries(report.rules)) {
    add(byFile, item.path, key);
    for (const ref of item.references) add(parents, ref, key);
  }
  for (const link of report.links) add(byFile, link.path, link.rule);
  const files = Object.fromEntries(paths.map(file => [relativePath(file), [...(byFile.get(file) || [])].sort()]));
  const direct = new Set(Object.values(files).flat());
  const included = new Set(direct);
  // A Set iterator also visits the parents added during traversal. Cycles terminate.
  for (const key of included) for (const caller of parents.get(key) || []) included.add(caller);
  const keys = [...included].sort();
  const select = fn => Object.fromEntries(keys.map(k => [k, fn(k)]));
  const configuration = report.configuration_gaps?.filter(gap => paths.some(file => matchesConfiguration(gap, file)));
  return {
    scope: SCOPE, files, unmatched: Object.keys(files).filter(file => !files[file].length),
    ...(configuration?.length ? {configuration_gaps: configuration} : {}),
    callers: keys.filter(key => !direct.has(key)), rules: select(key => catalog[key]),
    paths: select(key => report.rules[key].path), questions: select(key => report.references[key]),
    links: report.links.filter(link => included.has(link.rule)),
  };
}

function instructions(root) {
  const fragment = readFile(path.join(__dirname, "../AGENTS.fragment.md"));
  let current = "";
  try { current = readSource(rootPath(root), "AGENTS.md"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const markers = ["<!-- chartmaker:begin -->", "<!-- chartmaker:end -->"];
  if (markers.some(mark => current.includes(mark))) {
    check(markers.every(mark => current.split(mark).length === 2) &&
      current.replaceAll("\r\n", "\n").includes(fragment.trim()), "已有指令片段不完整或曾被修改，请逐条合并");
    return current;
  }
  return current + (!current ? "" : current.endsWith("\n") ? "\n" : "\n\n") + fragment;
}

module.exports = {loadProject, loadCatalog, initialize, review, instructions};
