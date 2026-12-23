"use strict";

const {extname} = require("node:path").posix;
const {canonical, check, compareText, createJson, digest, id, listDir, readJson, relativePath,
  shape, text} = require("./files.cjs");
const {isSource, validateSymbol} = require("./links.cjs");

const DIRECTORY = ".chartmaker/changes";
const KINDS = ["add", "modify", "delete", "backfill", "no_change"];
const FIELDS = ["id", "rule", "kind", "reason", "revision", "files", "checks"];
const LINK_FIELDS = ["path", "symbol", "role", "origin"];

function checkDigest(value) {
  check(typeof value === "string" && /^[0-9a-f]{64}$/.test(value),
    "指纹需要 64 位小写十六进制 SHA-256 摘要");
}

function validateFingerprint(value, archived) {
  shape(value, "fingerprint", ["definition", "links"]);
  checkDigest(value.definition);
  check(Array.isArray(value.links), "fingerprint.links 需要数组");
  const seen = new Set();
  for (const link of value.links) {
    shape(link, "fingerprint.link", [...LINK_FIELDS, "digest"]);
    checkDigest(link.digest);
    relativePath(link.path);
    text(link.symbol, "symbol");
    // A Python proof can be replayed from history without parsing its source.
    if (archived && extname(link.path) === ".py") {
      check(link.symbol.split(".").every(part => /^[_\p{XID_Start}]\p{XID_Continue}*$/u.test(part)),
        "无效指纹符号");
    } else {
      check(isSource(link.path), "指纹关联需要 JavaScript、TypeScript 或 Vue 文件");
      validateSymbol(link.symbol);
    }
    check(["implementation", "parameter", "test"].includes(link.role), "无效指纹角色");
    check(["marker", "external"].includes(link.origin), "无效指纹来源");
    const identity = JSON.stringify([link.path, link.symbol, link.role]);
    check(!seen.has(identity), "重复指纹关联");
    seen.add(identity);
  }
}

function binding(rule, previous, path, snapshot) {
  const data = {schema: 1, previous, path, snapshot};
  return {...data, key: digest(canonical([rule, data]))};
}

function validateBinding({id, rule, kind, binding: proof}) {
  shape(proof, "binding", ["schema", "previous", "path", "snapshot", "key"]);
  check(proof.schema === 1, "核对记录版本无效");
  if (proof.previous !== null) text(proof.previous, "binding.previous");
  if (kind === "delete") {
    check(proof.snapshot === null && proof.path === null, "删除记录应标记规则移除");
  } else {
    relativePath(proof.path);
    validateFingerprint(proof.snapshot, true);
  }
  check(binding(rule, proof.previous, proof.path, proof.snapshot).key === proof.key,
    `记录 ${id} 与核对码不一致`);
}

function validateRecord(entry, archived) {
  shape(entry, "change", FIELDS, archived ? ["binding"] : []);
  text(entry.id, "change.id");
  check(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(entry.id), "change.id 必须是安全的单个文件名");
  id(entry.rule, "change.rule");
  check(KINDS.includes(entry.kind), "change.kind 无效");
  for (const key of ["reason", "revision"]) text(entry[key], `change.${key}`);
  for (const key of ["files", "checks"]) {
    check(Array.isArray(entry[key]) && entry[key].length, `change.${key} 需要非空数组`);
    for (const item of entry[key]) {
      text(item, `change.${key}`);
      if (key === "files") relativePath(item);
    }
  }
  if (Object.hasOwn(entry, "binding")) validateBinding(entry);
}

function loadRecords(root) {
  const records = [];
  for (const filename of listDir(root, DIRECTORY)) {
    if (!filename.endsWith(".json")) continue;
    const entry = readJson(root, `${DIRECTORY}/${filename}`);
    validateRecord(entry, true);
    check(filename === entry.id + ".json", `变更记录 ${filename} ID 与文件名不一致`);
    records.push(entry);
  }
  return records;
}

function compareLinks(a, b) {
  for (const key of LINK_FIELDS) {
    if (a[key] !== b[key]) return compareText(a[key], b[key]);
  }
  return 0;
}

function capture({catalog, report, links}, rule, previous) {
  const parent = previous?.id ?? null;
  if (!Object.hasOwn(catalog, rule)) return binding(rule, parent, null, null);
  const path = relativePath(report.rules[rule].path);
  const snapshot = {
    definition: digest(canonical(catalog[rule])),
    links: links.filter(link => link.rule === rule)
      .map(({path, symbol, role, origin, digest}) => ({path, symbol, role, origin, digest}))
      .sort(compareLinks)
  };
  validateFingerprint(snapshot, false);
  return binding(rule, parent, path, snapshot);
}

function linkKey(link) {
  return JSON.stringify(LINK_FIELDS.map(key => link[key]));
}

function linkIndex(snapshot) {
  return new Map((snapshot?.links ?? []).map(link => [linkKey(link), link]));
}

function delta(previous, current) {
  const old = previous?.binding;
  const before = old?.snapshot, after = current.snapshot;
  const path = current.path ?? old?.path;
  const changes = [];
  if (!before && after) changes.push({kind: "rule_added", path});
  if (before && !after) changes.push({kind: "rule_removed", path});
  if (before && after && before.definition !== after.definition) {
    changes.push({kind: "definition_changed", path});
  }
  const left = linkIndex(before), right = linkIndex(after);
  const links = new Map([...left, ...right]);
  for (const [key, link] of [...links].sort((a, b) => compareLinks(a[1], b[1]))) {
    if (left.get(key)?.digest === right.get(key)?.digest) continue;
    const kind = !left.has(key) ? "link_added" : !right.has(key) ? "link_removed" : "link_changed";
    const {path, symbol, role, origin} = link;
    changes.push({kind, path, symbol, role, origin});
  }
  if (before && after && old.path !== path) changes.push({kind: "rule_moved", path, from: old.path});
  return changes;
}

// Derive navigation from the current map only. Source line numbers change on
// formatting edits and must never be part of a recorded fingerprint or key.
function reviewScope(previous, current, rule, links) {
  const changes = delta(previous, current);
  if (!changes.length) return {changes};
  const edited = new Map(changes
    .filter(change => change.kind === "link_added" || change.kind === "link_changed")
    .map(change => [linkKey(change), change]));
  const related = [];
  for (const link of links) {
    if (link.rule !== rule) continue;
    const change = edited.get(linkKey(link));
    if (change) {
      change.line = link.line;
      if (link.template_conditions) change.template_conditions = link.template_conditions;
    } else related.push(link);
  }
  return related.length ? {changes, review_links: related} : {changes};
}

function checkScope(previous, entry) {
  const changes = delta(previous, entry.binding);
  check(changes.length, `${entry.rule} 没有待核对的内容变化`);
  const missing = new Set(changes.map(change => change.path));
  for (const path of entry.files) missing.delete(path);
  check(!missing.size, `核对范围缺少文件 ${JSON.stringify([...missing].sort(compareText))}`);
}

// Follow each rule's parent pointers regardless of filename order. Unbound
// registrations are visible in changes, but never establish a baseline.
function latestReviews(records) {
  const chains = new Map(), latest = new Map();
  for (const entry of records) {
    if (!entry.binding) continue;
    const {rule, binding: {previous}} = entry;
    if (!chains.has(rule)) chains.set(rule, new Map());
    const successors = chains.get(rule);
    check(!successors.has(previous), `${rule} 有冲突的核对记录，请检查合并结果`);
    successors.set(previous, entry);
  }
  for (const [rule, successors] of chains) {
    let parent = null;
    while (successors.has(parent)) {
      const entry = successors.get(parent);
      successors.delete(parent);
      checkScope(latest.get(rule), entry);
      latest.set(rule, entry);
      parent = entry.id;
    }
    check(!successors.size, `${rule} 核对记录断链或存在循环`);
  }
  return latest;
}

// Caller holds the project write lock and has just loaded the project.
function record(project, entry, expectedKey) {
  validateRecord(entry, false);
  const {root, catalog} = project;
  const exists = Object.hasOwn(catalog, entry.rule);
  if (entry.kind === "delete") check(!exists, "删除登记要求规则已移除");
  else check(exists, "变更登记引用了不存在的规则");
  const history = loadRecords(root);
  const latest = latestReviews(history);
  check(!history.some(item => item.id === entry.id), `变更记录已存在 ${entry.id}`);
  if (expectedKey != null) {
    const previous = latest.get(entry.rule);
    check(exists || previous, `找不到待核对规则 ${entry.rule}`);
    const proof = capture(project, entry.rule, previous);
    check(proof.key === expectedKey, `${entry.rule} 核对码不匹配，请重新检查当前版本`);
    entry = {...entry, binding: proof};
    checkScope(previous, entry);
  }
  const record = `${DIRECTORY}/${entry.id}.json`;
  createJson(root, record, entry);
  return {record, entry};
}

module.exports = {capture, delta, reviewScope, latestReviews, loadRecords, record};
