"use strict";

// npm packs only files inside its package root. Refresh from the same sources
// as the Python wheel, without maintaining a second copy of the evaluator.
const {copyFileSync} = require("node:fs");
const {join} = require("node:path");
for (const [source, target] of [["chartmaker/web/engine.js", "engine.js"], ["LICENSE", "LICENSE"]]) {
  copyFileSync(join(__dirname, "../..", source), join(__dirname, target));
}
