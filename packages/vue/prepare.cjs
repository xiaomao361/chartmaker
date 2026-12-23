"use strict";

const {copyFileSync} = require("node:fs");
const {join} = require("node:path");
copyFileSync(join(__dirname, "../../LICENSE"), join(__dirname, "LICENSE"));
