"use strict";

const engine = require("./engine.js");
const {decisionTable, mermaid} = require("./render.cjs");
const parse = require("./parse.cjs");

function validateRule(rule, catalog) {
  return engine.validateRule(rule, catalog);
}

function parseRule(json, catalog) {
  return validateRule(parse(json), catalog);
}

function parseBundle(json) {
  return engine.validateBundle(parse(json));
}

function stringifyBundle(bundle) {
  return JSON.stringify(engine.validateBundle(bundle));
}

module.exports = Object.freeze({
  validateRule, parseRule, parseBundle, stringifyBundle, decisionTable, mermaid,
  parseDocument: json => parse(json),
  evaluateJson: (rule, json) => engine.evaluate(rule, parse(json, true)),
  validateProject: engine.validateProject,
  validateBundle: engine.validateBundle,
  validateSnapshot: engine.validateSnapshot,
  evaluate: engine.evaluate,
  compare: engine.compare,
  compareVersions: engine.compareVersions,
  sameBehavior: engine.sameBehavior,
  simulate: engine.simulate,
  intervals: engine.intervals,
  traceCondition: engine.traceCondition,
  parseNumber: engine.parseNumber,
});
