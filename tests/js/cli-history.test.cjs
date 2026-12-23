"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("@xiaomao361/chartmaker-core");
const {behaviorDigest, business, confirm} = require("./node_modules/@xiaomao361/chartmaker-cli/src/consent.cjs");
const {readHistory, snapshot, selectPair} = require("./node_modules/@xiaomao361/chartmaker-cli/src/history.cjs");
const {loadProject} = require("./node_modules/@xiaomao361/chartmaker-cli/src/project.cjs");
const {inspect} = require("./node_modules/@xiaomao361/chartmaker-cli/src/gate.cjs");
const {record} = require("./node_modules/@xiaomao361/chartmaker-cli/src/records.cjs");

const repo = process.env.CHARTMAKER_ROOT;
const sample = file => path.join(repo, "examples/library", file);
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const rule = version => core.parseRule(fs.readFileSync(sample(version + ".json"), "utf8"));
const loan = "library.loan.duration";
const legacy = "desk.legacy";
const HISTORY = ".chartmaker/history.json";
const MANIFEST = ".chartmaker/project.json";

function temp(t) {
  const root = fs.mkdtempSync(path.join(process.cwd(), "cli-history-"));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return root;
}

function project(t) {
  const root = temp(t);
  fs.mkdirSync(path.join(root, ".chartmaker"));
  const manifest = read(sample(MANIFEST));
  manifest.sources = [];
  manifest.external = [];
  write(path.join(root, MANIFEST), manifest);
  fs.copyFileSync(sample("A.json"), path.join(root, "A.json"));
  return root;
}

function supplement(root) {
  const manifestPath = path.join(root, MANIFEST);
  const manifest = read(manifestPath);
  const other = read(path.join(repo, "skills/chartmaker-maintain/assets/rule.json"));
  other.id = legacy;
  other.notes.references = [loan];
  write(path.join(root, "legacy.json"), other);
  manifest.rules.push("legacy.json");
  manifest.modules[2].questions.push({id: legacy, question: other.name, rule: legacy});
  write(manifestPath, manifest);
}

function bindBackfill(root) {
  const loaded = loadProject(root);
  const row = inspect(loaded).rows.find(item => item.rule === legacy);
  record(loaded, {id: "desk-1", rule: legacy, kind: "backfill", revision: "private-revision",
    reason: "private-reason", files: ["legacy.json"], checks: ["private-check"]}, row.review_key);
}

test("behavior digest is Python-compatible, including Unicode and numeric enum keys", () => {
  const expected = {
    A: "d249aa259372cc2da763caa91f35e598b73ec52430467194b0ed57417a252074",
    B: "57d51cc68ad9ac79431a13e84f9d2567a90576f0e8229d43ff1c7665122a6217",
    C: "34805151c4499859ed887386dbcadaf85275b6bf6c5d977060a5705765e1ec1d",
  };
  for (const [version, hash] of Object.entries(expected)) assert.equal(behaviorDigest(rule(version)), hash);

  const edited = rule("A");
  edited.name = "新标题";
  edited.notes.description = "新说明";
  edited.inputs.member.values.premium = "高级会员（新名称）";
  edited.outputs.days.min = 0;
  edited.outputs.days.max = Number.MAX_SAFE_INTEGER;
  edited.default.result.days = 14;
  delete edited.parameters.standard_days;
  assert.equal(behaviorDigest(core.validateRule(edited)), expected.A);

  const unicode = rule("A");
  Object.assign(unicode.inputs.collection.values, {"10": "十", "2": "二", "\ue000": "私有区", "\u{10000}": "补充平面"});
  unicode.branches[0].when = {not: {any: ["\ue000", "\u{10000}", "10", "2"]
    .map(value => ({input: "collection", op: "eq", value}))}};
  const digest = "9174a416b083f3bd05d099401cd6b1770343d3306a0535d8d9b12ff5a792a2f7";
  assert.equal(behaviorDigest(core.validateRule(unicode)), digest);
  unicode.branches[0].when.not.any.reverse();
  assert.equal(behaviorDigest(core.validateRule(unicode)), digest);
});

test("explicit confirmations are read-only on inspection, bind to behavior and reject malformed writes", t => {
  const root = temp(t);
  const a = rule("A"), b = rule("B");
  const accept = behaviorDigest(a);
  const args = {owner: "虚构负责人", evidence: "虚构审查说明", accept};
  const confirmation = path.join(root, ".chartmaker/confirmations", loan + ".json");
  assert.deepEqual(business(root, a), {status: "pending", behavior: accept});
  for (const invalid of [{owner: " "}, {evidence: ""}, {owner: null}, {evidence: ["说明"]}, {accept: "0".repeat(64)}]) {
    assert.throws(() => confirm(root, a, {...args, ...invalid}));
  }
  assert.deepEqual(fs.readdirSync(root), []);
  const approved = confirm(root, a, args);
  assert.deepEqual(approved, {status: "confirmed", behavior: accept, confirmed_behavior: accept,
    owner: args.owner, evidence: args.evidence});
  assert.deepEqual(business(root, a), {status: "confirmed", behavior: accept});
  const initial = fs.readFileSync(confirmation);
  assert.equal(business(root, b).status, "reconfirmation_required");
  assert.throws(() => confirm(root, b, args), /摘要已变化/);
  assert.deepEqual(fs.readFileSync(confirmation), initial);
  const changed = confirm(root, b, {...args, accept: behaviorDigest(b)});
  assert.equal(changed.status, "confirmed");
  assert.equal(business(root, a).status, "reconfirmation_required");

  for (const invalid of [Buffer.from([0xff]), Buffer.from('{"rule":1,"rule":2}'), Buffer.from("{")]) {
    fs.writeFileSync(confirmation, invalid);
    assert.equal(business(root, a).status, "unknown");
    assert.throws(() => confirm(root, a, args));
    assert.deepEqual(fs.readFileSync(confirmation), invalid);
  }
  fs.unlinkSync(confirmation);
  const outside = path.join(root, "outside.json");
  fs.writeFileSync(outside, "private");
  fs.symlinkSync(outside, confirmation);
  assert.equal(business(root, a).status, "unknown");
  assert.throws(() => confirm(root, a, args));
  assert.equal(fs.readFileSync(outside, "utf8"), "private");
  assert.throws(() => confirm(root, {...a, id: "../escape"}, args));
});

test("history previews are read-only; metadata updates overlays; releases preserve recorded order offline", t => {
  const root = project(t);
  const history = path.join(root, HISTORY);
  const source = path.join(root, "A.json");
  assert.throws(() => readHistory(root), /暂无正式记录/);
  const preview = readHistory(root, {preview: true});
  assert.equal(preview.working.id, "working");
  assert.equal(fs.existsSync(history), false);
  assert.deepEqual(snapshot(root, "r10"), {action: "created", version: "r10", count: 1});
  const initial = fs.readFileSync(history);
  const mtime = fs.statSync(history, {bigint: true}).mtimeNs;
  assert.equal(snapshot(root, "r10").action, "unchanged");
  assert.equal(fs.statSync(history, {bigint: true}).mtimeNs, mtime);
  assert.deepEqual(fs.readFileSync(history), initial);
  assert.throws(() => selectPair(readHistory(root)), /两份正式版本/);
  assert.throws(() => selectPair(readHistory(root), "r10"), /同时指定/);

  const renamed = rule("A");
  renamed.name = "改标题";
  write(source, renamed);
  assert.equal(snapshot(root, "draft").action, "coverage_updated");
  const overlay = readHistory(root);
  assert.notEqual(overlay.versions[0].rules[loan].name, renamed.name);
  assert.equal(overlay.working.rules[loan].name, renamed.name);
  assert.equal(selectPair(overlay, "r10", "working")[1], overlay.working);
  assert.equal(snapshot(root, "again").action, "unchanged");
  write(source, rule("A"));
  assert.equal(snapshot(root, "reset").action, "coverage_updated");
  assert.equal(readHistory(root).working, null);
  const before = fs.readFileSync(history);
  write(source, rule("B"));
  assert.throws(() => snapshot(root, "r10"), /已使用/);
  assert.throws(() => snapshot(root, "working"));
  assert.deepEqual(fs.readFileSync(history), before);
  for (const [label, version] of [["r2", "B"], ["r1", "C"], ["undo", "A"]]) {
    write(source, rule(version));
    assert.equal(snapshot(root, label).action, "created");
  }
  const data = readHistory(root);
  assert.deepEqual(data.versions.map(item => item.id), ["r10", "r2", "r1", "undo"]);
  assert.deepEqual(selectPair(data).map(item => item.id), ["r1", "undo"]);
  assert.throws(() => selectPair(data, "r2", "working"), /未找到/);
  fs.unlinkSync(source);
  fs.unlinkSync(path.join(root, MANIFEST));
  assert.deepEqual(readHistory(root), data);
  assert.throws(() => readHistory(root, {preview: true}));
});

test("bound backfill and business confirmation affect working state without rewriting the baseline", t => {
  const root = project(t);
  snapshot(root, "first");
  const initial = readHistory(root).versions[0];
  assert.throws(() => snapshot(root, "bad", [loan]), /不能改为补录/);
  assert.throws(() => readHistory(root, {preview: true, backfill: [legacy]}), /补录规则不在/);
  supplement(root);
  const explicit = readHistory(root, {preview: true, backfill: [legacy]});
  assert.equal(explicit.working.states[legacy].backfill, true);
  assert.equal(readHistory(root).working, null);
  bindBackfill(root);

  const other = loadProject(root).catalog[legacy];
  confirm(root, other, {owner: "private-owner", evidence: "private-evidence", accept: behaviorDigest(other)});
  assert.equal(snapshot(root, "supplement").action, "coverage_updated");
  const data = readHistory(root);
  assert.deepEqual(data.versions, [initial]);
  assert.deepEqual(data.working.states[legacy], {technical: "reviewed", business: "confirmed", backfill: true});
  assert.equal(data.working.project.modules[2].questions.length, 2);
  const plain = JSON.stringify(data);
  for (const forbidden of ["private-", "entrypoints", "review_key", "lending.py", "legacy.json"]) {
    assert.equal(plain.includes(forbidden), false);
  }
  assert.equal(snapshot(root, "again").action, "unchanged");
  other.parameters.loan_days.value = 21;
  write(path.join(root, "legacy.json"), other);
  assert.deepEqual(snapshot(root, "later"), {action: "created", version: "later", count: 2});
  const updated = readHistory(root);
  assert.deepEqual(updated.versions[0], initial);
  assert.equal(updated.working, null);
  assert.equal(updated.versions[1].states[legacy].backfill, true);
  assert.equal(updated.versions[1].states[legacy].business, "reconfirmation_required");
  assert.equal(core.compareVersions(...selectPair(updated)).rules.find(item => item.rule === legacy).kind, "backfill");
});

test("stale backfill binding cannot designate an unseen definition as a supplement", t => {
  const root = project(t);
  snapshot(root, "first");
  supplement(root);
  bindBackfill(root);
  const file = path.join(root, "legacy.json");
  const other = read(file);
  other.parameters.loan_days.value = 21;
  write(file, other);
  assert.equal(snapshot(root, "later").action, "created");
  assert.equal(readHistory(root).versions[1].states[legacy].backfill, false);
});

test("invalid or private history is rejected without replacing it", t => {
  const root = project(t);
  const history = path.join(root, HISTORY);
  snapshot(root, "first");
  const corrupt = '{"schema":1,"schema":1}';
  fs.writeFileSync(history, corrupt);
  assert.throws(() => snapshot(root, "later"));
  assert.equal(fs.readFileSync(history, "utf8"), corrupt);
  fs.unlinkSync(history);
  const source = path.join(root, "A.json");
  const edited = rule("A");
  edited.notes.sources = ["src/private.js"];
  write(source, edited);
  assert.throws(() => snapshot(root, "later"), /内部路径/);
  assert.equal(fs.existsSync(history), false);
});
