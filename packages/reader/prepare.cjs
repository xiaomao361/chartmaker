"use strict";

const {copyFileSync, mkdirSync, readFileSync, writeFileSync} = require("node:fs");
const {join} = require("node:path");
const assets = require("../node/assets.cjs");
const web = join(__dirname, "web");
const root = join(__dirname, "../..");
mkdirSync(web, {recursive: true});
copyFileSync(join(root, "LICENSE"), join(__dirname, "LICENSE"));
for (const name of Object.keys(assets)) {
  copyFileSync(join(root, "chartmaker/web", name), join(web, name));
}

// Keep the classic scripts byte-identical for standalone hosts. For ESM,
// bind their UMD globals to a private object without eval or window writes.
const script = name => readFileSync(join(web, name), "utf8");
writeFileSync(join(__dirname, "index.mjs"), [
  "function createReader(globalThis, module) {",
  script("engine.js"), script("reader.js"),
  "return globalThis.Chartmaker;",
  "}",
  "const reader = createReader({scrollBy: (...args) => globalThis.scrollBy?.(...args)}, undefined);",
  "export const mount = reader.mount;",
  "",
].join("\n"));
