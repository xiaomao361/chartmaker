"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {loadProject} = require("@xiaomao361/chartmaker-cli/src/project.cjs");
const {verify, record, formatVerification} = require("@xiaomao361/chartmaker-cli/src/gate.cjs");

const rule = "library.loan.duration";
const other = "library.loan.eligibility";
const manifestName = ".chartmaker/project.json";
const marker = (id, role = "implementation") => "// @chartmaker: " + id + " role=" + role;
const source = [
  marker(rule),
  "function zOffer() { return 14; }",
  marker(rule, "parameter"),
  "const A_DAYS = 30;",
  "function spare() { return 14; }",
  "function caller() { return zOffer(); }",
].join("\n") + "\n";
const second = marker(rule) + "\nfunction zOffer() { return 14; }\n";

function location(path, symbol, role, line, origin = "marker", id = rule) {
  return {rule: id, path, symbol, role, origin, line};
}

function change(kind, {rule, ...link}) {
  if (kind === "link_removed") delete link.line;
  return {kind, ...link};
}

function links(offset = 0) {
  return [
    location("main.js", "zOffer", "implementation", 2 + offset),
    location("main.js", "zOffer", "test", 2 + offset, "external"),
    location("main.js", "A_DAYS", "parameter", 4 + offset),
    location("same.js", "zOffer", "implementation", 2),
    location("tests.ts", "check", "test", 2),
  ];
}

const shared = location("main.js", "zOffer", "implementation", 2, "external", other);
const unrelated = location("other.js", "independent", "implementation", 2, "marker", other);

function fixture(t) {
  const root = fs.mkdtempSync(path.resolve("joint-"));
  t.after(() => fs.rmSync(root, {force: true, recursive: true}));
  const write = (name, data) => fs.writeFileSync(path.join(root, name),
    typeof data === "string" ? data : JSON.stringify(data));
  fs.mkdirSync(path.join(root, ".chartmaker"));
  const definition = JSON.parse(fs.readFileSync(path.join(process.env.CHARTMAKER_ROOT, "examples/library/A.json"), "utf8"));
  const manifest = {
    schema: 1, name: "图书馆", overview: "合成借阅样例", flow: ["借阅"],
    modules: [{id: "loan", name: "借阅", summary: "借阅办法", entrypoints: ["借书"]}],
    rules: ["A.json", "B.json"], sources: ["tests.ts", "same.js", "other.js", "main.js"],
    external: [shared, links()[1]].map(({line, origin, ...link}) => link),
  };
  write(manifestName, manifest);
  write("A.json", definition);
  write("B.json", {...definition, id: other});
  write("main.js", source);
  write("same.js", second);
  write("other.js", marker(other) + "\nfunction independent() { return 14; }\n");
  write("tests.ts", marker(rule, "test") + "\nfunction check() { return true; }\n");
  const report = () => {
    const result = verify(root, "strict");
    assert.notEqual(result.status, "invalid", JSON.stringify(result));
    return result;
  };
  const current = (id = rule) => {
    const row = report().rules.find(item => item.rule === id);
    assert.ok(row, id);
    return row;
  };
  const bind = (id, files, ruleId = rule) => record(loadProject(root), {
    id, rule: ruleId, kind: "backfill", files,
    checks: ["合成样例"], reason: "核对借阅办法", revision: id,
  }, current(ruleId).review_key);
  const baseline = () => {
    bind("base", ["A.json", "main.js", "same.js", "tests.ts"]);
    bind("base-other", ["B.json", "main.js", "other.js"], other);
    assert.equal(report().status, "passed");
  };
  return {root, write, definition, manifest, report, current, bind, baseline};
}

function noReviewLinks(row) {
  assert.deepEqual(row.review_links ?? [], []);
}

test("joint review separates changed definitions from current explicit siblings in map order", t => {
  const {root, write, report, current, bind, baseline} = fixture(t);
  const initial = current();
  assert.equal(initial.technical, "needs_review");
  assert.deepEqual(initial.changes.filter(item => item.kind === "link_added"),
    [links()[2], links()[0], links()[1], ...links().slice(3)].map(link => change("link_added", link)));
  noReviewLinks(initial);
  baseline();
  const reviewed = report();
  assert.ok(reviewed.rules.every(row => row.changes.length === 0));
  reviewed.rules.forEach(noReviewLinks);
  write("main.js", "\n" + source.replace(" = 30;", "=30;"));
  assert.deepEqual(report(), reviewed);

  write("main.js", "\n" + source.replace(" = 30;", "=45;"));
  const [implementation, roleTest, parameter, duplicate, check] = links(1);
  assert.deepEqual(current().changes, [change("link_changed", parameter)]);
  assert.deepEqual(current().review_links, [implementation, roleTest, duplicate, check]);
  const {links: map} = loadProject(root).report;
  assert.deepEqual(current().review_links, map.filter(link => link.rule === rule && link.symbol !== "A_DAYS"));
  assert.deepEqual(current(other), reviewed.rules.find(row => row.rule === other));
  const rendered = formatVerification(report());
  const actual = rendered.indexOf("实际变更");
  const review = rendered.indexOf("其他待复核位置");
  assert.ok(actual >= 0 && review > actual, rendered);
  assert.match(rendered.slice(actual, review), /A_DAYS/);
  assert.match(rendered.slice(review), /tests\.ts.*check/);
  bind("parameter-edit", ["main.js"]);
  assert.equal(report().status, "passed");
  report().rules.forEach(noReviewLinks);
});

test("a shared definition triggers each explicitly linked rule and never infers equal expressions or callers", t => {
  const {write, report, current, baseline} = fixture(t);
  baseline();
  const reviewed = report();
  write("main.js", source.replace("spare() { return 14;", "spare() { return 21;")
    .replace("caller() { return zOffer();", "caller() { return zOffer() + 1;"));
  assert.deepEqual(report(), reviewed);
  write("main.js", source);
  write("same.js", second.replace("return 14;", "return 21;"));
  assert.deepEqual(current().changes, [change("link_changed", links()[3])]);
  assert.deepEqual(current(other), reviewed.rules.find(row => row.rule === other));
  write("same.js", second);
  write("main.js", source.replace("return 14;", "return 21;"));
  assert.deepEqual(current().changes, links().slice(0, 2).map(link => change("link_changed", link)));
  assert.deepEqual(current().review_links, links().slice(2));
  assert.deepEqual(current(other).changes, [change("link_changed", shared)]);
  assert.deepEqual(current(other).review_links, [unrelated]);
});

test("added and removed links use current positions and identity includes the role", t => {
  const {write, manifest, current, baseline, bind, report} = fixture(t);
  baseline();
  const [implementation, roleTest, ...siblings] = links();
  manifest.external = manifest.external.filter(link => link.rule !== rule);
  write(manifestName, manifest);
  write("main.js", source.replace("function spare", marker(rule) + "\nfunction spare"));
  const added = location("main.js", "spare", "implementation", 6);
  const row = current();
  assert.deepEqual(row.changes, [change("link_added", added), change("link_removed", roleTest)]);
  assert.deepEqual(row.review_links, [implementation, ...siblings]);
  assert.ok(report().gaps.some(gap => gap.includes("原关联已移除") && gap.includes("zOffer")));
  bind("links-edit", ["main.js"]);
  assert.equal(report().status, "passed");
  noReviewLinks(current());
});

test("moved source and rule definitions keep unchanged links eligible without requiring their files in record", t => {
  const {root, write, definition, manifest, current, baseline, bind, report} = fixture(t);
  baseline();
  const [implementation, roleTest, parameter, previous, check] = links();
  fs.renameSync(path.join(root, "same.js"), path.join(root, "z-location.js"));
  manifest.sources = manifest.sources.map(name => name === "same.js" ? "z-location.js" : name);
  write(manifestName, manifest);
  const moved = {...previous, path: "z-location.js"};
  assert.deepEqual(current().changes, [change("link_removed", previous), change("link_added", moved)]);
  assert.deepEqual(current().review_links, [implementation, roleTest, parameter, check]);
  assert.throws(() => bind("incomplete-move", ["z-location.js"]), /same\.js/);
  bind("source-move", ["same.js", "z-location.js"]);
  assert.equal(report().status, "passed");

  write("A.json", {...definition, name: "借阅期限"});
  assert.deepEqual(current().changes, [{kind: "definition_changed", path: "A.json"}]);
  assert.deepEqual(current().review_links, [implementation, roleTest, parameter, check, moved]);
  bind("definition-edit", ["A.json"]);
  assert.equal(report().status, "passed");
  fs.renameSync(path.join(root, "A.json"), path.join(root, "C.json"));
  manifest.rules = ["C.json", "B.json"];
  write(manifestName, manifest);
  assert.deepEqual(current().changes, [{kind: "rule_moved", path: "C.json", from: "A.json"}]);
  assert.deepEqual(current().review_links, [implementation, roleTest, parameter, check, moved]);
  bind("definition-move", ["C.json"]);
  assert.equal(report().status, "passed");
  noReviewLinks(current());
});
