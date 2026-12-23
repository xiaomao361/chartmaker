// Verify an offline installation of release archives and optionally an in-place upgrade.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const components = ["core", "reader", "cli", "node", "vue"];
const names = components.map(name => `@xiaomao361/chartmaker-${name}`);
// Only accept the old development scope for explicitly supplied local archives.
const legacyNames = components.map(name => `@chartmaker/${name}`);
const readJson = path => JSON.parse(readFileSync(path, "utf8"));
const [currentDir, previousDir, ...extra] = process.argv.slice(2);
assert(currentDir && !extra.length, "Usage: node integration/npm-consumer.mjs ARCHIVES [PREVIOUS_ARCHIVES]");

function archives(directory, allowLegacy = false) {
  const entries = readdirSync(directory).filter(name => name.endsWith(".tgz")).map(name => {
    const path = realpathSync(join(directory, name));
    const manifest = JSON.parse(execFileSync("tar", ["-xOf", path, "package/package.json"], {encoding: "utf8"}));
    return {name: manifest.name, version: manifest.version, path,
      integrity: "sha512-" + createHash("sha512").update(readFileSync(path)).digest("base64")};
  });
  const expected = allowLegacy && entries.some(entry => legacyNames.includes(entry.name)) ? legacyNames : names;
  assert.deepEqual(entries.map(entry => entry.name).sort(), [...expected].sort());
  return entries;
}

const current = archives(currentDir);
const previous = previousDir ? archives(previousDir, true) : null;
// A temporary project outside the checkout cannot resolve workspace dependencies
// through ancestor node_modules. TMPDIR can select a large external volume.
const scratch = mkdtempSync(join(tmpdir(), "chartmaker-npm-consumer-"));
const installEnv = {...process.env, npm_config_cache: join(scratch, "cache"), npm_config_offline: "true"};
const history = ".chartmaker/history.json";
const fixture = join(root, "examples/streamlit_host/library.json");
const sample = join(root, "examples/library");
const local = name => join(root, "node_modules", name);

// This entry point is written into each consumer so imports resolve there.
const runtime = `
import assert from "node:assert/strict";
import {readFileSync, realpathSync} from "node:fs";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import * as core from "@xiaomao361/chartmaker-core";
import {createChartmaker} from "@xiaomao361/chartmaker-node";
const require = createRequire(import.meta.url);
const [project, mode] = process.argv.slice(2);
const modules = join(realpathSync(process.cwd()), "node_modules");
for (const name of ["core", "node"]) {
  const prefix = join(modules, "@xiaomao361", "chartmaker-" + name) + "/";
  assert(fileURLToPath(import.meta.resolve("@xiaomao361/chartmaker-" + name)).startsWith(prefix));
  assert(require.resolve("@xiaomao361/chartmaker-" + name).startsWith(prefix));
}
const text = readFileSync(join(project, ".chartmaker/history.json"), "utf8");
const bundle = core.parseBundle(text);
assert.deepEqual(bundle, require("@xiaomao361/chartmaker-core").parseBundle(text));
const input = {collection: "regular", member: "regular"};
assert.deepEqual(core.evaluate(bundle.versions[0].rules["library.loan.duration"], input).result,
  {allowed: true, days: 14});
assert.equal(typeof require("@xiaomao361/chartmaker-node").mountChartmaker, "function");
const handler = createChartmaker({enabled: true, root: project, authorize: () => true});
let body;
const response = {setHeader() {}, removeHeader() {}, end(value) {body = value;}};
assert.equal(await handler({method: "GET", url: "/rules/data"}, response), true);
assert.equal(response.statusCode, 200);
assert.deepEqual(JSON.parse(body), {protocol: 1, developer: false, bundle});
if (mode === "full") {
  const reader = await import("@xiaomao361/chartmaker-reader");
  const vue = await import("@xiaomao361/chartmaker-vue");
  for (const name of ["reader", "vue"]) {
    assert(fileURLToPath(import.meta.resolve("@xiaomao361/chartmaker-" + name)).startsWith(
      join(modules, "@xiaomao361", "chartmaker-" + name) + "/"));
  }
  assert.equal(typeof reader.mount, "function");
  assert(readFileSync(new URL(import.meta.resolve("@xiaomao361/chartmaker-reader/style.css"))).length > 0);
  assert.equal(vue.ChartmakerReader.name, "ChartmakerReader");
  assert.equal(typeof vue.ChartmakerReader.setup, "function");
  assert.equal(typeof require("@xiaomao361/chartmaker-cli/workspace.cjs").loadWorkspace, "function");
  assert(require.resolve("@xiaomao361/chartmaker-cli/workspace.cjs").startsWith(join(modules, "@xiaomao361/chartmaker-cli") + "/"));
}
`;

function consumer(name) {
  const cwd = join(scratch, name);
  mkdirSync(cwd);
  writeFileSync(join(cwd, "package.json"), '{"private":true,"type":"module"}');
  writeFileSync(join(cwd, "runtime.mjs"), runtime);
  symlinkSync(process.execPath, join(cwd, "node"));
  return cwd;
}

const fullDependencies = ["typescript", "vue", "@vue/compiler-sfc"];

function install(cwd, entries, localDependencies = []) {
  execFileSync("npm", ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund",
    "--no-install-links", ...localDependencies.map(local), ...entries.map(entry => entry.path)], {cwd, env: installEnv, stdio: "inherit"});
  const packages = readJson(join(cwd, "package-lock.json")).packages;
  const installed = entries.map(entry => "node_modules/" + entry.name);
  const expected = [...installed, ...localDependencies.map(name => "node_modules/" + name)];
  assert.deepEqual(Object.keys(packages).filter(path => path.startsWith("node_modules/")).sort(), expected.sort());
  for (const name of localDependencies) {
    assert.equal(realpathSync(join(cwd, "node_modules", name)), realpathSync(local(name)));
  }
  for (const entry of entries) {
    const path = "node_modules/" + entry.name;
    assert.equal(realpathSync(join(cwd, path)), join(realpathSync(cwd), path));
    assert.equal(readJson(join(cwd, path, "package.json")).version, entry.version);
    assert.equal(packages[path].version, entry.version);
    assert.equal(packages[path].integrity, entry.integrity);
    assert.equal(realpathSync(resolve(cwd, packages[path].resolved.replace(/^file:/, ""))), entry.path);
  }
}

function run(cwd, executable, ...args) {
  return execFileSync(executable, args, {cwd, env: {PATH: cwd, TMPDIR: cwd}, encoding: "utf8", timeout: 30000});
}

function cm(cwd, ...args) {
  return run(cwd, join(cwd, "node_modules/.bin/cm"), ...args);
}

function existingFixture(cwd, full) {
  const project = join(cwd, "recorded");
  mkdirSync(join(project, dirname(history)), {recursive: true});
  copyFileSync(fixture, join(project, history));
  run(cwd, process.execPath, "runtime.mjs", project, full ? "full" : "minimal");
  if (full) assert.deepEqual(JSON.parse(cm(cwd, "history", project, "--json")), readJson(fixture));
  assert.deepEqual(readFileSync(join(project, history)), readFileSync(fixture));
}

function version(cwd, entries) {
  const cli = entries.find(entry => ["@xiaomao361/chartmaker-cli", "@chartmaker/cli"].includes(entry.name));
  assert.equal(cm(cwd, "--version").trim(), cli.version);
  assert.equal(run(cwd, join(cwd, "node_modules/.bin/chartmaker"), "--version").trim(), cli.version);
}

function createHistory(cwd) {
  const project = join(cwd, "history");
  mkdirSync(join(project, dirname(history)), {recursive: true});
  const manifest = readJson(join(sample, ".chartmaker/project.json"));
  writeFileSync(join(project, ".chartmaker/project.json"), JSON.stringify({...manifest, sources: [], external: [], rules: ["A.json"]}));
  for (const name of ["A", "B"]) {
    copyFileSync(join(sample, name + ".json"), join(project, "A.json"));
    assert.equal(JSON.parse(cm(cwd, "snapshot", project, name)).action, "created");
  }
  return project;
}

try {
  const minimal = consumer("minimal");
  install(minimal, current.filter(entry => ["@xiaomao361/chartmaker-core", "@xiaomao361/chartmaker-node"].includes(entry.name)));
  existingFixture(minimal, false);
  console.log("Minimal core/node archive install and recorded reader verified");

  const cliOnly = consumer("cli-only");
  install(cliOnly, current.filter(entry => ["@xiaomao361/chartmaker-core", "@xiaomao361/chartmaker-cli"].includes(entry.name)), ["typescript"]);
  run(cliOnly, process.execPath, "--input-type=commonjs", "--eval",
    'require("node:assert/strict").throws(() => require.resolve("@vue/compiler-sfc"), {code: "MODULE_NOT_FOUND"})');
  version(cliOnly, current);
  createHistory(cliOnly);
  console.log("CLI archive install and history snapshots verified without optional Vue compiler");

  const fresh = consumer("fresh");
  install(fresh, current, fullDependencies);
  version(fresh, current);
  existingFixture(fresh, true);
  console.log("Fresh five-package archive install verified");

  if (previous) {
    const upgrade = consumer("upgrade");
    install(upgrade, previous, fullDependencies);
    version(upgrade, previous);
    const project = createHistory(upgrade);
    const path = join(project, history);
    const before = readFileSync(path);
    const diff = cm(upgrade, "diff", project, "--json");
    // Replace renamed dependencies in the same consumer, retaining the lock and history.
    if (previous.some(entry => legacyNames.includes(entry.name))) {
      const file = join(upgrade, "package.json");
      const manifest = readJson(file);
      for (const name of legacyNames) delete manifest.dependencies[name];
      writeFileSync(file, JSON.stringify(manifest));
    }
    install(upgrade, current, fullDependencies);
    version(upgrade, current);
    assert.deepEqual(JSON.parse(cm(upgrade, "history", project, "--json")), JSON.parse(before));
    assert.deepEqual(JSON.parse(cm(upgrade, "diff", project, "--json")), JSON.parse(diff));
    run(upgrade, process.execPath, "runtime.mjs", project, "full");
    assert.deepEqual(readFileSync(path), before);
    copyFileSync(join(sample, "C.json"), join(project, "A.json"));
    assert.equal(JSON.parse(cm(upgrade, "snapshot", project, "C")).action, "created");
    const after = readJson(path);
    assert.deepEqual(after.versions.map(item => item.id), ["A", "B", "C"]);
    assert.deepEqual(after.versions.slice(0, 2), JSON.parse(before).versions);
    console.log("In-place archive upgrade preserved old history, diff and reader, and added snapshot C");
  }
} finally {
  rmSync(scratch, {recursive: true, force: true});
}
