import core from "./index.cjs";

export const {
  validateRule, parseRule, parseBundle, stringifyBundle, decisionTable, mermaid,
  evaluateJson, parseDocument, validateProject, validateBundle, validateSnapshot, evaluate, compare, compareVersions,
  sameBehavior, simulate, intervals, traceCondition, parseNumber,
} = core;
