"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {scanLinks} = require("@xiaomao361/chartmaker-cli/src/links.cjs");
const {verify} = require("@xiaomao361/chartmaker-cli/src/gate.cjs");
const {loadProject} = require("@xiaomao361/chartmaker-cli/src/project.cjs");
const {loadWorkspace} = require("@xiaomao361/chartmaker-cli/workspace.cjs");

const rule = "library.loan.duration";
const file = "Desk.vue";
const buttons = [
  '<button v-auth="Rights.LEND" @click.stop="lend(row)">Lend</button>',
  '<button v-auth="Rights.RETURN" @click="giveBack">Return</button>',
].join("\n");
function source(template) {
  return [
    '<script setup lang="ts">',
    'import { Rights } from "./not-loaded";',
    'function lend(row: unknown) {}',
    'const giveBack = () => false;',
    'const canEdit = true;',
    'throw Error("never execute the host");',
    '</script>',
    '<template>', template, '</template>',
  ].join("\n");
}

const external = ["lend", "giveBack", "canEdit"].map(symbol => ({
  path: file, rule, symbol, role: "implementation",
}));
function scan(template, directives) {
  const gaps = [];
  const links = scanLinks([], external, {[rule]: {}}, () => source(template), gaps, {directives});
  return {gaps, ...Object.fromEntries(links.map(link => [link.symbol, link]))};
}

test("permission constants affect only registered handlers on the same button", () => {
  const first = scan(buttons);
  assert.deepEqual(first.gaps, []);
  assert.deepEqual(first.lend.template_conditions, [{directive: "v-auth", line: 9}]);
  assert.deepEqual(first.giveBack.template_conditions, [{directive: "v-auth", line: 10}]);
  assert.ok(!first.canEdit.template_conditions);
  assert.deepEqual(scan(buttons.replace("Rights.LEND", " Rights.LEND ")), first);
  for (const edit of [
    buttons.replace("Rights.LEND", "Rights.RESERVE"),
    buttons.replace("Rights.LEND", "[Rights.LEND]"),
    buttons.replace("v-auth", "v-permission"),
    buttons.replace("v-auth", "v-auth:account.all"),
    buttons.replace('v-auth="Rights.LEND"', ""),
    buttons.replace('@click.stop="lend(row)"', '@click="lend(row)"'),
    buttons.replace("lend(row)", "lend(next)"),
  ]) {
    const next = scan(edit);
    assert.notEqual(next.lend.digest, first.lend.digest, edit);
    assert.equal(next.giveBack.digest, first.giveBack.digest);
    assert.equal(next.canEdit.digest, first.canEdit.digest);
  }
  const wrapped = scan('<template #toolbar>' + buttons + '</template>');
  assert.equal(wrapped.lend.template_conditions[0].directive, "v-auth");
  assert.ok(wrapped.gaps.some(gap => gap.includes("局部作用域")));
});

test("custom directives are additive, track condition values and flag unresolved ownership", () => {
  const panel = '<div v-access="canEdit"></div>';
  assert.ok(!scan(panel).canEdit.template_conditions);
  const configured = scan(panel, ["v-access"]);
  assert.deepEqual(configured.canEdit.template_conditions, [{directive: "v-access", line: 9}]);
  assert.notEqual(scan(panel.replace("canEdit", "!canEdit"), ["v-access"]).canEdit.digest, configured.canEdit.digest);
  assert.deepEqual(scan(buttons, ["v-access"]), scan(buttons));
  assert.deepEqual(scan(buttons, []), scan(buttons));
  for (const binding of [
    'v-auth="Rights.LEND"', 'v-auth="Rights.LEND" @click="unknown"',
    'v-auth="Rights.LEND" @click="session.lend()"', 'v-auth="Rights.LEND" @[event]="lend"',
    'v-permission', 'v-permission="Rights.canEdit"',
  ]) {
    const out = scan('<button ' + binding + '/>');
    assert.match(out.gaps[0], /未关联权限/);
    assert.ok(!out.lend.template_conditions && !out.canEdit.template_conditions);
  }
  for (const names of [null, {}, ["auth"], ["v-"], ["v-on"], ["v-if"], ["v-bad.name"], ["v-x", "v-x"]]) {
    assert.throws(() => scan(buttons, names), /vue_directives/);
  }
});

test("a manifest directive change triggers review without disclosing permissions to the reader", async t => {
  const root = fs.mkdtempSync(path.resolve("directive-host-"));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  fs.cpSync(path.join(process.env.CHARTMAKER_ROOT, "examples/vue_library"), root, {recursive: true});
  const manifest = path.join(root, ".chartmaker/project.json");
  const project = JSON.parse(fs.readFileSync(manifest, "utf8"));
  project.vue_directives = ["v-acl"];
  project.external.push(...external);
  fs.writeFileSync(manifest, JSON.stringify(project));
  const update = value => fs.writeFileSync(path.join(root, file),
    source(buttons.replace("v-auth", "v-acl").replace("Rights.LEND", value)));
  update("Rights.LEND");
  const initial = verify(root, "warn");
  assert.equal(initial.status, "needs_review", initial.error);
  const {record} = require("@xiaomao361/chartmaker-cli/src/records.cjs");
  const {report} = loadProject(root);
  const files = [...new Set(["A.json", ...report.links.map(l => l.path)])];
  const row = initial.rules[0];
  record(loadProject(root), {id: "first", rule, kind: "add", reason: "test", revision: "first", files,
    checks: ["synthetic review"]}, row.review_key);
  assert.equal(verify(root, "strict").status, "passed");
  update("Rights.PRIVATE");
  const changed = verify(root, "strict");
  assert.equal(changed.exit_code, 1);
  assert.deepEqual(changed.rules[0].changes.map(c => c.symbol), ["lend"]);
  assert.equal(changed.rules[0].changes[0].template_conditions[0].directive, "v-acl");
  assert.deepEqual(changed.rules[0].business, row.business);
  const preview = await loadWorkspace(root);
  assert.deepEqual(preview.review.pending, [{rule, changes: 1}]);
  assert.doesNotMatch(JSON.stringify(preview), /Rights|PRIVATE|Desk\.vue|v-acl|vue_directives|template_conditions/);
});
