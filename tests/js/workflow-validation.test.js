// Validate the portable workflow protocol independently of the DOM reader.
"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const E = require(path.join(process.env.CM_WEB || path.resolve(__dirname, "../../chartmaker/web"), "engine.js"));
const library = require("../../examples/streamlit_host/library.json");
const rule = "library.loan.duration";
const node = (id, kind, more = {}) => ({id, kind, label: id, ...more});
const edge = (from, to, more = {}) => ({from, to, ...more});

function fixture() {
  const bundle = structuredClone(library);
  const current = bundle.working = structuredClone(bundle.versions.at(-1));
  current.id = "working";
  current.project.workflows = [
    {
      id: "check", title: "核对资料", module: "catalog", start: "start",
      nodes: [node("start", "start"), node("inspect", "decision", {detail: "核对是否齐全", tone: "info"}),
        node("normal", "step", {rules: [rule], workflow: "record", tone: "success"}),
        node("manual", "step", {rules: [rule], tone: "warning"}), node("join", "step", {rules: []}),
        node("end", "end", {tone: "neutral"})],
      edges: [edge("start", "inspect"), edge("inspect", "normal", {label: "齐全"}),
        edge("inspect", "manual", {label: "缺失"}), edge("normal", "join"), edge("manual", "join"), edge("join", "end")]
    }, {
      id: "record", title: "登记资料", module: "desk", start: "open",
      nodes: [node("open", "start"), node("record", "step", {workflow: "check"}), node("end", "end", {tone: "danger"})],
      edges: [edge("open", "record"), edge("record", "end")]
    }
  ];
  return bundle;
}

function invalid(change, message) {
  const bundle = fixture();
  const workflows = bundle.working.project.workflows;
  change(workflows[0], workflows);
  assert.throws(() => E.validateBundle(bundle), message);
}

test("legacy snapshots, empty workflows, and a working-only map with cross-module and mutual workflow links", () => {
  assert.equal(E.validateBundle(library), library);
  const bundle = fixture(), before = structuredClone(bundle);
  assert.equal(E.validateBundle(bundle), bundle);
  assert.deepEqual(bundle, before);
  assert.equal(bundle.versions.at(-1).project.workflows, undefined);
  bundle.working.project.workflows = [];
  assert.equal(E.validateBundle(bundle), bundle);
});

test("workflows may branch and converge or end at multiple terminals", () => {
  const bundle = fixture(), flow = bundle.working.project.workflows[0];
  flow.nodes.push(node("other", "end"));
  flow.edges.find(e => e.from === "manual").to = "other";
  assert.equal(E.validateBundle(bundle), bundle);
  bundle.versions.at(-1).project.workflows = structuredClone(bundle.working.project.workflows);
  assert.equal(E.validateBundle(bundle), bundle);
});

test("explicit retry may be the only outgoing edge of a step or one branch of a decision", () => {
  const bundle = fixture(), flow = bundle.working.project.workflows[0];
  Object.assign(flow.edges.find(e => e.from === "manual"), {to: "inspect", label: "补充后复核", back: true});
  assert.equal(E.validateBundle(bundle), bundle);
  flow.nodes.find(n => n.id === "manual").kind = "decision";
  flow.edges.push(edge("manual", "join", {label: "已补齐"}));
  assert.equal(E.validateBundle(bundle), bundle);
});

test("strict fields, IDs, kinds, display text and references", () => {
  const cases = [
    [f => f.extra = true, /字段/],
    [(f, fs) => fs.push(structuredClone(f)), /重复 ID/],
    [f => f.id = "not valid", /ID/],
    [f => f.title = " ", /非空/],
    [f => f.module = "absent", /未定义模块/],
    [f => f.nodes[0].kind = "terminal", /节点类型/],
    [f => f.nodes[0].tone = "black", /节点样式/],
    [f => f.nodes[0].label = "", /非空/],
    [f => f.nodes[0].detail = "token: fake-secret", /路径或凭据/],
    [f => f.nodes[0].rules = null, /数组/],
    [f => f.nodes[0].rules = [rule, rule], /重复 ID/],
    [f => f.nodes[0].rules = ["unknown"], /未定义规则/],
    [f => f.nodes[0].rules = ["constructor"], /未定义规则/],
    [f => f.nodes[0].workflow = "unknown", /关联流程/],
    [f => f.nodes[0].workflow = f.id, /关联流程/],
    [f => f.nodes.push(structuredClone(f.nodes[0])), /重复节点/],
    [f => f.nodes[0].extra = true, /字段/],
    [f => f.edges[0].extra = true, /字段/],
    [f => f.edges[0].to = "missing", /未定义节点/],
    [f => f.edges[0].from = "missing", /未定义节点/],
    [f => f.edges.push(structuredClone(f.edges[0])), /重复流程连线/],
    [f => f.edges[0].label = " ", /非空/]
  ];
  for (const [change, message] of cases) invalid(change, message);
  for (const value of [null, false, {}, "workflow"]) {
    const bundle = fixture();
    bundle.working.project.workflows = value;
    assert.throws(() => E.validateBundle(bundle), /数组/);
  }
});

test("every graph has the declared unique start and the specified outdegrees", () => {
  for (const [change, message] of [
    [f => f.start = "missing", /起始节点/],
    [f => f.nodes[0].kind = "step", /起始节点/],
    [f => f.nodes[2].kind = "start", /起始节点/],
    [f => f.nodes = [], /数组/],
    [f => f.edges = [], /数组/],
    [f => f.edges.shift(), /一条出边/],
    [f => f.edges.push(edge("start", "end")), /一条出边/],
    [f => f.edges.push(edge("normal", "end")), /一条出边/],
    [f => f.edges.splice(2, 1), /至少两个分支/],
    [f => delete f.edges[2].label, /非空标签/],
    [f => f.edges[2].label = f.edges[1].label, /非空标签/],
    [f => f.edges.push(edge("end", "inspect")), /不能有出边/],
    [f => f.nodes.push(node("unused", "end")), /循环或不可达/],
    [f => f.edges.at(-1).to = "inspect", /循环或不可达/],
    [f => f.edges.at(-1).to = "start", /不能有入边/]
  ]) invalid(change, message);
});

test("explicit back edges require a labeled route from a step or decision to a true forward ancestor", () => {
  const retry = flow => flow.edges.find(e => e.from === "manual");
  for (const [change, message] of [
    [f => retry(f).back = false, /显式标记/],
    [f => retry(f).back = "true", /显式标记/],
    [f => Object.assign(retry(f), {to: "inspect", back: true}), /非空标签/],
    [f => Object.assign(retry(f), {to: "manual", label: "重试", back: true}), /不同/],
    [f => Object.assign(retry(f), {to: "start", label: "重试", back: true}), /判断或步骤/],
    [f => Object.assign(retry(f), {to: "end", label: "重试", back: true}), /判断或步骤/],
    [f => Object.assign(retry(f), {to: "normal", label: "重试", back: true}), /严格上游/],
    [f => Object.assign(retry(f), {label: "重试", back: true}), /严格上游/],
    [f => Object.assign(retry(f), {to: "inspect"}), /循环或不可达/],
    [f => { // The retry loop cannot use the return edge as a forward route.
      Object.assign(retry(f), {to: "normal", label: "重试", back: true});
      f.edges.splice(1, 1);
      f.edges.splice(1, 0, edge("inspect", "end", {label: "齐全"}));
    }, /循环或不可达/],
    [f => { // All nodes are forward reachable, while the retry loop has no exit.
      Object.assign(f.edges.find(e => e.from === "manual"), {to: "retry"});
      f.nodes.push(node("retry", "step"));
      f.edges.push(edge("retry", "manual", {label: "再检查", back: true}));
    }, /通向结束节点/]
  ]) invalid(change, message);
});

test("long forward graphs with a valid retry remain iterative", () => {
  const bundle = fixture(), flow = bundle.working.project.workflows[0];
  flow.nodes = [node("start", "start"), node("review", "decision"), node("end", "end")];
  flow.edges = [edge("start", "review"), edge("review", "end", {label: "接受"}), edge("review", "n0", {label: "复核"})];
  for (let i = 0; i < 3000; i++) {
    const last = i === 2999;
    flow.nodes.push(node("n" + i, "step"));
    flow.edges.push(edge("n" + i, last ? "review" : "n" + (i + 1), last ? {back: true, label: "再审"} : {}));
  }
  assert.equal(E.validateBundle(bundle), bundle);
});
