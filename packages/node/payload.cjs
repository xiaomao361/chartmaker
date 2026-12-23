"use strict";

const {constants, promises: fs} = require("node:fs");
const {join} = require("node:path");
const {parseBundle, validateSnapshot} = require("@xiaomao361/chartmaker-core");

function check(ok) {
  if (!ok) throw new Error("Invalid Chartmaker payload");
}

// Only the host chooses the root. Never resolve a file from request input.
async function projectPayload(root, developer) {
  const directory = join(root, ".chartmaker");
  const history = join(directory, "history.json");
  check((await fs.lstat(root)).isDirectory());
  check((await fs.lstat(directory)).isDirectory());
  check((await fs.lstat(history)).isFile());
  const file = await fs.open(history, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let bytes;
  try {
    check((await file.stat()).isFile());
    bytes = await file.readFile();
  } finally {
    await file.close();
  }
  const json = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(bytes);
  const bundle = parseBundle(json);
  check(bundle.versions.length > 0);
  return {protocol: 1, developer, bundle};
}

function fields(object, keys) {
  check(object && typeof object === "object" && !Array.isArray(object));
  check(Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key)));
}

// Check the exact wire representation, including custom host loaders.
// In particular, a full CLI report must never be served as a review summary.
function workspaceJson(value) {
  const json = JSON.stringify(value);
  const data = JSON.parse(json);
  fields(data, ["snapshot", "review"]);
  validateSnapshot(data.snapshot, true);
  fields(data.review, ["status", "gaps", "pending"]);
  const {status, pending, gaps} = data.review;
  check(Number.isSafeInteger(gaps) && gaps >= 0 && Array.isArray(pending));
  check(status === (pending.length ? "needs_review" : "passed"));
  const seen = new Set();
  for (const item of pending) {
    fields(item, ["rule", "changes"]);
    check(typeof item.rule === "string" && /^[A-Za-z][A-Za-z0-9_.-]*$/.test(item.rule));
    check(!seen.has(item.rule) && Number.isSafeInteger(item.changes) && item.changes > 0);
    seen.add(item.rule);
  }
  return json;
}

module.exports = {projectPayload, workspaceJson};
