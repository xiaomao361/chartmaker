"use strict";

const {validateBundle, validateSnapshot} = require("@xiaomao361/chartmaker-core");
const {canonical, check, text, readJson, writeJson} = require("./files.cjs");
const {loadProject} = require("./project.cjs");
const {inspect} = require("./gate.cjs");
const {behaviorDigest} = require("./consent.cjs");

const HISTORY = ".chartmaker/history.json";

function read(root) {
  const data = readJson(root, HISTORY, true);
  if (data === undefined) return {schema: 1, versions: [], working: null};
  validateBundle(data);
  check(data.versions.length, "项目历史缺少首份基线");
  return data;
}

function current(data) {
  return data.working ?? data.versions.at(-1) ?? {rules: {}, states: {}};
}

function projectView(report) {
  const keys = ["name", "overview", "flow", "concepts", "structure", "relationships"];
  const project = Object.fromEntries(keys.map(key => [key, report[key]]));
  if (Object.hasOwn(report, "workflows")) project.workflows = report.workflows;
  project.modules = report.modules.map(module => ({id: module.id, name: module.name, summary: module.summary,
    questions: module.questions.map(({id, question, rule}) => rule === undefined ? {id, question} : {id, question, rule})}));
  return project;
}

function working(project, data, backfill, inspection = inspect(project)) {
  const {report, catalog} = project;
  const {rows, latest} = inspection;
  const old = current(data);
  const marked = new Set(backfill);
  check([...marked].every(key => Object.hasOwn(catalog, key)), "补录规则不在当前项目清单中");

  const states = Object.fromEntries(rows.filter(row => Object.hasOwn(catalog, row.rule)).map(row => {
    const key = row.rule;
    let supplement;
    if (Object.hasOwn(old.states, key)) {
      supplement = old.states[key].backfill;
      check(!marked.has(key) || supplement, `${key} 已有正式记录，不能改为补录`);
    } else {
      // Only a bound, current technical review can imply a backfill.
      supplement = marked.has(key) || (row.technical === "reviewed" && latest.get(key)?.kind === "backfill");
    }
    return [key, {technical: row.technical, business: row.business.status, backfill: supplement}];
  }));
  return validateSnapshot({id: "working", project: projectView(report), rules: catalog, states}, true);
}

function readHistory(root, {preview = false, backfill = []} = {}) {
  const data = read(root);
  if (preview) data.working = working(loadProject(root), data, backfill);
  check(data.versions.length || data.working, "暂无正式记录，请先建立基线或预览工作版");
  return data;
}

function previewWorking(project, inspection) {
  return working(project, read(project.root), [], inspection);
}

function businessChanged(old, next) {
  if (Object.keys(old.rules).some(key => !Object.hasOwn(next.rules, key))) return true;
  return Object.entries(next.rules).some(([key, rule]) => Object.hasOwn(old.rules, key)
    ? behaviorDigest(old.rules[key]) !== behaviorDigest(rule)
    : !next.states[key].backfill);
}

function snapshot(root, version, backfill = []) {
  text(version, "项目版本号");
  check(version !== "working" && !/^[\p{White_Space}\u001c-\u001f]|[\p{White_Space}\u001c-\u001f]$/u.test(version),
    "项目版本号无效或使用保留名 working");
  const data = read(root);
  const versions = data.versions;
  const next = working(loadProject(root), data, backfill);
  let action;
  if (!versions.length || businessChanged(current(data), next)) {
    check(!versions.some(item => item.id === version), "项目版本号已使用，不能覆盖历史");
    versions.push({...next, id: version});
    data.working = null;
    action = "created";
  } else {
    const closed = {...versions.at(-1), id: "working"};
    const overlay = canonical(closed) === canonical(next) ? null : next;
    action = canonical(data.working) === canonical(overlay) ? "unchanged" : "coverage_updated";
    data.working = overlay;
  }
  if (action !== "unchanged") writeJson(root, HISTORY, validateBundle(data));
  return {action, version: versions.at(-1).id, count: versions.length};
}

function selectPair(bundle, before, after) {
  const versions = bundle.versions;
  if (before == null && after == null) {
    check(versions.length >= 2, "至少需要两份正式版本才能默认比较");
    return versions.slice(-2);
  }
  check(before != null && after != null, "任选版本比较需要同时指定起止版本");
  const byId = new Map(versions.map(item => [item.id, item]));
  if (bundle.working !== null) byId.set("working", bundle.working);
  for (const version of [before, after]) check(byId.has(version), `未找到项目版本 ${version}`);
  return [byId.get(before), byId.get(after)];
}

module.exports = {readHistory, previewWorking, snapshot, selectPair};
