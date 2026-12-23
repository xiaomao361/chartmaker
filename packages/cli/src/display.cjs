"use strict";

const {decisionTable, mermaid} = require("@xiaomao361/chartmaker-core");

const flat = value => String(value).replace(/[\x00-\x1f\x7f-\x9f\s]+/gu, " ").trim();

function describe(rule) {
  const lines = [flat(rule.name) + " · " + rule.id + " · " + flat(rule.version), flat(rule.notes.description)];
  for (const [field, name] of [["exceptions", "例外"], ["sources", "依据"], ["references", "关联"]]) {
    for (const note of rule.notes[field]) lines.push(name + " · " + flat(note));
  }
  lines.push("", "决策表（有效输入按顺序首次命中，输入缺失或无效时结果未知）", decisionTable(rule),
    "```mermaid", mermaid(rule).trimEnd(), "```");
  return lines.join("\n");
}

function formatLink(link) {
  const role = {implementation: "实现", parameter: "参数", test: "测试"};
  const location = flat(link.path) + (link.line ? ":" + link.line : "");
  const fields = [role[link.role], location, link.symbol, link.origin === "marker" ? "源码标记" : "外部引用"];
  if (link.template_conditions) {
    fields.push("当前模板 " + link.template_conditions.map(item => item.directive + " 第 " + item.line + " 行").join("、"));
  }
  return fields.join(" · ");
}

function formatLinks(links) {
  return links.map(link => "  " + link.rule + " · " + formatLink(link));
}

function formatConfiguration({path, line, module, symbol}) {
  return `${flat(path)}:${line} 引用配置候选 ${flat(module)} · ${flat(symbol)}，未找到关联，请核对源码并按需登记`;
}

function map(report) {
  const lines = [flat(report.name), flat(report.overview), report.flow.map(flat).join(" → "), "", report.scope];
  for (const module of report.modules) {
    lines.push("", flat(module.name) + " · 已覆盖 " + module.covered + "/" + (module.total ?? "未知"),
      flat(module.summary), "入口 · " + module.entrypoints.map(flat).join("、"));
    for (const q of module.questions) lines.push("  " + flat(q.question) + " · " + (q.rule ?? "未关联规则"));
    for (const flow of (report.workflows ?? []).filter(f => f.module === module.id)) {
      lines.push("  流程 · " + flat(flow.title));
      const names = new Map(flow.nodes.map(n => [n.id, flat(n.label)]));
      for (const e of flow.edges) lines.push("    " + names.get(e.from) + (e.back ? " ↩ " : " → ") +
        names.get(e.to) + (e.label ? " · " + flat(e.label) : ""));
    }
  }
  lines.push("", "源码关联", ...formatLinks(report.links));
  for (const key of report.unlisted) lines.push(key + " 未列入问题清单");
  for (const key of report.unlinked) lines.push(key + " 尚无源码关联");
  if (report.template_gaps) lines.push("", "覆盖缺口", ...report.template_gaps.map(flat));
  if (report.configuration_gaps) lines.push("", "待核查的配置引用", ...report.configuration_gaps.map(formatConfiguration));
  return lines.join("\n");
}

function review(result) {
  const lines = [result.scope];
  if (result.configuration_gaps) lines.push(...result.configuration_gaps.map(formatConfiguration));
  for (const [file, keys] of Object.entries(result.files)) {
    lines.push(flat(file) + " · " + (keys.join("、") || "无直接关联，请检查新判断或已移除标记"));
  }
  for (const [key, rule] of Object.entries(result.rules)) {
    const links = result.links.filter(link => link.rule === key);
    const selected = links.filter(link => Object.hasOwn(result.files, link.path));
    const related = links.filter(link => !Object.hasOwn(result.files, link.path));
    lines.push("", (result.callers.includes(key) ? "间接引用" : "直接关联") + " · " + flat(result.paths[key]),
      ...result.questions[key].map(q => "  " + q.module + " / " + q.question));
    if (selected.length) lines.push("指定文件中的关联", ...formatLinks(selected));
    if (related.length) lines.push("该规则的其他关联位置", ...formatLinks(related));
    lines.push("", describe(rule));
  }
  return lines.join("\n");
}

function history(data, preview) {
  const lines = ["项目记录顺序（不代表部署）"];
  data.versions.forEach((v, i) => lines.push((i + 1) + ". " + flat(v.id) + " · " + Object.keys(v.rules).length + " 条规则"));
  if (data.working) lines.push(preview ? "working · 工作区预览" : "working · 当前覆盖清单");
  return lines.join("\n");
}

function impact(report) {
  const labels = {complete: "完整分析", partial: "部分分析", display_only: "仅展示"};
  const count = report.counts;
  const lines = [labels[report.coverage], ...report.reasons];
  if (report.coverage !== "display_only") {
    lines.push("结果变化 " + count.changed + " · 不变 " + count.unchanged + " · 新增范围 " + count.added +
      " · 移除范围 " + count.removed + " · 未知 " + count.unknown);
    const show = e => e.status === "unknown" ? "未知" : e.branch + " " + JSON.stringify(e.result);
    for (const row of report.rows) {
      if (row.kind !== "unchanged") lines.push(JSON.stringify(row.inputs) + " · " + show(row.before) + " → " + show(row.after));
    }
  }
  return lines.join("\n");
}

function diff(result) {
  const labels = {added: "新增", removed: "移除", backfill: "补录，历史未覆盖", changed: "行为定义变化",
    unchanged: "行为定义一致", unknown: "结果影响未知"};
  const lines = [flat(result.before) + " → " + flat(result.after) + " · 项目记录，不代表部署"];
  for (const row of result.rules) {
    lines.push("", row.rule + " · " + labels[row.kind]);
    if (row.report) lines.push(impact(row.report));
  }
  return lines.join("\n");
}

module.exports = {describe, map, review, history, diff, impact, formatLink, formatConfiguration};
