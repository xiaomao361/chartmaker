// Offline reading and trial diagrams with an entirely synthetic warehouse.
"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {JSDOM, VirtualConsole} = require("jsdom");
const web = process.env.CM_WEB || path.resolve(__dirname, "../../chartmaker/web");
const asset = name => fs.readFileSync(path.join(web, name), "utf8");

const routingId = "warehouse.routing";
const overrideId = "warehouse.override";
const categories = Object.fromEntries(Array.from({length:12}, (_, i) =>
  ["group" + i, "仓储类别 " + (i + 1)]));
const hostile = '</script><img src=x onerror="throw 1">';
const longOutput = "人工复核：" + "等待仓储负责人确认并登记处理说明。".repeat(12) + hostile;

function fixture() {
  const weight = {type:"integer", label:"重量", nullable:true, null_label:"尚未称重", decimal_places:3, min:0, max:3000};
  const inputs = {group:{type:"enum", label:"仓储类别", values:categories}, mass:weight};
  const parameters = {
    lower:{type:"integer", label:"轻量上限", source:"合成参数", value:1250},
    upper:{type:"integer", label:"重件分界", source:"合成参数", value:2000}
  };
  const outputs = {
    action:{type:"enum", label:"处理方式", values:{weigh:"等待称重", small:"轻件", manual:longOutput, heavy:"重件", fallback:"普通处理"}},
    allowed:{type:"boolean", label:"准许"}
  };
  const result = (action, allowed) => ({action, allowed});
  const compare = (op, value) => ({input:"mass", op, value});
  const branch = (id, label, when, action, allowed) => ({id, label, when, result:result(action, allowed)});
  const empty = branch("empty", "前置空值判断", compare("eq", null), "weigh", false);
  const branches = [empty];
  for (const [key, name] of Object.entries(categories)) {
    const group = {input:"group", op:"eq", value:key};
    branches.push(
      branch(key + "_light", name + " · 轻量", {all:[group, compare("lt", {param:"lower"})]}, "small", true),
      branch(key + "_middle", name + " · 中间区间", {all:[group, compare("lte", {param:"upper"})]}, "manual", true),
      branch(key + "_fallback", name + " · 该类兜底", group, "heavy", false));
  }
  const routing = {
    schema:1, id:routingId, name:"仓储分流", version:"A",
    inputs, parameters, outputs, branches, default:{id:"fallback", label:"其他情况", result:result("fallback", true)},
    notes:{description:"按仓储类别和重量选择处理方式。", exceptions:["待称重货物暂停流转。"], sources:["合成仓储办法"], references:[]}
  };
  const override = {
    ...routing, id:overrideId, name:"复核放行",
    inputs:{mass:weight, flag:{type:"boolean", label:"特批", nullable:true, null_label:"尚未确认"}},
    branches:[empty,
      branch("approved", "特批优先放行", {input:"flag", op:"eq", value:true}, "manual", true),
      branch("heavy", "重量达到上限", compare("gte", {param:"upper"}), "heavy", false)],
    notes:{description:"空值先处理，随后核对特批与重量。", exceptions:[], sources:["合成仓储办法"], references:[]}
  };
  const project = {
    name:"仓储演示", overview:"入库分流的合成业务。",
    flow:["验收货物", "查询仓储分流", "确认入库"],
    concepts:[], structure:["仓储登记"], relationships:[],
    modules:[{id:"stock", name:"入库", summary:"按货物条件决定流向", questions:[
      {id:"flow", question:"怎样分流货物？", rule:routingId},
      {id:"release", question:"怎样复核放行？", rule:overrideId}
    ]}]
  };
  const state = {business:"pending", technical:"needs_review", backfill:false};
  const snapshot = {id:"A", project, rules:{[routingId]:routing, [overrideId]:override},
    states:{[routingId]:state, [overrideId]:{...state}}};
  return {protocol:1, developer:false, bundle:{schema:1, versions:[snapshot], working:null}};
}

function host(width=375) {
  const errors = [];
  const console = new VirtualConsole();
  console.on("jsdomError", err => errors.push(err.message));
  const {window} = new JSDOM(asset("index.html"), {runScripts:"outside-only", virtualConsole:console});
  Object.defineProperty(window, "innerWidth", {value:width, writable:true});
  const root = window.document.getElementById("cm-reader");
  for (const name of ["engine.js","reader.js"]) window.eval(asset(name));
  const data = fixture();
  const saved = JSON.stringify(data);
  window.Chartmaker.mount(root, data);
  const query = selector => root.querySelector(selector);
  const all = selector => [...root.querySelectorAll(selector)];
  const check = () => {
    assert.deepEqual(errors, []);
    assert.equal(JSON.stringify(data), saved);
  };
  const click = (selector, label) => {
    const node = all(selector).find(item => label === undefined || item.textContent.includes(label));
    assert.ok(node, selector + " " + (label || ""));
    node.click();
    check();
  };
  const setNode = (node, value) => {
    assert.ok(node, "control missing");
    if (node.tagName === "SELECT") node.selectedIndex = value;
    else node.value = value;
    node.dispatchEvent(new window.Event(node.tagName === "SELECT" ? "change" : "input", {bubbles:true}));
    check();
  };
  const set = (label, value) => setNode(query('[aria-label="' + label + '"]'), value);
  const nav = label => click("nav button", label);
  const rule = label => {nav("全部规则"); click("button.cm-row", label);};
  return {window, root, query, all, click, set, setNode, nav, rule, data};
}

const rows = view => view.all(".cm-flow > li[data-branch]");
const visibleRows = view => rows(view).filter(row => !row.hidden);
const branchIds = rule => [...rule.branches.map(branch => branch.id), rule.default.id];
const diagram = view => view.query(".cm-diagram");
const branchById = (view, id) => rows(view).find(row => row.dataset.branch === id);
const intervals = view => view.all(".cm-intervals .cm-interval[data-low][data-high]");

function assertPrecedes(view, start, end) {
  assert.ok(start && end, "both ordered elements must exist");
  assert.ok(start.compareDocumentPosition(end) & view.window.Node.DOCUMENT_POSITION_FOLLOWING);
}

function assertHit(view, rule, expected, display) {
  const ids = branchIds(rule);
  const order = ids.indexOf(expected);
  assert.ok(order >= 0);
  const sequence = rows(view);
  assert.equal(diagram(view).dataset.state, "known");
  assert.deepEqual(sequence.map(row => row.dataset.branch), ids);
  assert.deepEqual(sequence.map(row => row.dataset.state),
    ids.map((_, index) => index < order ? "miss" : index === order ? "hit" : "skipped"));
  assert.equal(view.all(".cm-flow > li[data-state=hit]").length, 1);
  const hit = branchById(view, expected);
  assert.equal(hit.hidden, false, "the actual hit must remain visible");
  assert.equal(view.all(".cm-outcome.is-active").length, 1);
  assert.ok(hit.querySelector(".cm-outcome.is-active").textContent.includes(display));
  const answer = view.query(".cm-answer");
  assert.ok(answer.textContent.includes(display === longOutput ? "人工复核" : display));
  if (display === longOutput) {
    const detail = [...hit.querySelectorAll("details"), ...answer.querySelectorAll("details")]
      .find(node => node.textContent.includes(longOutput));
    assert.ok(detail, "the entire long result remains available through a details element");
  }
  assert.equal(view.query(".cm-invalid.is-active"), null);
}

function assertScopes(view, selected) {
  const picker = view.query(".cm-scope select");
  assert.ok(picker);
  assert.equal(picker.tagName, "SELECT");
  assert.deepEqual([...picker.options].map(option => option.textContent), Object.values(categories));
  assert.equal(picker.selectedIndex, selected);
  const relevant = ["empty", "group" + selected + "_light", "group" + selected + "_middle", "group" + selected + "_fallback"];
  const visibleIds = visibleRows(view).map(row => row.dataset.branch);
  assert.ok(visibleIds.length <= 6);
  for (const id of relevant) assert.ok(visibleIds.includes(id), id);
  assert.equal(visibleIds.includes("group" + ((selected + 1) % 12) + "_middle"), false);
}

test("project and rule diagrams precede supporting data, including narrow-screen semantic order", () => {
  const view = host(375);
  assertPrecedes(view, view.query(".cm-steps"), view.query(".cm-stats"));
  assert.equal(view.query(".cm-steps").tagName, "OL");
  view.nav("入库");
  assert.equal(view.all("button.cm-row").length, 2);
  view.click("button.cm-row", "怎样分流");
  assert.equal(diagram(view).dataset.state, "idle");
  const reference = view.query(".cm-reference details");
  assert.ok(reference);
  assert.equal(reference.open, false);
  assertPrecedes(view, diagram(view), reference);
  assert.equal(view.query(".cm-flow").tagName, "OL");
  assert.equal(view.query(".cm-primary").tagName, "BUTTON");
  assert.match(view.query(".cm-primary").textContent, /条件试算/);
  const dataRule = view.data.bundle.versions[0].rules[routingId];
  assert.deepEqual(rows(view).map(row => row.dataset.branch), branchIds(dataRule));
  assert.ok(rows(view).length > 30);
  assert.ok(rows(view).every(row => row.dataset.state === "idle"));
  for (const row of visibleRows(view)) {
    const check = row.querySelector(".cm-check");
    assert.ok(check && check.textContent.trim());
    assert.ok(row.querySelector(".cm-edge svg"));
    assert.ok(row.querySelector(".cm-outcome"));
  }
  // The focused category's own fallback can finish the chart without
  // leaving a dangling arrow, but preceding decisions require real links.
  assert.ok(branchById(view, "empty").querySelector(".cm-next svg"));
  assert.ok(branchById(view, "group0_light").querySelector(".cm-next svg"));
  assert.ok(branchById(view, "group0_middle").querySelector(".cm-next svg"));
  assert.equal(view.query("img"), null);
  assert.equal(view.query("[onerror]"), null);
});

test("long graph focuses one category, keeps original branch ordering and can reveal the whole rule", () => {
  const view = host();
  view.rule("仓储分流");
  assertScopes(view, 0);
  view.setNode(view.query(".cm-scope select"), 8);
  assertScopes(view, 8);
  const dataRule = view.data.bundle.versions[0].rules[routingId];
  const ids = branchIds(dataRule);
  const selected = branchById(view, "group8_middle");
  const number = ids.indexOf(selected.dataset.branch) + 1;
  // The visible ordinal comes from the original rules, rather than from the
  // number of rows left in the focused view.
  assert.ok(selected.value === number || new RegExp("(^|[^0-9])" + number + "([^0-9]|$)").test(selected.querySelector(".cm-check").textContent));
  assert.equal(diagram(view).dataset.state, "idle");
  view.click(".cm-expand");
  assert.deepEqual(visibleRows(view).map(row => row.dataset.branch), ids);
  assert.equal(diagram(view).dataset.state, "idle");
});

test("trial shows real first-match path and exact numeric interval, including null and invalid input", () => {
  const view = host();
  const dataRule = view.data.bundle.versions[0].rules[routingId];
  view.nav("条件试算");
  // The actual first branch handles empty input before any category tests.
  view.set("仓储类别", 8);
  view.set("重量", "");
  assertHit(view, dataRule, "empty", "等待称重");
  assert.equal(view.all(".cm-interval.is-active").length, 0);
  assert.ok(view.query(".cm-null.is-active"));
  view.set("重量", "1.250");
  assertHit(view, dataRule, "group8_middle", longOutput);
  const actual = intervals(view).map(node =>
    [Number(node.dataset.low), Number(node.dataset.high), node.dataset.branch]);
  assert.deepEqual(actual, [
    [0, 1249, "group8_light"], [1250, 2000, "group8_middle"], [2001, 3000, "group8_fallback"]
  ]);
  const marked = view.all(".cm-interval.is-active");
  assert.equal(marked.length, 1);
  assert.equal(marked[0].dataset.branch, "group8_middle");
  assert.equal(marked[0].dataset.low, "1250");
  assert.equal(marked[0].dataset.high, "2000");
  const values = marked[0].querySelector(".cm-values");
  assert.match(values.textContent, / · 是$/);
  assert.ok(values.title.includes(longOutput));
  assert.ok(view.query(".cm-intervals").textContent.includes("1.25"));
  assert.equal(view.query("img"), null);
  assert.equal(view.query("[onerror]"), null);
  assert.ok(branchById(view, "group8_middle").querySelector(".cm-outcome").textContent.includes(hostile));
  assert.equal(view.query(".cm-null.is-active"), null);
  view.set("重量", "1.249");
  assertHit(view, dataRule, "group8_light", "轻件");
  assert.equal(view.query(".cm-interval.is-active").dataset.high, "1249");
  view.set("重量", "2.001");
  assertHit(view, dataRule, "group8_fallback", "重件");
  assert.equal(view.query(".cm-interval.is-active").dataset.low, "2001");
  view.set("重量", "1.2501");
  assert.equal(diagram(view).dataset.state, "unknown");
  assert.ok(view.query(".cm-invalid.is-active"));
  assert.equal(view.all(".cm-flow > li[data-state=hit]").length, 0);
  assert.equal(view.all(".cm-outcome.is-active").length, 0);
  assert.equal(view.all(".cm-interval.is-active").length, 0);
  assert.equal(view.query(".cm-null.is-active"), null);
  assert.equal(view.query(".cm-answer"), null);
});

test("the primary trial path handles nullable boolean and actual default return", () => {
  const view = host();
  const dataRule = view.data.bundle.versions[0].rules[overrideId];
  view.rule("复核放行");
  view.click(".cm-primary", "条件试算");
  view.set("特批", 0);
  view.set("重量", "");
  assertHit(view, dataRule, "empty", "等待称重");
  view.set("重量", "2.001");
  assertHit(view, dataRule, "approved", longOutput);
  view.set("特批", 2);
  view.set("重量", "1.99");
  assertHit(view, dataRule, "fallback", "普通处理");
  view.set("重量", "2");
  assertHit(view, dataRule, "heavy", "重件");
  view.set("重量", "3.001");
  assert.equal(diagram(view).dataset.state, "unknown");
  assert.ok(view.query(".cm-invalid.is-active"));
  assert.equal(view.all(".cm-flow > li[data-state=hit]").length, 0);
});

test("scope and exact trial text survive a round trip, never a rule switch", () => {
  const view = host(1180);
  view.rule("仓储分流");
  view.setNode(view.query(".cm-scope select"), 8);
  view.click(".cm-primary");
  assert.equal(view.query('[aria-label="仓储类别"]').selectedIndex, 8);
  view.set("重量", "1.250");
  view.click(".cm-link", "查看判断依据");
  assertScopes(view, 8);
  view.click(".cm-primary");
  assert.equal(view.query('[aria-label="重量"]').value, "1.250");
  assert.equal(view.query(".cm-interval.is-active").dataset.branch, "group8_middle");
  view.set("选择规则", 1);
  assert.equal(view.query('[aria-label="重量"]').value, "");
  view.set("选择规则", 0);
  assert.equal(view.query('[aria-label="仓储类别"]').selectedIndex, 0);
  assert.equal(view.query('[aria-label="重量"]').value, "");
});

test("nested conditions mark actual skipped children without fabricating a failed comparison", () => {
  const view = host();
  view.nav("条件试算");
  view.set("仓储类别", 2);
  view.set("重量", "1.249");
  view.click(".cm-expand");
  const first = branchById(view, "group0_light");
  assert.deepEqual([...first.querySelectorAll(".cm-leaf")].map(n => n.dataset.state), ["miss", "skipped"]);
  assert.equal(first.querySelector(".cm-next").classList.contains("is-active"), true);
  const target = branchById(view, "group2_light");
  assert.equal(target.querySelector(".cm-edge").classList.contains("is-active"), true);
  assert.equal(target.querySelector(".cm-next").classList.contains("is-active"), false);
  assert.equal(branchById(view, "group2_middle").dataset.state, "skipped");
});

test("small exclusive enum map reveals every route, focuses on click and folds long exceptions", () => {
  const view = host();
  const data = fixture();
  const rule = data.bundle.versions[0].rules[routingId];
  const entries = Object.entries(categories).slice(0, 9);
  rule.inputs = {group: {type:"enum", label:"目的库区", values:Object.fromEntries(entries)}};
  rule.notes.exceptions = ["合成例外（第一条）", "第二条不会自动出现在默认图中。"];
  const destination = "送往仓库东侧分拣区核对登记后转交二号货架管理员";
  rule.outputs = {...rule.outputs, destination:{type:"enum", label:"去向", values:{east:destination, west:"西库"}}};
  rule.default = {...rule.default, result:{...rule.default.result, destination:"west"}};
  rule.branches = entries.map(([key, name], i) => ({
    id:"route" + i, label:name, when:{input:"group", op:"eq", value:key},
    result:{destination:i === 7 ? "east" : "west", allowed:true, action:i % 2 === 0 ? "small" : "heavy"}
  }));
  view.window.Chartmaker.mount(view.root, data);
  view.rule("仓储分流");
  assert.equal(view.all(".cm-route").length, 9);
  assert.equal(view.all(".cm-route svg").length, 9);
  const values = view.query('.cm-route[data-branch="route7"] .cm-values');
  assert.equal(values.textContent, "重件 · 是 · " + destination);
  assert.ok(values.title.includes("去向：" + destination));
  assert.equal(view.query(".cm-caution details").open, false);
  assert.equal(view.query(".cm-caution summary").textContent, "例外（2）");
  view.click('.cm-route[data-branch="route7"]');
  assert.equal(view.query(".cm-scope select").selectedIndex, 7);
  assert.deepEqual(visibleRows(view).map(row => row.dataset.branch), ["route7"]);
  view.click(".cm-primary");
  assert.equal(view.query(".cm-caution details").open, false);
  assertHit(view, rule, "route7", "重件");
  view.click('.cm-route[data-branch="route2"]');
  assertHit(view, rule, "route2", "轻件");
  view.click(".cm-link", "查看判断依据");
  assert.equal(view.query(".cm-scope select").selectedIndex, 2);
});
