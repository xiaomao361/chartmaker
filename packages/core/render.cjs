"use strict";

const {condition, branchResult} = require("./engine.js");

function oneLine(text) {
  return text.replace(/[\p{White_Space}\u001c-\u001f]+/gu, " ").replace(/^ | $/g, "");
}

function markdownText(text) {
  return oneLine(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_\[\]#|~])/g, "\\$1");
}

function diagramText(text) {
  // Keep untrusted text inside a quoted Mermaid label, on a single line.
  const substitutions = {
    '"': "＂", "\\": "＼", "`": "｀", "<": "＜", ">": "＞",
    "&": "＆", "#": "＃", "%": "％"
  };
  return oneLine(text).replace(/["\\`<>&#%]/g, character => substitutions[character]);
}

function branchName(branch) {
  return `${branch.label}（${branch.id}）`;
}

function tableRow(...cells) {
  return `| ${cells.map(markdownText).join(" | ")} |`;
}

function decisionTable(rule) {
  const lines = ["| 路径 | 有效限制 | 返回结果 |", "| --- | --- | --- |"];
  const preceding = [];
  for (const branch of rule.branches) {
    const text = condition(rule, branch.when);
    const effective = [...preceding, text].join(" 且 ");
    lines.push(tableRow(branchName(branch), effective, branchResult(rule, branch)));
    preceding.push(`未命中（${text}）`);
  }
  lines.push(tableRow(
    `${branchName(rule.default)} · 默认`,
    preceding.join(" 且 ") || "所有有效输入",
    branchResult(rule, rule.default)
  ));
  return lines.join("\n") + "\n";
}

function mermaid(rule) {
  const branches = rule.branches;
  const first = branches.length ? "check0" : "default_result";
  const lines = ["flowchart TD", "    start([有效输入])", `    start --> ${first}`];
  for (const [index, branch] of branches.entries()) {
    const text = diagramText(condition(rule, branch.when));
    const label = diagramText(branchName(branch));
    const result = diagramText(branchResult(rule, branch));
    const following = index + 1 < branches.length ? `check${index + 1}` : "default_result";
    lines.push(
      `    check${index}{"${label} · ${text}"}`,
      `    check${index} -->|命中| result${index}["${result}"]`,
      `    check${index} -->|未命中| ${following}`,
      `    result${index} --> finish`
    );
  }
  const fallback = diagramText(`${branchName(rule.default)} · ${branchResult(rule, rule.default)}`);
  lines.push(`    default_result["${fallback}"] --> finish`, "    finish([返回结果])");
  return lines.join("\n") + "\n";
}

module.exports = {decisionTable, mermaid};
