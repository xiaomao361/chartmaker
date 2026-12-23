import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {createRequire} from "node:module";
import * as cm from "@xiaomao361/chartmaker-core";

const require = createRequire(import.meta.url);
const read = name => readFileSync(join(process.env.CHARTMAKER_ROOT, "examples", name), "utf8");
const source = read("library/A.json");
const sample = read("streamlit_host/library.json");
const loan = "library.loan.duration";

test("ESM and CommonJS offer the same API without writing browser globals", () => {
  assert.equal("ChartmakerEngine" in globalThis, false);
  const cjs = require("@xiaomao361/chartmaker-core");
  assert.deepEqual(Object.keys(cjs).sort(), Object.keys(cm).sort());
  for (const [key, fn] of Object.entries(cm)) {
    assert.equal(typeof fn, "function");
    assert.equal(fn, cjs[key]);
  }
});

test("A/B/C golden outputs include skipped decisions, not just final values", () => {
  const expected = JSON.parse(read("library/expected.json"));
  const bundle = cm.parseBundle(sample);
  for (const snapshot of bundle.versions) {
    const rule = cm.parseRule(read("library/" + snapshot.id + ".json"));
    assert.deepEqual(rule, snapshot.rules[expected.rule_id]);
    for (const row of expected.cases) {
      assert.deepEqual(cm.evaluate(rule, row.inputs), row.versions[snapshot.id]);
    }
  }
  const [a, b, c] = bundle.versions;
  assert.equal(cm.compareVersions(a, c).rules[0].report.counts.changed, 1);
  assert.equal(cm.compare(a.rules[loan], b.rules[loan]).coverage, "complete");
  assert.equal(cm.compare(a.rules[loan], b.rules[loan], 1).coverage, "partial");
  assert.equal(cm.compare(a.rules[loan], {...b.rules[loan], id: "other"}).coverage, "display_only");
});

test("unknown inputs and simulation never overwrite the source", () => {
  const a = cm.parseRule(source);
  assert.deepEqual(cm.evaluate(a, {member: "guest"}), {status: "unknown", branch: null,
    issues: ["missing:collection", "invalid:member"], path: [], result: null});
  const changed = cm.simulate(a, "premium", "days", 45);
  assert.equal(cm.sameBehavior(changed, cm.parseRule(read("library/B.json"))), true);
  assert.equal(cm.compare(a, changed).counts.changed, 1);
  assert.deepEqual(a, JSON.parse(source));
  assert.throws(() => cm.simulate(a, "premium", "days", -1));
});

test("warehouse catalog resolves explicit references and duration boundaries", () => {
  const catalog = {};
  for (const name of ["action", "links", "structure"]) {
    const rule = JSON.parse(read("warehouse/rules/" + name + ".json"));
    catalog[rule.id] = rule;
  }
  for (const rule of Object.values(catalog)) assert.equal(cm.validateRule(rule, catalog), rule);
  const action = read("warehouse/rules/action.json");
  assert.throws(() => cm.parseRule(action), /无效规则引用/);
  const rule = cm.parseRule(action, catalog);
  for (const token of ["1.0", "1e0", "9007199254740992", "1.000000000000000001"]) {
    const trial = cm.evaluateJson(rule, '{"state":"partial","elapsed":' + token + '}');
    assert.equal(trial.status, "unknown");
    assert.deepEqual(trial.issues, ["invalid:elapsed"]);
  }
  assert.throws(() => cm.evaluateJson(rule, '{"state":"empty","state":"partial","elapsed":1.0}'));
  const limit = rule.parameters.window.value;
  for (const elapsed of [limit - 1, limit, limit + 1]) {
    const input = {state: "partial", elapsed};
    assert.equal(cm.evaluate(rule, input).result.action, elapsed < limit ? "wait" : "review");
    assert.equal(cm.traceCondition(rule, rule.branches[2].when, input).matched, elapsed < limit);
  }
  assert.equal(cm.intervals(rule, {state: "partial", elapsed: limit})[0].thresholds[0], limit);
  assert.equal(cm.parseNumber(rule.inputs.elapsed, "259200"), limit);
  assert.equal(cm.compare(rule, rule).coverage, "partial");
});

test("strict JSON rejects escaped duplicate names and lossy numbers before use", () => {
  for (const raw of [
    source.replace('"schema"', '"sch\\u0065ma":2,"schema"'),
    source.replace('"value": 14', '"value": 3, "value": 14'),
    ...["14.0", "1.4e1", "14.0000000000000001", "9007199254740992"].map(
      x => source.replace('"value": 14', '"value": ' + x)),
    source.slice(0, -4), null,
  ]) assert.throws(() => cm.parseRule(raw));
  assert.throws(() => cm.parseBundle(sample.replace('"schema"', '"schema":2,"schema"')));
  const rule = JSON.parse(source);
  rule.name = 'A\\"{}: 12.5 and 1.2e30';
  assert.deepEqual(cm.parseRule(JSON.stringify(rule)), rule);
  rule.default.id = "premium";
  assert.throws(() => cm.validateRule(rule));
});

test("snapshot states, working version, and delivery boundaries survive round trips", () => {
  const bundle = cm.parseBundle(sample);
  const working = bundle.working = structuredClone(bundle.versions[0]);
  working.id = "working";
  working.states[loan] = {technical: "needs_review", business: "reconfirmation_required", backfill: true};
  assert.throws(() => cm.validateSnapshot(working));
  assert.equal(cm.validateSnapshot(working, true), working);
  assert.deepEqual(cm.parseBundle(cm.stringifyBundle(bundle)), bundle);
  working.states[loan].business = "approved";
  assert.throws(() => cm.stringifyBundle(bundle));
  working.states[loan].business = "pending";
  const rule = working.rules[loan];
  for (const suffix of ["js", "cjs", "mjs", "ts", "cts", "mts", "vue", "py"]) {
    rule.notes.sources = ["src/internal." + suffix];
    assert.equal(cm.validateRule(rule), rule);
    assert.throws(() => cm.stringifyBundle(bundle), /内部路径/);
    assert.throws(() => cm.parseBundle(JSON.stringify(bundle)), /内部路径/);
  }
});
