"use strict";

const {copyFileSync, mkdirSync} = require("node:fs");
const {join} = require("node:path");
const assets = require("./assets.cjs");
const root = join(__dirname, "../..");

copyFileSync(join(root, "LICENSE"), join(__dirname, "LICENSE"));
mkdirSync(join(__dirname, "web"), {recursive: true});
for (const name of Object.keys(assets)) {
  copyFileSync(join(root, "chartmaker/web", name), join(__dirname, "web", name));
}
