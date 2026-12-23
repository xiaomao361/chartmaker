"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const sample = path.join(process.env.CHARTMAKER_ROOT, "examples", "vue_library");
const rule = "library.loan.duration";
const manifestPath = ".chartmaker/project.json";
const marker = "// @chartmaker: " + rule + " role=parameter";

function run(...args) {
  const result = spawnSync(path.resolve("node_modules/.bin/cm"), [...args, "--json"],
    {encoding: "utf8", timeout: 15000});
  assert.equal(result.status, 0, [args, result.error, result.stdout, result.stderr].join("\n"));
  return JSON.parse(result.stdout);
}

function fixture(t) {
  const root = fs.mkdtempSync(path.resolve("config-host-"));
  t.after(() => fs.rmSync(root, {force: true, recursive: true}));
  fs.cpSync(sample, root, {recursive: true});
  const write = (name, lines) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, (Array.isArray(lines) ? lines.join("\n") : lines) + "\n");
  };
  const manifest = JSON.parse(fs.readFileSync(path.join(root, manifestPath), "utf8"));
  return {
    root, write, manifest,
    save: () => write(manifestPath, JSON.stringify(manifest)),
    map: () => run("map", root),
    review: (...files) => run("review", root, ...files),
  };
}

function gap(path, line, module, symbol) {
  return {path, line, module, symbol};
}

test("configuration gaps distinguish individual imported names in registered scripts and Vue blocks", t => {
  const {root, write, manifest, save, map, review} = fixture(t);
  const script = "nested/loan.ts";
  const component = "nested/Detail.vue";
  const data = "nested/data.ts";
  manifest.sources.push(script, component, data, "shared/policy/index.mjs");
  manifest.external.push({rule, role: "parameter", path: "nested/config.js", symbol: "configured"});
  write(data, [
    marker,
    "export const loanSchema = {};",
    "export const archiveLoanSchema = {};",
  ]);
  write("nested/config.js", "export const configured = true;");
  write("shared/policy/index.mjs", [
    marker,
    "export const policy = true;",
    "export const decision = true;",
  ]);
  write(script, [
    'import {loanSchema, archiveLoanSchema as archive} from "./data";',
    'import {type Details} from "./data";',
    'import {type Meta, configured} from "./config.js";',
    'import {policy} from "../shared/policy";',
    'import {decision as otherDecision} from "../shared/policy/index.mjs";',
    'import settings from "./settings";',
    'import * as constants from "./constants.ts";',
    'import {schema} from "./schema.json";',
    'import {configured as wrongExtension} from "./config.ts";',
    'throw new Error("this source must never be executed");',
  ]);
  write(component, [
    '<script lang="ts">',
    'import {',
    '  loanSchema,',
    '  archiveLoanSchema,',
    '} from "./data";',
    'export default {};',
    '</script>',
    '<script setup lang="ts">',
    'import {decision} from "../shared/policy";',
    '</script>',
    '<template><p>Sample</p></template>',
  ]);
  // It is deliberately invalid: a file discovered through an import must
  // never be read or parsed unless the manifest registers that file.
  write("nested/settings.ts", "function broken(");
  save();
  const expected = [
    gap(component, 4, "nested/data", "archiveLoanSchema"),
    gap(component, 9, "shared/policy", "decision"),
    gap(script, 1, "nested/data", "archiveLoanSchema"),
    gap(script, 5, "shared/policy/index.mjs", "decision"),
    gap(script, 6, "nested/settings", "default"),
    gap(script, 7, "nested/constants.ts", "*"),
    gap(script, 8, "nested/schema.json", "schema"),
    gap(script, 9, "nested/config.ts", "configured"),
  ];
  const report = map();
  assert.deepEqual(report.configuration_gaps, expected);
  assert.equal(report.links.some(link => link.symbol === "archiveLoanSchema"), false);
  const verified = run("verify", root, "--mode", "warn");
  const matches = (entry, item) => [item.path + ":" + item.line, item.module, item.symbol]
    .every(value => entry.includes(value));
  assert.ok(expected.every(item => verified.gaps.some(entry => matches(entry, item))));

  assert.deepEqual(review(data).configuration_gaps, [expected[0], expected[2]]);
  assert.deepEqual(review(component).configuration_gaps, expected.slice(0, 2));
  assert.deepEqual(review("shared/policy/index.mjs").configuration_gaps, [expected[1], expected[3]]);
  assert.deepEqual(review("nested/schema.json").configuration_gaps, [expected[6]]);
  assert.deepEqual(review("nested/config.js").configuration_gaps ?? [], []);
  assert.deepEqual(review("nested/constants.mjs").configuration_gaps ?? [], []);

  for (const [file, symbol] of [[data, "archiveLoanSchema"], ["shared/policy/index.mjs", "decision"]]) {
    manifest.external.push({rule, role: "parameter", path: file, symbol});
  }
  save();
  const changed = map();
  assert.deepEqual(changed.configuration_gaps, expected.slice(4));
  assert.equal(changed.links.length, report.links.length + 2);
});

test("only conservative local configuration imports contribute gaps; ignored files and syntax stay ignored", t => {
  const {write, manifest, save, map} = fixture(t);
  const script = "nested/check.ts";
  manifest.sources.push(script);
  write(script, [
    'import type {A} from "./data";',
    'import {type B} from "./config";',
    'import "./policy";',
    'import {C} from "config";',
    'import {D} from "@/data";',
    'import {E} from "../../policy";',
    'import {F} from "./metadata";',
    'import {G} from "./database";',
    'import {H} from "./schema?raw";',
    'import {I} from "./config#fragment";',
    'import {J} from "./dir%2Fsettings";',
    'import {K} from "./dir\\\\constants";',
    'import {L} from "./schema.css";',
    'import {M} from "/settings";',
    'export {N} from "./constants";',
    'const x = import("./settings");',
    'const y = require("./settings");',
    '// import {O} from "./schema";',
    'const text = \'import {P} from "./schema";\';',
    'import {level} from "../local/../rules/index.ts";',
  ]);
  write("nested/unregistered.ts", 'import {extra} from "./data";');
  save();
  assert.deepEqual(map().configuration_gaps, [gap(script, 20, "rules/index.ts", "level")]);
});
