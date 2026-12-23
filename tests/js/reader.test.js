// Offline DOM integration: no browser, sockets, framework runtime or remote data.
"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {JSDOM, VirtualConsole} = require("jsdom");
const web = process.env.CM_WEB || path.resolve(__dirname, "../../chartmaker/web");
const asset = name => fs.readFileSync(path.join(web, name), "utf8");
const library = require("../../examples/streamlit_host/library.json");
const loan = "library.loan.duration";
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
  return {protocol: 1, developer: false, bundle: structuredClone(library)};
}

function withSupplement() {
  const data = fixture();
  const working = data.bundle.working = structuredClone(data.bundle.versions.at(-1));
  working.id = "working";
  working.rules.limit = {
    id: "limit", schema: 1, name: "包裹是否超重？", version: "a",
    notes: {description: "按重量判断。", exceptions: ["免称重须另行确认。"], sources: ["合成说明"], references: [loan]},
    inputs: {mass: {type: "integer", label: "重量", nullable: true, decimal_places: 3, min: 0, max: 2000}},
    parameters: {max: {type: "integer", label: "上限", value: 1250, source: "演示"}},
    outputs: {over: {type: "boolean", label: "超重"}},
    branches: [{id: "heavy", label: "超过上限", when: {input: "mass", op: "gt", value: {param: "max"}}, result: {over: true}}],
    default: {id: "normal", label: "未超限", result: {over: false}}
  };
  working.states.limit = {technical: "needs_review", business: "unknown", backfill: true};
  return data;
}

function host(data = fixture(), options = {}) {
  const errors = [];
  const console = new VirtualConsole();
  console.on("jsdomError", err => errors.push(err.message));
  const {window} = new JSDOM(asset("index.html"), {runScripts: "outside-only", virtualConsole: console});
  const root = window.document.getElementById("cm-reader");
  for (const name of ["engine.js", "reader.js"]) window.eval(asset(name));
  const query = s => root.querySelector(s);
  const text = () => query(".cm-main").textContent;
  const handle = data ? window.Chartmaker.mount(root, data, options) : null;
  const click = (selector, label) => {
    const node = [...root.querySelectorAll(selector)].find(n => n.textContent.startsWith(label));
    assert.ok(node, label);
    node.click();
    assert.deepEqual(errors, []);
  };
  const set = (name, value) => {
    const field = query('[aria-label="' + name + '"]');
    assert.ok(field, name);
    if (field.tagName === "SELECT") field.selectedIndex = value;
    else field.value = value;
    field.dispatchEvent(new window.Event(field.tagName === "SELECT" ? "change" : "input", {bubbles:true}));
    assert.deepEqual(errors, []);
  };
  return {window, root, handle, text, query, click, set, nav: name => click("nav button", name)};
}

test("overview, navigation, status, search, graph and literal untrusted text", () => {
  const data = fixture();
  const hostile = '</script><img src=x onerror="throw 1">';
  data.bundle.versions.at(-1).rules[loan].notes.description = hostile;
  const {text, query, click, nav, set} = host(data);
  assert.match(text(), /已关联问题2 \/ 4/);
  assert.match(text(), /范围未知/);
  assert.match(text(), /技术结构与数据关系/);
  assert.equal(query(".cm-nav").textContent.includes("开发预览"), false);
  click(".cm-module", "借阅");
  assert.match(text(), /未关联规则，判断结果未知/);
  set("搜索规则", "不存在");
  assert.match(text(), /没有匹配项/);
  set("搜索规则", loan);
  click("button.cm-row", "这本书");
  assert.ok(text().includes(hostile));
  assert.equal(query("img"), null);
  assert.match(text(), /技术待复核/);
  const table = query(".cm-reference details");
  assert.equal(table.open, false);
  table.open = true;
  table.dispatchEvent(new table.ownerDocument.defaultView.Event("toggle"));
  assert.match(text(), /前 2 项均未命中/);
  assert.equal(query(".cm-flow").children.length, 3);
  nav("选书");
  assert.match(text(), /尚无已识别问题/);
  set("阅读版本", 0);
  assert.equal(query("select").selectedIndex, 0);
});

test("historical pairs, filters, first affected path and one-version state", () => {
  const {nav, set, text, click} = host();
  nav("版本比较");
  assert.match(text(), /B → C/);
  assert.match(text(), /结果改变 2 组/);
  set("比较起点", 0);
  assert.match(text(), /A → C/);
  assert.match(text(), /结果改变 1 组/);
  assert.match(text(), /跳过：阅览限制/);
  click("button.cm-action", "显示全部输入");
  set("比较终点", 1);
  assert.match(text(), /借期增加 15 天/);
  set("比较终点", 0);
  assert.match(text(), /B → A/);
  const one = fixture();
  one.bundle.versions.length = 1;
  const v = host(one);
  v.nav("版本比较");
  assert.match(v.text(), /暂无可比较/);
});

test("related rules, exact trial, null, zero, invalid precision and backfill", () => {
  const {nav, click, set, text, query} = host(withSupplement());
  assert.match(query("select option:checked").textContent, /当前清单（含补录）/);
  nav("全部规则");
  click("button.cm-row", "这本书");
  click(".cm-link", "被引用");
  assert.match(text(), /重量 > 1.25/);
  assert.match(query(".cm-check").title, /重量 大于 1.25/);
  assert.ok(!text().includes("1250"));
  click(".cm-link", "引用");
  assert.match(text(), /这本书/);
  nav("条件试算");
  set("选择规则", 1);
  assert.match(text(), /重量：空值/);
  set("重量", "0");
  assert.match(text(), /重量：0/);
  set("重量", "1.250");
  assert.match(text(), /超重：否/);
  set("重量", "1.251");
  assert.match(text(), /超重：是/);
  set("重量", "1.2501");
  assert.match(text(), /未求值/);
  assert.equal(query(".cm-answer"), null);
  click(".cm-link", "查看判断依据");
  click(".cm-action", "两版影响");
  assert.match(text(), /补录，历史未覆盖/);
  assert.doesNotMatch(text(), /新增规则|命中路径/);
});

test("nullable enum, nullable boolean and required duration", () => {
  const data = fixture();
  const inputs = data.bundle.versions.at(-1).rules[loan].inputs;
  Object.assign(inputs.member, {nullable:true, null_label:"未登记"});
  inputs.flag = {type:"boolean", label:"有效", nullable:true};
  inputs.elapsed = {type:"duration", unit:"hour", label:"等待"};
  const {nav, set, text} = host(data);
  nav("条件试算");
  assert.match(text(), /未求值/);
  set("会员", 2);
  set("有效", 2);
  set("等待", "0");
  assert.match(text(), /会员：未登记，有效：空值，等待：0 小时/);
  assert.match(text(), /默认返回/);
  set("等待", "-1");
  assert.match(text(), /未求值/);
});

test("partial analysis, unknown scope and incompatible definitions", () => {
  const data = fixture();
  const fields = data.bundle.versions.at(-1).rules[loan].inputs;
  fields.member.values.visitor = "访客";
  const partial = host(data);
  partial.nav("版本比较");
  assert.match(partial.text(), /部分分析/);
  assert.match(partial.text(), /新增适用范围 2 组/);
  assert.match(partial.text(), /未知（会员的取值无效）/);
  fields.flag = {type:"boolean", label:"有效"};
  const diff = host(data);
  diff.nav("版本比较");
  assert.match(diff.text(), /仅展示/);
  assert.doesNotMatch(diff.text(), /命中路径/);
});

test("simulation changes one output, restores the original, and never mutates the bundle", () => {
  const data = withSupplement();
  data.developer = true;
  const saved = JSON.stringify(data);
  const {nav, set, click, text} = host(data);
  nav("模拟改动");
  assert.match(text(), /当前清单（含补录） · 2 条/);
  set("模拟值", 1);
  assert.match(text(), /结果改变 2 组/);
  click(".cm-link", "还原模拟");
  assert.doesNotMatch(text(), /模拟影响/);
  set("模拟路径", 2);
  set("调整输出", 1);
  set("模拟值", "17");
  assert.match(text(), /借期增加 3 天/);
  set("模拟值", "-2");
  assert.doesNotMatch(text(), /模拟影响/);
  set("模拟规则", 1);
  set("模拟值", 1);
  set("重量", "1.251");
  assert.match(text(), /模拟结果 · 超重：否/);
  assert.equal(JSON.stringify(data), saved);
});

test("workspace access is lazy, uses latest registered coverage and honors disposal", async () => {
  const data = withSupplement();
  data.developer = true;
  const workspace = {snapshot: structuredClone(data.bundle.working), review: {status:"passed",pending:[],gaps:0}};
  let count = 0;
  const options = {loadWorkspace: async () => { count++; return workspace; }};
  const {nav, text, handle, root, window} = host(data, options);
  assert.equal(count, 0);
  nav("加载工作区预览");
  await tick();
  assert.equal(count, 1);
  nav("版本比较");
  assert.match(text(), /当前清单（含补录） → 工作区预览/);
  assert.doesNotMatch(text(), /新增规则|补录，历史未覆盖/);
  handle.destroy();
  assert.equal(root.children.length, 0);
  const second = window.Chartmaker.mount(root, {...data, workspace});
  assert.match(text(), /工作区预览/);
  assert.throws(() => window.Chartmaker.mount(root, {...data, protocol: 2}));
  assert.equal(root.children.length, 0);
  second.destroy();
  const stale = host(data, options);
  stale.nav("加载工作区预览");
  stale.handle.destroy();
  await tick();
  assert.equal(stale.root.children.length, 0);
});

test("boot reads only protected relative data or an already authorized inline payload", async () => {
  for (const inline of [true, false]) {
    const {window, text} = host(null);
    let requests = 0;
    window.fetch = async (path, opts) => {
      requests++;
      assert.equal(path, "./data");
      assert.equal(opts.mode, "same-origin");
      assert.equal(opts.cache, "no-store");
      return {ok:true, json:async () => fixture()};
    };
    if (inline) {
      const data = window.document.createElement("script");
      data.type = "application/json";
      data.id = "cm-payload";
      data.textContent = JSON.stringify(fixture());
      window.document.body.append(data);
    }
    await window.eval(asset("boot.js"));
    assert.equal(requests, inline ? 0 : 1);
    assert.match(text(), /项目总览/);
  }
});

function documentedProcess() {
  const data = withSupplement();
  const {project} = data.bundle.working;
  const example = structuredClone(require("../../skills/chartmaker-maintain/assets/project.json").workflows[0]);
  example.module = project.modules[0].id;
  const check = example.nodes.find(n => n.id === "eligible");
  check.rules = [loan, "limit"];
  check.workflow = "return";
  check.detail = '<img src=x onerror="throw 1">核对读者资格';
  project.workflows = [example, {
    id:"return", title:"馆藏复核", module:project.modules[1].id, start:"receive",
    nodes:[
      {id:"receive", kind:"start", label:"收到馆藏", workflow:example.id},
      {id:"route", kind:"decision", label:"馆藏状态？"},
      {id:"save", kind:"step", label:"原位保存", rules:[loan]},
      {id:"fix", kind:"step", label:"修复破损"},
      {id:"review", kind:"step", label:"重新核对"},
      {id:"retry", kind:"step", label:"确认类别"},
      {id:"finish", kind:"end", label:"记录处理结果", tone:"success"}
    ],
    edges:[
      {from:"receive", to:"route"},
      {from:"route", to:"save", label:"完整"},
      {from:"route", to:"fix", label:"破损"},
      {from:"route", to:"review", label:"无法判断"},
      {from:"route", to:"retry", label:"类别不明"},
      {from:"route", to:"finish", label:"仅作登记"},
      {from:"save", to:"finish"}, {from:"fix", to:"finish"},
      {from:"review", to:"route", label:"核对后", back:true},
      {from:"retry", to:"route", label:"确认后", back:true}
    ]
  }];
  return data;
}

test("recorded maps are the landing view, restore node, scroll and nested rule context, reset on version change", () => {
  const data = documentedProcess(), saved = JSON.stringify(data);
  const {root, query, window, set} = host(data);
  assert.equal(query(".cm-workflow").dataset.workflow, "loan.request");
  assert.equal(query(".cm-workflow-tab[aria-current]").textContent, "一次借阅申请");
  assert.equal(root.querySelectorAll(".cm-workflow-chart .cm-node").length, 7);
  assert.ok(query(".cm-node[data-kind=decision] polygon"));
  assert.ok(query(".cm-node[data-tone=danger] rect"));
  assert.ok(query(".cm-connector.cm-back[data-from=check][data-to=confirmed] path"));
  assert.equal(query(".cm-node-detail").textContent, "");
  const node = query(".cm-node[data-node=eligible]");
  node.dispatchEvent(new window.KeyboardEvent("keydown", {key:"Enter"}));
  assert.equal(query(".cm-node-detail img"), null);
  assert.ok(query(".cm-node-detail").textContent.includes("<img"));
  assert.equal(root.querySelectorAll(".cm-rule-link").length, 2);
  query(".cm-fit-button").click();
  query(".cm-viewport").scrollLeft = 51;
  query(".cm-workflow-link").click();
  assert.equal(query(".cm-workflow").dataset.workflow, "return");
  query(".cm-node[data-node=save]").dispatchEvent(new window.MouseEvent("click"));
  query(".cm-rule-link").click();
  assert.ok(query(".cm-rule-chart"));
  query(".cm-primary").click();
  assert.ok(query(".cm-trial .cm-return"));
  query(".cm-trial .cm-rule-head .cm-link").click();
  query(".cm-return").click();
  assert.equal(query(".cm-node[aria-pressed]").dataset.node, "save");
  query(".cm-return").click();
  assert.equal(query(".cm-node[aria-pressed]").dataset.node, "eligible");
  assert.equal(query(".cm-viewport").scrollLeft, 51);
  assert.equal(query(".cm-fit"), null);
  query(".cm-rule-link[data-rule=limit]").click();
  assert.match(query(".cm-rule-head").textContent, /包裹是否超重/);
  set("阅读版本", 0);
  assert.equal(query(".cm-return"), null);
  assert.equal(query(".cm-workflow"), null);
  assert.ok(query(".cm-steps"));
  assert.equal(JSON.stringify(data), saved);
});

test("embedded flow separates the shortcut and shared exit, preserving selection on resize", () => {
  const {window,root,query} = host(null);
  const data = withSupplement(), project = data.bundle.working.project;
  project.workflows = [{
    id:"review", title:"借阅申请", module:project.modules[0].id, start:"start",
    nodes:[
      {id:"start", kind:"start", label:"申请借阅"},
      {id:"route", kind:"decision", label:"资料完整？"},
      {id:"desk", kind:"decision", label:"柜台复核"},
      {id:"loan", kind:"decision", label:"借阅资格", rules:[loan]},
      {id:"deny", kind:"end", label:"退回"},
      {id:"success", kind:"end", label:"借出"}
    ],
    edges:[
      {from:"start",to:"route"},
      {from:"route",to:"desk",label:"需复核"}, {from:"route",to:"loan",label:"直接办理"},
      {from:"desk",to:"loan",label:"通过"}, {from:"desk",to:"deny",label:"不通过"},
      {from:"loan",to:"deny",label:"不可借"}, {from:"loan",to:"success",label:"可借"}
    ]
  }];
  let resize, width = 1180, disconnected = false;
  window.ResizeObserver = class {
    constructor(callback) { resize = callback; }
    observe(node) { Object.defineProperty(node, "clientWidth", {get:() => width}); }
    disconnect() { disconnected = true; }
  };
  const handle = window.Chartmaker.mount(root, data, {navigation:"top"});
  const edges = () => [...root.querySelectorAll(".cm-connector")];
  const current = () => query(".cm-node[aria-pressed]").dataset.node;
  const coords = id => query('[data-node="' + id + '"]').getAttribute("transform").match(/[0-9.]+/g).map(Number);
  assert.equal(query(".cm-workflow-tabs"), null);
  assert.equal(query(".cm-top-nav").children.length, 4);
  assert.equal(query(".cm-drawing").dataset.orientation, "horizontal");
  assert.equal(edges().length, 7);
  assert.equal(coords("route")[1], coords("success")[1]);
  assert.ok(coords("deny")[1] > coords("desk")[1]);
  assert.notEqual(edges()[4].querySelector("polygon").getAttribute("transform"),
    edges()[5].querySelector("polygon").getAttribute("transform"));
  query('[data-node="route"]').dispatchEvent(new window.MouseEvent("click"));
  assert.equal(root.querySelectorAll(".cm-connector.is-related").length, 3);
  query(".cm-branch").click();
  assert.equal(current(), "desk");
  query(".cm-fit-button").click();
  width = 375;
  resize();
  assert.equal(query(".cm-drawing").dataset.orientation, "vertical");
  assert.equal(coords("route")[0], coords("success")[0]);
  assert.equal(edges().length, 7);
  assert.equal(current(), "desk");
  assert.equal(query(".cm-fit"), null);
  query(".cm-branch").click();
  assert.equal(current(), "loan");
  query(".cm-rule-link").click();
  assert.ok(query(".cm-rule-chart"));
  width = 1180;
  resize();
  query(".cm-return").click();
  assert.equal(query(".cm-drawing").dataset.orientation, "horizontal");
  assert.equal(current(), "loan");
  query(".cm-node[aria-pressed]").dispatchEvent(new window.KeyboardEvent("keydown", {key:"Escape"}));
  assert.equal(query(".cm-connector.is-related"), null);
  assert.equal(query(".cm-node-detail").textContent, "");
  handle.destroy();
  assert.ok(disconnected);
});

test("embedded maps retain general routing and workflow navigation for cycles", () => {
  const {root, query} = host(documentedProcess(), {navigation:"top"});
  query('.cm-workflow-tab[data-workflow="return"]').click();
  assert.equal(root.querySelectorAll(".cm-connector.cm-back").length, 2);
  assert.equal(query(".cm-drawing").dataset.orientation, undefined);
  assert.equal(query(".cm-layout .cm-nav"), null);
});

test("multiway split, shared exit, two outside return lanes and labels clear of unrelated stems", () => {
  const data = documentedProcess();
  const {root, query} = host(data);
  query('.cm-workflow-tab[data-workflow="return"]').click();
  const workflow = data.bundle.working.project.workflows[1];
  const edges = [...root.querySelectorAll(".cm-workflow-chart .cm-connector")];
  assert.equal(edges.length, workflow.edges.length);
  assert.equal(root.querySelectorAll(".cm-connector[data-to=finish]").length, 3);
  assert.equal(root.querySelectorAll(".cm-connector.cm-back").length, 2);
  const stems = [], lanes = new Set();
  for (const [index,edge] of edges.entries()) {
    const points = edge.querySelector("path").getAttribute("d").slice(1).split(" L").map(s => s.split(" ").map(Number));
    assert.ok(points.flat().every(Number.isFinite));
    assert.ok(edge.querySelector("polygon"));
    if (workflow.edges[index].back) lanes.add(Math.max(...points.map(p => p[0])));
    for (let i=1; i<points.length; i++) {
      const [x,y] = points[i], [a,b] = points[i-1];
      assert.ok(x === a || y === b);
      if (x === a) stems.push({x, min:Math.min(y,b), max:Math.max(y,b), index});
    }
  }
  assert.equal(lanes.size, 2);
  const labels = [...root.querySelectorAll(".cm-edge-label")];
  workflow.edges.forEach((e,index) => {
    if (!e.label) return;
    const text = labels.shift().querySelector("text");
    assert.equal(text.textContent, e.label);
    const x = Number(text.getAttribute("x")), y = Number(text.getAttribute("y")) - 4;
    for (const line of stems) {
      if (line.index === index || line.min > y+9 || line.max < y-9) continue;
      assert.ok(Math.abs(line.x-x) > 6.5*e.label.length+3, "label crosses a different edge: " + e.label);
    }
  });
  assert.equal(labels.length, 0);
});

test("rule charts merge equal exits, preserve actual edge identity and isolate invalid inputs", () => {
  const data = withSupplement();
  const rule = data.bundle.working.rules.limit;
  rule.branches.unshift({...rule.branches[0],id:"large",when:{input:"mass",op:"gt",value:1600}});
  const {root, query, nav, set} = host(data);
  nav("条件试算");
  set("选择规则", 1);
  assert.equal(root.querySelectorAll(".cm-rule-chart .cm-node[data-kind=decision] polygon").length, 2);
  assert.equal(query(".cm-node[data-results]").dataset.results, "large heavy");
  set("重量", "1.521");
  assert.equal(query(".cm-node[data-state=hit]").dataset.branch, "heavy");
  assert.ok(query(".cm-connector.is-active[data-result=heavy]"));
  assert.ok(query(".cm-connector.is-active[data-from=large][data-to=heavy]"));
  set("重量", "1.200");
  assert.equal(query(".cm-node[data-state=hit]").dataset.branch, "normal");
  set("重量", "1.2001");
  assert.ok(query(".cm-node.is-active[data-tone=warning]"));
  assert.equal(query(".cm-node[data-state=hit]"), null);
  assert.equal(query(".cm-connector.is-active[data-result]"), null);
});
