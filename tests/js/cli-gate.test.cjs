"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {loadProject} = require("@xiaomao361/chartmaker-cli/src/project.cjs");
const {verify, record, loadRecords, formatVerification} = require("@xiaomao361/chartmaker-cli/src/gate.cjs");

const library = path.join(process.env.CHARTMAKER_ROOT, "examples/library");
const rule = "library.loan.duration";
const file = ".chartmaker/project.json";
const source = `// @chartmaker: ${rule} role=parameter
const PREMIUM_DAYS = 30;
// @chartmaker: ${rule}
function offer(premium) { return premium ? PREMIUM_DAYS : 14; }
`;
const spec = `// @chartmaker: ${rule} role=test
function testOffer() { assert.equal(offer(true), 30); }
`;
const files = ["A.json", "lending.js", "tests.ts"];

function host(t) {
  const root = fs.mkdtempSync(path.resolve("gate-"));
  t.after(() => fs.rmSync(root, {force: true, recursive: true}));
  const write = (name, data) => fs.writeFileSync(path.join(root, name),
    typeof data === "string" ? data : JSON.stringify(data));
  fs.mkdirSync(path.join(root, ".chartmaker"));
  const manifest = {
    schema: 1, name: "图书馆", overview: "合成样例", flow: ["借阅"],
    modules: [{id: "loan", name: "借阅", summary: "借阅期限", entrypoints: ["借书"]}],
    rules: ["A.json"], sources: ["tests.ts", "lending.js"], external: []
  };
  write(file, manifest);
  write("lending.js", source);
  write("tests.ts", spec);
  fs.copyFileSync(path.join(library, "A.json"), path.join(root, "A.json"));
  const current = (status = "needs_review") => {
    const report = verify(root, "strict");
    assert.equal(report.status, status, JSON.stringify(report));
    return report.rules[0];
  };
  const save = (id, key, changes = {}) => record(loadProject(root), {
    id, rule, kind: "backfill", files, checks: ["合成借阅样例"], reason: "核对借阅期限",
    revision: id, ...changes
  }, key);
  return {root, current, write, save, manifest};
}

test("verify is read-only and a registration without --bind never advances the baseline", t => {
  const {root, current, save} = host(t);
  const warning = verify(root);
  assert.equal(warning.exit_code, 0);
  assert.equal(verify(root, "strict").exit_code, 1);
  assert.deepEqual(warning.rules, [current()]);
  assert.match(formatVerification(warning), /核对码 [0-9a-f]{64}/);
  assert.deepEqual(fs.readdirSync(path.join(root, ".chartmaker")), ["project.json"]);
  const key = current().review_key;
  assert.ok(!Object.hasOwn(save("old").entry, "binding"));
  assert.throws(() => save("old", key), /已存在/);
  assert.equal(current().review_key, key);
  assert.throws(() => save("bad", key, {files: files.slice(0, 2)}), /tests.ts/);
  const saved = save("z", key);
  assert.equal(saved.record, ".chartmaker/changes/z.json");
  assert.equal(saved.entry.binding.key, key);
  assert.equal(current("passed").baseline, "z");
  assert.throws(() => save("replay", key), /核对码/);
  assert.throws(() => save("duplicate", current("passed").review_key), /没有待核对/);
  assert.deepEqual(loadRecords(root).map(item => item.id), ["old", "z"]);
});

test("formatting is stable, edits are scoped, and stale keys cannot be replayed after refactoring", t => {
  const {root, current, write, save} = host(t);
  const base = save("z", current().review_key);
  const reviewed = current("passed");
  write("lending.js", "\n// prose\n" + source.replace(" = 30;", "=30;"));
  assert.deepEqual(current("passed"), reviewed);
  for (const [name, original, before, after, symbol, kind] of [
    ["lending.js", source, "30", "45", "PREMIUM_DAYS", "link_changed"],
    ["lending.js", source, "14", "21", "offer", "link_changed"],
    ["tests.ts", spec, "30", "31", "testOffer", "link_changed"],
    ["tests.ts", spec, spec.split("\n")[0], "", "testOffer", "link_removed"]
  ]) {
    write(name, original.replace(before, after));
    const row = current();
    assert.deepEqual(row.changes.map(item => [item.path, item.symbol, item.kind]), [[name, symbol, kind]]);
    if (kind === "link_removed") assert.ok(verify(root).gaps.some(gap => gap.includes("原关联已移除")));
    assert.deepEqual(row.business, reviewed.business);
    write(name, original);
    assert.throws(() => save("stale", row.review_key), /核对码/);
  }
  write("lending.js", source.replaceAll("premium", "isPremium"));
  const refactor = current();
  assert.throws(() => save("bad", refactor.review_key, {files: ["A.json"]}), /lending.js/);
  save("a", refactor.review_key, {kind: "no_change", files: ["lending.js"]});
  assert.equal(current("passed").baseline, "a");
  fs.unlinkSync(path.join(root, base.record));
  assert.match(verify(root, "strict").error, /断链/);
});

test("a move, removal and reintroduction remain distinct even for a prototype property name", t => {
  const {root, current, write, save, manifest} = host(t);
  const rule = "constructor";
  const definition = JSON.parse(fs.readFileSync(path.join(library, "A.json"), "utf8"));
  definition.id = rule;
  manifest.sources = [];
  write("A.json", definition);
  write(file, manifest);
  save("z", current().review_key, {rule, files: ["A.json"]});
  write("B.json", {...definition, name: "新标题"});
  manifest.rules = ["B.json"];
  write(file, manifest);
  assert.deepEqual(current().changes, [
    {kind: "definition_changed", path: "B.json"}, {kind: "rule_moved", from: "A.json", path: "B.json"}
  ]);
  save("a", current().review_key, {rule, files: ["B.json"], kind: "modify"});
  write(file, {...manifest, rules: []});
  assert.equal(current().business, null);
  assert.deepEqual(current().changes, [{kind: "rule_removed", path: "B.json"}]);
  save("remove", current().review_key, {rule, kind: "delete", files: ["B.json"]});
  assert.equal(current("uncovered"), undefined);
  assert.equal(verify(root, "strict").exit_code, 0);
  write(file, manifest);
  assert.equal(current().baseline, "remove");
  assert.deepEqual(current().changes, [{kind: "rule_added", path: "B.json"}]);
});

test("a broken optional confirmation cannot grant approval or invalidate a technical review", t => {
  const {root, current, save, write} = host(t);
  save("base", current().review_key);
  assert.equal(current("passed").business.status, "pending");
  fs.mkdirSync(path.join(root, ".chartmaker/confirmations"));
  const name = `.chartmaker/confirmations/${rule}.json`;
  write(name, "{");
  const row = current("passed");
  assert.equal(row.business.status, "unknown");
  assert.ok(row.business.error.includes(name));
  assert.equal(fs.readFileSync(path.join(root, name), "utf8"), "{");
});

test("invalid inputs, forks, damaged evidence and incomplete records cannot pass", t => {
  const {root, current, write, save} = host(t);
  for (const change of [{id: "../escape"}, {checks: []}, {reason: " "}, {files: ["x//y"]},
    {rule: "missing"}, {kind: "delete"}, {binding: {}}]) {
    assert.throws(() => save("invalid", undefined, change));
  }
  const saved = save("base", current().review_key);
  const invalid = () => {
    const strict = verify(root, "strict");
    assert.equal(strict.exit_code, 2);
    assert.equal(strict.status, "invalid");
    assert.deepEqual(strict.rules, []);
    assert.equal(verify(root).exit_code, 0);
    assert.equal(verify(root).status, "invalid");
    return strict.error;
  };
  write("tests.ts", "function testOffer( {");
  invalid();
  write("tests.ts", spec);
  const sibling = ".chartmaker/changes/fork.json";
  write(sibling, {...saved.entry, id: "fork"});
  assert.match(invalid(), /冲突/);
  fs.unlinkSync(path.join(root, sibling));
  write(saved.record, {...saved.entry, files: ["A.json"]});
  assert.match(invalid(), /缺少文件/);
  saved.entry.binding.snapshot.links[0].digest = "a".repeat(64);
  write(saved.record, saved.entry);
  assert.match(invalid(), /核对码/);
  write(saved.record, '{"id":"base","id":"other"}');
  assert.match(invalid(), /重复键/);
  assert.throws(() => save("new"), /重复键/);
  assert.equal(verify(path.join(root, "absent"), "strict").exit_code, 2);
});

test("schema 1 Python proofs are readable and never count as JavaScript coverage", t => {
  const {root, current, write, save, manifest} = host(t);
  // Generated with chartmaker.bindings.binding for library A and the Python parameter.
  const proof = {
    schema: 1, previous: null, path: "A.json",
    snapshot: {
      definition: "a9356b0b6eb364140a446340864ae23ab825425be1657bac483d4d6bf9b4f715",
      links: [{path: "lending.py", symbol: "PREMIUM_DAYS", role: "parameter", origin: "marker",
        digest: "7aededc6e86f4bc412b58c31532bfc171b775676f4f49f5b199e0f76a6d441e5"}]
    },
    key: "5df5acabcfd7ee76088d369ad9bda348e3384d8cb2b6b98d7454c6569fdc3b77"
  };
  write(file, {...manifest, sources: []});
  assert.equal(current().review_key, "4fdc57bd719e17db621048736dd15259b0f0fe9a419c5d96d4a223411fe81363");
  const old = save("python", undefined, {files: ["A.json", "lending.py"]});
  const damaged = structuredClone(proof);
  damaged.snapshot.links[0].symbol = "$jsOnly";
  write(old.record, {...old.entry, binding: damaged});
  assert.throws(() => loadRecords(root), /指纹符号/);
  write(old.record, {...old.entry, binding: proof});
  write(file, manifest);
  assert.deepEqual(loadRecords(root)[0].binding, proof);
  const migration = current();
  assert.equal(migration.baseline, "python");
  assert.deepEqual(migration.changes.filter(item => item.role === "parameter").map(item =>
    [item.kind, item.path]), [["link_added", "lending.js"], ["link_removed", "lending.py"]]);
  assert.throws(() => save("js", migration.review_key), /lending.py/);
  save("js", migration.review_key, {files: [...files, "lending.py"]});
  assert.equal(current("passed").baseline, "js");
});
