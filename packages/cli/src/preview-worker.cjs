"use strict";

const {parentPort, workerData} = require("node:worker_threads");
const {loadProject} = require("./project.cjs");
const {inspect} = require("./gate.cjs");
const {previewWorking} = require("./history.cjs");

try {
  const project = loadProject(workerData);
  const inspection = inspect(project);
  const {rows, gaps} = inspection;
  if (!rows.length) throw new Error("当前没有可检查的规则");
  const pending = rows.filter(row => row.technical === "needs_review")
    .map(row => ({rule: row.rule, changes: row.changes.length}));
  parentPort.postMessage({
    snapshot: previewWorking(project, inspection),
    review: {status: pending.length ? "needs_review" : "passed", pending, gaps: gaps.length},
  });
} catch {
  // Do not send filesystem paths or audit details across the public boundary.
  parentPort.postMessage(null);
}
