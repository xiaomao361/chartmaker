"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const sample = path.join(process.env.CHARTMAKER_ROOT, "examples", "vue_library");
const loan = "library.loan.duration";

function run(code, ...args) {
  const result = spawnSync(path.resolve("node_modules/.bin/cm"), args, {encoding: "utf8", timeout: 15000});
  assert.equal(result.status, code, [args, result.error, result.stdout, result.stderr].join("\n"));
  return JSON.parse(result.stdout);
}

function fixture(t) {
  const root = fs.mkdtempSync(path.resolve("vue-host-"));
  t.after(() => fs.rmSync(root, {force: true, recursive: true}));
  fs.cpSync(sample, root, {recursive: true});
  return {
    root,
    read: name => fs.readFileSync(path.join(root, name), "utf8"),
    write: (name, source) => fs.writeFileSync(path.join(root, name), source),
    map: () => run(0, "map", root, "--json"),
    strict: code => run(code, "verify", root, "--mode", "strict", "--json"),
  };
}

test("installed CLI locates Vue JS/TS setup and Options API declarations on SFC lines", t => {
  const {root, map, read, write} = fixture(t);
  const expected = [
    ["BorrowPanel.vue", "canBorrow", 11, "marker"],
    ["LoanDesk.vue", "computed.canBorrow", 10, "external"],
    ["LoanDesk.vue", "methods.validateLoan", 15, "external"],
    ["LoanValidation.vue", "validateLoan", 5, "marker"],
  ];
  const report = map();
  assert.deepEqual(report.links.map(link => [link.path, link.symbol, link.line, link.origin]), expected);
  assert.ok(report.links.every(link => link.rule === loan && link.role === "implementation" && !Object.hasOwn(link, "digest")));
  assert.deepEqual(report.template_gaps || [], []);
  const review = run(0, "review", root, "BorrowPanel.vue", "--json");
  assert.deepEqual(review.files, {"BorrowPanel.vue": [loan]});
  assert.deepEqual(review.links, report.links);
  // Only parse the source; do not evaluate it or load the host's Vue runtime.
  const name = "BorrowPanel.vue";
  write(name, read(name).replace("</script>", 'throw new Error("do not run this source");\n</script>'));
  assert.deepEqual(map(), report);
});

test("installed CLI binds static review and detects edits of registered Vue button conditions", t => {
  const {root, strict, read, write} = fixture(t);
  const initial = strict(1);
  assert.equal(initial.status, "needs_review");
  assert.equal(initial.rules[0].rule, loan);
  const key = initial.rules[0].review_key;
  const files = ["A.json", "BorrowPanel.vue", "LoanDesk.vue", "LoanValidation.vue"];
  const baseline = run(0, "record", root, "baseline", loan, "add", "--revision", "fixture-vue",
    "--reason", "Synthetic Vue association review", "--check", "Static declaration and template association checks",
    "--bind", key, ...files.flatMap(name => ["--file", name]));
  assert.equal(baseline.entry.binding.key, key);
  const passed = strict(0);
  assert.equal(passed.status, "passed");
  assert.equal(passed.rules[0].baseline, "baseline");
  assert.equal(passed.rules[0].business.status, "pending");

  const name = "BorrowPanel.vue";
  const original = read(name);
  write(name, original.replace('v-if="canBorrow"', "v-if=' canBorrow '").replace(':disabled="!canBorrow"', ":disabled=' ! canBorrow '"));
  assert.deepEqual(strict(0), passed);
  write(name, original);

  for (const [file, from, to, symbol] of [
    [name, ':disabled="!canBorrow"', ':disabled="canBorrow"', "canBorrow"],
    [name, ' v-if="canBorrow"', "", "canBorrow"],
    ["LoanValidation.vue", '!== "reference"', '=== "reference"', "validateLoan"],
    ["LoanDesk.vue", ':disabled="!validateLoan()"', ':disabled="validateLoan()"', "methods.validateLoan"],
  ]) {
    const source = read(file);
    assert.ok(source.includes(from));
    write(file, source.replace(from, to));
    const changed = strict(1);
    assert.equal(changed.status, "needs_review");
    assert.equal(changed.rules[0].technical, "needs_review");
    assert.notEqual(changed.rules[0].review_key, key);
    assert.deepEqual(changed.rules[0].changes.map(item => [item.path, item.symbol, item.kind]),
      [[file, symbol, "link_changed"]]);
    assert.deepEqual(changed.rules[0].business, passed.rules[0].business);
    write(file, source);
    assert.deepEqual(strict(0), passed);
  }
});

test("complex or unregistered Vue template conditions are reported as coverage gaps", t => {
  const {root, map, strict, read, write} = fixture(t);
  const name = "BorrowPanel.vue";
  const original = read(name);
  write(name, original.replace('v-if="canBorrow"', 'v-if="canBorrow && showNotice"')
    .replace(':disabled="!canBorrow"', ':disabled="unregistered"'));
  const report = map();
  assert.equal(report.links.length, 4);
  assert.equal(report.template_gaps.length, 2);
  assert.ok(report.template_gaps.some(gap => /BorrowPanel\.vue:2\b.*Vue 模板.*v-if.*复杂/.test(gap)));
  assert.ok(report.template_gaps.some(gap => /BorrowPanel\.vue:3\b.*Vue 模板.*:disabled.*未关联/.test(gap)));
  const verified = strict(1);
  assert.ok(report.template_gaps.every(gap => verified.gaps.includes(gap)));
  const warn = run(0, "verify", root, "--mode", "warn", "--json");
  assert.deepEqual(warn.gaps, verified.gaps);
});

test("dual script blocks and defineComponent retain positions; local template scope is flagged", t => {
  const {map, strict, read, write} = fixture(t);
  const name = "DualLoan.vue";
  const manifestName = ".chartmaker/project.json";
  const manifest = JSON.parse(read(manifestName));
  manifest.sources.push(name);
  write(manifestName, JSON.stringify(manifest));
  const source = [
    '<script lang="ts">',
    'import { defineComponent } from "vue";',
    'export default defineComponent({',
    '  props: { collection: String },',
    '  computed: {',
    `    // @chartmaker: ${loan}`,
    '    canBorrow() { return this.collection !== "reference"; },',
    '  },',
    '});',
    '</script>',
    '<script setup lang="ts">',
    `// @chartmaker: ${loan}`,
    'const validateLoan = () => true;',
    '</script>',
    '<template>',
    '  <p v-show="canBorrow">Available</p>',
    '  <button :disabled="!validateLoan()">Borrow</button>',
    '  <span v-for="canBorrow in [true, false]">',
    '    <p v-if="canBorrow">Local iteration value</p>',
    '  </span>',
    '</template>',
  ].join("\n");
  write(name, source);
  const report = map();
  assert.deepEqual(report.links.filter(link => link.path === name).map(link => [link.symbol, link.line, link.origin]), [
    ["computed.canBorrow", 7, "marker"], ["validateLoan", 13, "marker"],
  ]);
  assert.equal(report.template_gaps.length, 1);
  assert.match(report.template_gaps[0], /DualLoan\.vue:19\b.*Vue 模板.*v-if.*复杂/);

  // A setup name that collides with an exposed Options member is ambiguous.
  write(name, source.replaceAll("validateLoan", "canBorrow"));
  const invalid = strict(2);
  assert.match(invalid.error, /DualLoan\.vue.*歧义/);
});

test("Vue parse diagnostics and ambiguous declarations fail strict verification", t => {
  const {strict, read, write} = fixture(t);
  for (const [file, from, to, error] of [
    ["LoanValidation.vue", '!== "reference";', '!== ;', /LoanValidation\.vue:6\b.*无法解析/],
    ["BorrowPanel.vue", "const canBorrow =", "const canBorrow: boolean =", /BorrowPanel\.vue:11\b.*无法解析/],
    ["BorrowPanel.vue", "</script>", "const canBorrow = false;\n</script>", /BorrowPanel\.vue:10\b.*歧义/],
    ["LoanDesk.vue", "  methods: {", "  methods: {\n    validateLoan() { return false; },", /歧义/],
  ]) {
    const before = read(file);
    assert.ok(before.includes(from));
    write(file, before.replace(from, to));
    const invalid = strict(2);
    assert.equal(invalid.status, "invalid");
    assert.match(invalid.error, error);
    write(file, before);
  }
  const before = read("BorrowPanel.vue");
  write("BorrowPanel.vue", before.replace("</p>", "</span>"));
  assert.equal(strict(2).status, "invalid");
});

test("Vue preview worker exposes review counts without private SFC paths and template evidence", async t => {
  const {loadWorkspace} = require("@xiaomao361/chartmaker-cli/workspace.cjs");
  const {root, strict, read, write} = fixture(t);
  write("BorrowPanel.vue", read("BorrowPanel.vue").replace('v-if="canBorrow"', 'v-if="canBorrow && showNotice"'));
  const verified = strict(1);
  const preview = await loadWorkspace(root);
  assert.equal(preview.snapshot.id, "working");
  assert.deepEqual(preview.review, {
    status: "needs_review", gaps: verified.gaps.length,
    pending: [{rule: loan, changes: verified.rules[0].changes.length}],
  });
  assert.doesNotMatch(JSON.stringify(preview), /\.vue|template_gaps|showNotice|review_key|methods\.validateLoan/);
});
