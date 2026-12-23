"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {decisionTable, mermaid} = require("@xiaomao361/chartmaker-core");

const root = process.env.CHARTMAKER_ROOT || path.resolve(__dirname, "../..");

function library(version) {
  return JSON.parse(fs.readFileSync(path.join(root, "examples/library", `${version}.json`), "utf8"));
}

test("decision table includes every preceding exclusion, parameter labels and default", () => {
  const rule = library("A");
  const original = structuredClone(rule);
  assert.equal(decisionTable(rule), [
    "| 路径 | 有效限制 | 返回结果 |",
    "| --- | --- | --- |",
    String.raw`| 阅览限制（reading\_only） | 馆藏 等于 仅供阅览 | 外借：拒绝，借期：不适用 |`,
    "| 高级会员待遇（premium） | 未命中（馆藏 等于 仅供阅览） 且 会员 等于 高级会员 | 外借：允许，借期：30 天（参数 高级借期） |",
    "| 普通借期（standard） · 默认 | 未命中（馆藏 等于 仅供阅览） 且 未命中（会员 等于 高级会员） | 外借：允许，借期：14 天（参数 普通借期） |",
    ""
  ].join("\n"));
  assert.deepEqual(rule, original);

  assert.equal(decisionTable(library("B")), decisionTable(rule).replace("30 天", "45 天"));
  const reordered = decisionTable(library("C"));
  assert.ok(reordered.includes("| 高级会员待遇（premium） | 会员 等于 高级会员 |"));
  assert.ok(reordered.includes(String.raw`| 阅览限制（reading\_only） | 未命中（会员 等于 高级会员） 且 馆藏 等于 仅供阅览 |`));
  assert.ok(reordered.includes("未命中（会员 等于 高级会员） 且 未命中（馆藏 等于 仅供阅览）"));
});

test("Mermaid returns unfenced source with ordered decisions and first-match returns", () => {
  const rule = library("A");
  const original = structuredClone(rule);
  assert.equal(mermaid(rule), [
    "flowchart TD",
    "    start([有效输入])",
    "    start --> check0",
    '    check0{"阅览限制（reading_only） · 馆藏 等于 仅供阅览"}',
    '    check0 -->|命中| result0["外借：拒绝，借期：不适用"]',
    "    check0 -->|未命中| check1",
    "    result0 --> finish",
    '    check1{"高级会员待遇（premium） · 会员 等于 高级会员"}',
    '    check1 -->|命中| result1["外借：允许，借期：30 天（参数 高级借期）"]',
    "    check1 -->|未命中| default_result",
    "    result1 --> finish",
    '    default_result["普通借期（standard） · 外借：允许，借期：14 天（参数 普通借期）"] --> finish',
    "    finish([返回结果])",
    ""
  ].join("\n"));
  assert.deepEqual(rule, original);
  assert.equal(mermaid(library("B")), mermaid(rule).replace("30 天", "45 天"));
  assert.ok(mermaid(library("C")).includes('    check0{"高级会员待遇（premium） · 会员 等于 高级会员"}'));
});

test("nested conditions keep a complete expression in one decision node and format decimal parameters", () => {
  const rule = library("A");
  rule.inputs.rating = {type: "integer", label: "评分", decimal_places: 2};
  rule.parameters.cut = {type: "integer", label: "分界", value: 125, source: "合成"};
  const original = rule.branches[0].when;
  rule.branches[0].when = {any: [original, {all: [
    {not: {input: "member", op: "eq", value: "regular"}},
    {input: "rating", op: "gte", value: {param: "cut"}}
  ]}]};
  const text = "（馆藏 等于 仅供阅览 或 （非（会员 等于 普通会员） 且 评分 不少于 1.25（参数 分界）））";
  const table = decisionTable(rule);
  assert.ok(table.includes(text));
  assert.ok(table.includes(`未命中（${text}） 且 会员 等于 高级会员`));
  const graph = mermaid(rule);
  assert.ok(graph.includes(`check0{"阅览限制（reading_only） · ${text}"}`));
  assert.equal(graph.match(/\{"/g).length, rule.branches.length);
});

test("untrusted labels cannot create Markdown cells, markup, Mermaid nodes or directives", () => {
  const rule = library("A");
  const hostile = '"<script>alert(1)</script>|\\\r\n` ```\u0085%%{init: evil}%%\n# ![image](url)&_~*';
  rule.branches[0].label = hostile;
  rule.inputs.collection.values.reference = hostile;
  rule.outputs.allowed.label = hostile;
  rule.parameters.standard_days.label = hostile;
  rule.default.label = hostile;

  const table = decisionTable(rule);
  const safeMarkdown = String.raw`"&lt;script&gt;alert(1)&lt;/script&gt;\|\\ \` \`\`\` %%{init: evil}%% \# !\[image\](url)&amp;\_\~\*`;
  assert.ok(table.includes(safeMarkdown));
  assert.equal(table.split("\n").length, 6);
  assert.ok(!table.includes("<script>"));
  assert.ok(!table.includes("![image]"));

  const graph = mermaid(rule);
  const safeDiagram = "＂＜script＞alert(1)＜/script＞|＼ ｀ ｀｀｀ ％％{init: evil}％％ ＃ ![image](url)＆_~*";
  assert.ok(graph.includes(safeDiagram));
  assert.equal(graph.match(/\{"/g).length, rule.branches.length);
  assert.equal(graph.split("\n").length, 14);
  for (const text of ["<script>", "%%{init:", "```", '"<script>']) {
    assert.ok(!graph.includes(text));
  }
});
