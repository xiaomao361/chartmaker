"use strict";

const {copyFileSync, readFileSync, writeFileSync} = require("node:fs");
const {join} = require("node:path");
const root = join(__dirname, "../..");
copyFileSync(join(root, "LICENSE"), join(__dirname, "LICENSE"));
const snippet = readFileSync(join(root, "skills/chartmaker-maintain/assets/AGENTS.fragment.md"), "utf8");
writeFileSync(join(__dirname, "AGENTS.fragment.md"), snippet.replaceAll("python3 -m chartmaker", "chartmaker"));
