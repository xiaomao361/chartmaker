"use strict";

const {canonical, digest, check, shape, text, id, compareText, readJson, writeJson, rootPath} = require("./files.cjs");

function domain(spec) {
  const result = {type: spec.type, nullable: spec.nullable ?? false};
  if (spec.type === "enum") result.values = Object.keys(spec.values).sort(compareText);
  if (spec.type === "integer" || spec.type === "duration") {
    result.min = spec.min ?? (spec.type === "duration" ? 0 : -Number.MAX_SAFE_INTEGER);
    result.max = spec.max ?? Number.MAX_SAFE_INTEGER;
  }
  if (spec.type === "duration") result.unit = spec.unit;
  return result;
}

function resolve(rule, operand) {
  return operand !== null && typeof operand === "object" ? rule.parameters[operand.param].value : operand;
}

function condition(rule, expression) {
  if (Object.hasOwn(expression, "not")) return {not: condition(rule, expression.not)};
  for (const operator of ["all", "any"]) {
    if (Object.hasOwn(expression, operator)) {
      const children = expression[operator].map(item => condition(rule, item));
      children.sort((a, b) => compareText(canonical(a), canonical(b)));
      return {[operator]: children};
    }
  }
  return {input: expression.input, op: expression.op, value: resolve(rule, expression.value)};
}

function branch(rule, definition) {
  const result = {id: definition.id, result: Object.fromEntries(Object.entries(definition.result)
    .map(([key, value]) => [key, resolve(rule, value)]))};
  if (Object.hasOwn(definition, "when")) result.when = condition(rule, definition.when);
  return result;
}

// Keep the hashed representation identical to Python consent.behavior_digest.
// Caller-supplied rules have already been validated against the project catalog.
function behaviorDigest(rule) {
  const domains = fields => Object.fromEntries(Object.entries(fields).map(([key, spec]) => [key, domain(spec)]));
  return digest(canonical({schema: rule.schema, id: rule.id,
    inputs: domains(rule.inputs), outputs: domains(rule.outputs),
    branches: rule.branches.map(item => branch(rule, item)), default: branch(rule, rule.default)}));
}

function validateRecord(record, ruleId) {
  shape(record, "confirmation", ["rule", "behavior", "owner", "evidence"]);
  check(record.rule === ruleId, "确认记录规则 ID 与文件名不一致");
  text(record.behavior, "confirmation.behavior");
  check(/^[0-9a-f]{64}$/.test(record.behavior), "确认记录摘要格式无效");
  text(record.owner, "confirmation.owner");
  text(record.evidence, "confirmation.evidence");
}

function recordPath(ruleId) {
  id(ruleId, "rule.id");
  return `.chartmaker/confirmations/${ruleId}.json`;
}

function readRecord(root, ruleId) {
  const record = readJson(rootPath(root), recordPath(ruleId), true);
  if (record !== undefined) validateRecord(record, ruleId);
  return record;
}

function status(behavior, record) {
  if (record === undefined) return {status: "pending", behavior};
  return {status: record.behavior === behavior ? "confirmed" : "reconfirmation_required", behavior,
    confirmed_behavior: record.behavior, owner: record.owner, evidence: record.evidence};
}

function business(root, rule) {
  if (rule == null) return null;
  try {
    const record = readRecord(root, rule.id);
    const result = status(behaviorDigest(rule), record);
    return {status: result.status, behavior: result.behavior};
  } catch (error) {
    return {status: "unknown", error: error.message};
  }
}

function confirm(root, rule, {owner, evidence, accept}) {
  const relative = recordPath(rule.id);
  const behavior = behaviorDigest(rule);
  check(accept === behavior, "业务摘要已变化，请重新核对后确认");
  const record = {rule: rule.id, behavior, owner, evidence};
  validateRecord(record, rule.id);
  // Existing malformed files must be reported before any replacement.
  readRecord(root, rule.id);
  writeJson(root, relative, record);
  return status(behavior, record);
}

module.exports = {behaviorDigest, business, confirm};
