"use strict";

const {business} = require("./consent.cjs");
const {check} = require("./files.cjs");
const {loadProject} = require("./project.cjs");
const {capture, reviewScope, latestReviews, loadRecords, record} = require("./records.cjs");
const {formatLink, formatConfiguration} = require("./display.cjs");

const SCOPE = "只检查已登记规则与显式关联。指纹变化提示复核，不能推断业务变化或发现全部新判断。";
const ROLES = {implementation: "实现", parameter: "参数", test: "测试"};

function coverageGaps(report) {
  const gaps = [...(report.template_gaps ?? [])];
  if (report.configuration_gaps) gaps.push(...report.configuration_gaps.map(formatConfiguration));
  for (const module of report.modules) {
    if (module.status !== "complete") {
      gaps.push(`${module.name} 已梳理 ${module.covered}/${module.total ?? "未知"}`);
    }
  }
  for (const rule of report.unlisted) gaps.push(`${rule} 未列入问题清单`);
  for (const rule of Object.keys(report.rules)) {
    const roles = new Set(report.links.filter(link => link.rule === rule).map(link => link.role));
    for (const role of ["implementation", "test"]) {
      if (!roles.has(role)) gaps.push(`${rule} 未关联${ROLES[role]}`);
    }
  }
  return gaps;
}

function inspect(project) {
  const {root, report, catalog} = project;
  const latest = latestReviews(loadRecords(root));
  const gaps = coverageGaps(report), rows = [];
  const rules = new Set([...Object.keys(catalog), ...latest.keys()]);
  for (const rule of [...rules].sort()) {
    const previous = latest.get(rule);
    const exists = Object.hasOwn(catalog, rule);
    if (!exists && previous.kind === "delete") continue;
    const current = capture(project, rule, previous);
    const scope = reviewScope(previous, current, rule, report.links);
    for (const change of scope.changes) {
      if (change.kind === "link_removed") {
        gaps.push(`${rule} 原关联已移除 ${change.path} · ${change.symbol}`);
      }
    }
    if (!previous) gaps.push(`${rule} 尚无已绑定的技术核对记录`);
    rows.push({
      rule,
      technical: scope.changes.length ? "needs_review" : "reviewed",
      baseline: current.previous,
      review_key: current.key,
      ...scope,
      business: exists ? business(root, catalog[rule]) : null
    });
  }
  if (!rows.length) gaps.push("当前没有可检查的规则");
  return {rows, gaps, latest};
}

function verify(root, mode = "warn") {
  check(["warn", "strict"].includes(mode), "检查模式须为 warn 或 strict");
  const result = {mode, scope: SCOPE, rules: [], gaps: []};
  try {
    const {rows, gaps} = inspect(loadProject(root));
    result.rules = rows;
    result.gaps = gaps;
    if (!rows.length) result.status = "uncovered";
    else result.status = rows.some(row => row.technical === "needs_review") ? "needs_review" : "passed";
  } catch (error) {
    result.status = "invalid";
    result.error = error.message;
  }
  result.exit_code = mode === "warn" ? 0 :
    {invalid: 2, needs_review: 1, uncovered: 0, passed: 0}[result.status];
  return result;
}

const STATUS = {passed: "已核对", needs_review: "需复核", invalid: "无法校验", uncovered: "无可检查规则"};
const BUSINESS = {pending: "待确认", confirmed: "已确认", reconfirmation_required: "待重新确认",
  unknown: "确认记录无法读取"};
const CHANGES = {rule_added: "规则首次核对", rule_removed: "规则移除", rule_moved: "规则移动",
  definition_changed: "规则定义变化", link_added: "关联新增", link_removed: "关联移除",
  link_changed: "关联内容变化"};

function formatVerification(result) {
  const mode = result.mode === "warn" ? "警告" : "严格";
  const action = result.exit_code ? "阻断" : "允许继续";
  const lines = [`海图师 · ${mode}模式 · ${STATUS[result.status]} · ${action}`, result.scope];
  if (result.error) lines.push(result.error);
  for (const row of result.rules) {
    const tech = row.technical === "needs_review" ? "需复核" : "已核对";
    lines.push(`\n${row.rule} · 技术${tech} · 上次记录 ${row.baseline ?? "无"}`);
    if (row.changes.length) lines.push(row.baseline ? "实际变更" : "首次核对范围");
    for (const change of row.changes) {
      const parts = [CHANGES[change.kind], change.from, change.symbol ? formatLink(change) : change.path];
      lines.push("- " + parts.filter(Boolean).join(" · "));
    }
    if (row.review_links?.length) {
      lines.push("其他待复核位置（同一规则，指纹未变）", ...row.review_links.map(link => "- " + formatLink(link)));
    }
    if (row.changes.length) lines.push(`核对码 ${row.review_key}`);
    const owner = row.business;
    if (owner) lines.push(`业务${BUSINESS[owner.status]} · ${owner.behavior ?? owner.error}`);
  }
  if (result.gaps.length) lines.push("", "覆盖缺口", ...result.gaps.map(gap => "- " + gap));
  return lines.join("\n");
}

module.exports = {inspect, verify, record, loadRecords, formatVerification};
