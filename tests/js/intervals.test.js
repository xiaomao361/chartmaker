// Pure engine regression tests. CM_WEB can point to an unpacked static archive.
"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const web = process.env.CM_WEB || path.resolve(__dirname, "../../chartmaker/web");
const E = require(path.join(web, "engine.js"));
const MAX = Number.MAX_SAFE_INTEGER;
const leaf = (input, op, value) => ({input, op, value});
const x = (op, value) => leaf("x", op, value);
const span = (lo, hi, branch = null) => ({lo, hi, branch});
const number = {type: "integer", label: "数值", min: -3, max: 3};
const flag = {type: "boolean", label: "启用"};

function rule(inputs, decisions, parameters = {}) {
  return {
    schema: 1, version: "1", name: "区间示例", id: "test",
    notes: {description: "合成规则", sources: ["测试"], exceptions: [], references: []},
    inputs, parameters, outputs: {ok: flag},
    branches: decisions.map(([id, when]) => ({id, label: id, when, result: {ok: true}})),
    default: {id: "fallback", label: "其余", result: {ok: false}}
  };
}

function verifyAll(def, fixed, axis) {
  const spec = def.inputs[axis.key];
  for (let value = spec.min; value <= spec.max; value++) {
    const hits = axis.segments.filter(s => s.lo <= value && value <= s.hi);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].branch, E.evaluate(def, {...fixed, [axis.key]: value}).branch);
  }
  if (spec.nullable) assert.equal(axis.nullBranch, E.evaluate(def, {...fixed, [axis.key]: null}).branch);
}

test("all six operators split at the correct integer, including outside the valid domain", () => {
  for (const op of ["lt", "lte", "gt", "gte", "eq", "ne"]) {
    for (let threshold = -5; threshold <= 5; threshold++) {
      const def = rule({x: {...number, nullable: true}}, [["test", x(op, threshold)]]);
      const [axis] = E.intervals(def);
      assert.equal(axis.contextual, false);
      assert.deepEqual(axis.thresholds, [threshold]);
      verifyAll(def, {}, axis);
      for (let i = 1; i < axis.segments.length; i++) {
        assert.notEqual(axis.segments[i - 1].branch, axis.segments[i].branch);
      }
    }
  }
});

test("decimal parameter, nested predicates, earlier matches and separate null outcome", () => {
  const def = rule({x: {...number, nullable: true, decimal_places: 3}, unused: flag}, [
    ["empty", x("eq", null)],
    ["first", {all: [{not: x("lt", 0)}, {any: [x("lte", {param: "cut"}), x("eq", 3)]}]}],
    ["shadowed", x("eq", 1)],
    ["second", x("gte", 0)]
  ], {cut: {type: "integer", value: 1, label: "分界", source: "合成"}});
  const [axis] = E.intervals(def);
  assert.deepEqual(axis, {
    key: "x", contextual: false, thresholds: [0, 1, 3], nullBranch: "empty",
    segments: [span(-3, -1, "fallback"), span(0, 1, "first"), span(2, 2, "second"), span(3, 3, "first")]
  });
  assert.equal(E.label(def.inputs.x, axis.segments[1].hi), "0.001");
  verifyAll(def, {unused: true}, axis);
});

test("context uses only other participating fields, retaining unresolved cuts without guessing", () => {
  const time = {type: "duration", unit: "day", min: 0, max: 4, label: "天数", nullable: true};
  const def = rule({x: number, time, flag: {...flag, nullable: true}, unused: flag}, [
    ["empty", leaf("time", "eq", null)],
    ["a", {any: [leaf("time", "gte", 4), x("lt", -1)]}],
    ["b", {all: [leaf("flag", "eq", null), x("ne", 0), leaf("time", "gt", 1)]}],
    ["c", {not: x("lte", 2)}]
  ]);
  const unknown = E.intervals(def);
  assert.deepEqual(unknown, [
    {key: "x", thresholds: [-1, 0, 2], contextual: true, nullBranch: null,
      segments: [span(-3, -2), span(-1, -1), span(0, 0), span(1, 2), span(3, 3)]},
    {key: "time", thresholds: [1, 4], contextual: true, nullBranch: null,
      segments: [span(0, 1), span(2, 3), span(4, 4)]}
  ]);
  for (const invalid of [{flag: true}, {time: 1}, {time: 5, flag: false}, {time: 0, flag: 1}]) {
    assert.deepEqual(E.intervals(def, invalid)[0], unknown[0]);
  }
  const fixed = Object.freeze({time: 2, flag: null});
  const [axis, unresolved] = E.intervals(def, fixed);
  assert.equal(axis.contextual, true);
  assert.deepEqual(unresolved, unknown[1]);
  verifyAll(def, {...fixed, unused: false}, axis);
  const [, days] = E.intervals(def, {x: 1, flag: null});
  assert.equal(days.nullBranch, "empty");
  verifyAll(def, {x: 1, flag: null, unused: true}, days);
  assert.deepEqual(E.intervals(def, {time: null, flag: false})[0].segments, [span(-3, 3, "empty")]);
});

test("enum, boolean and null-only checks do not invent numeric axes", () => {
  const def = rule({flag, x: {...number, nullable: true}}, [
    ["missing", x("ne", null)], ["ok", leaf("flag", "eq", false)]
  ]);
  assert.deepEqual(E.intervals(def), []);
});

test("safe integer endpoints, adjacent isolated points and a one-element domain", () => {
  const unbounded = {type: "integer", label: "偏移"};
  const def = rule({x: unbounded}, [
    ["first", x("eq", -MAX)], ["last", x("eq", MAX)],
    ["next", x("eq", -MAX + 1)], ["previous", x("eq", MAX - 1)]
  ]);
  assert.deepEqual(E.intervals(def)[0].segments, [
    span(-MAX, -MAX, "first"), span(-MAX + 1, -MAX + 1, "next"),
    span(-MAX + 2, MAX - 2, "fallback"),
    span(MAX - 1, MAX - 1, "previous"), span(MAX, MAX, "last")
  ]);
  def.inputs.x = {...unbounded, min: MAX, max: MAX};
  assert.deepEqual(E.intervals(def)[0].segments, [span(MAX, MAX, "last")]);
});

test("long ordered table varies only its axis with a fixed enum and boolean", () => {
  const modes = Object.fromEntries(Array.from({length: 36}, (_, i) => ["m" + i, "类型" + i]));
  const def = rule({mode: {type: "enum", label: "类型", values: modes}, flag,
    x: {...number, min: 0, max: 40, nullable: true}}, [
    ["empty", x("eq", null)],
    ...Object.keys(modes).map((mode, i) => ["b" + i, {all: [
      leaf("mode", "eq", mode), leaf("flag", "eq", true), x("gte", i)
    ]}])
  ]);
  const fixed = {mode: "m34", flag: true};
  const [axis] = E.intervals(def, fixed);
  assert.deepEqual(axis.segments, [span(0, 33, "fallback"), span(34, 40, "b34")]);
  assert.equal(axis.nullBranch, "empty");
  verifyAll(def, fixed, axis);
  assert.deepEqual(E.intervals(def, {...fixed, flag: false})[0].segments, [span(0, 40, "fallback")]);
  assert.equal(E.intervals(def, {...fixed, mode: "missing"})[0].segments.length, 36);
});

test("traces preserve every skipped descendant under all, any and not", () => {
  const expr = {all: [
    {any: [x("eq", 1), {not: x("eq", 2)}]},
    {not: x("gte", 0)},
    {all: [x("lt", 1), x("gt", -1)]}
  ]};
  const def = rule({x: {...number, nullable: true}}, [["yes", expr]]);
  const node = (matched, ...children) => ({matched, children});
  const skipped = node(null);
  assert.deepEqual(E.traceCondition(def, expr, {x: 1}), node(false,
    node(true, node(true), node(null, skipped)), node(false, node(true)), node(null, skipped, skipped)));
  assert.deepEqual(E.traceCondition(def, expr, {x: null}), node(false,
    node(true, node(false), node(true, node(false))), node(true, node(false)), node(false, node(false), skipped)));
  for (const invalid of [{}, {x: 4}, {x: 1, extra: 1}]) {
    assert.deepEqual(E.traceCondition(def, expr, invalid), node(null,
      node(null, skipped, node(null, skipped)), node(null, skipped), node(null, skipped, skipped)));
  }
  for (const value of [null, -3, -1, 0, 1, 2, 3]) {
    assert.equal(E.traceCondition(def, expr, {x: value}).matched, E.evaluate(def, {x: value}).path[0].matched);
  }
});
