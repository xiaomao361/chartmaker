// Test a host built from actual archives, before and after adding the optional CLI.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const build = join(root, "build");
mkdirSync(build, {recursive: true});
const cwd = mkdtempSync(join(build, "node-consumer-"));
const env = {...process.env, npm_config_cache: join(build, "node-npm-cache"), npm_config_offline: "true"};
const run = (cmd, args, options) => execFileSync(cmd, args, {cwd, stdio: "inherit", env, ...options});
const pack = (directory, ...flags) => JSON.parse(run("npm", ["pack", directory, "--json", ...flags],
  {encoding: "utf8", stdio: ["ignore", "pipe", "inherit"]}))[0];

function install(...archives) {
  run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts",
    ...archives.map(pkg => "./" + pkg.filename)]);
  for (const pkg of archives) {
    const dir = join(cwd, "node_modules", pkg.name);
    assert.equal(realpathSync(dir), join(realpathSync(cwd), "node_modules", pkg.name));
    assert.equal(JSON.parse(readFileSync(join(dir, "package.json"))).version, pkg.version);
  }
}

try {
  const core = pack(join(root, "packages/core"));
  const host = pack(join(root, "packages/node"));
  assert.deepEqual(host.files.map(f => f.path).sort(), [
    "LICENSE", "README.md", "package.json", "assets.cjs", "payload.cjs",
    "index.cjs", "index.d.ts", "index.d.mts", "index.mjs",
    "web/index.html", "web/reader.css", "web/reader.js", "web/engine.js", "web/boot.js",
  ].sort());
  writeFileSync(join(cwd, "package.json"), '{"private":true}');
  install(core, host);
  const modules = join(cwd, "node_modules");
  assert.deepEqual(readdirSync(modules).filter(name => !name.startsWith(".")), ["@xiaomao361"]);
  assert.deepEqual(readdirSync(join(modules, "@xiaomao361")).sort(), ["chartmaker-core", "chartmaker-node"]);
  for (const file of ["node-http.test.cjs", "node-reader.test.cjs", "node-types.mts"]) {
    copyFileSync(join(root, "tests/js", file), join(cwd, file));
  }
  copyFileSync(join(root, "examples/node_host/host.mjs"), join(cwd, "host.mjs"));
  // Express and jsdom are test fixtures from the parent workspace. The server
  // gets no executables on PATH, user configuration, or implicit NODE_PATH.
  const project = mkdtempSync(join(cwd, "library-"));
  const isolated = {PATH: cwd, TMPDIR: cwd, CHARTMAKER_ROOT: root, TEST_LIBRARY: project};
  run(process.execPath, ["--test", "node-http.test.cjs", "node-reader.test.cjs"], {env: isolated});

  const cli = pack(join(root, "packages/cli"));
  const compiler = pack(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "--ignore-scripts");
  install(core, host, compiler, cli);
  copyFileSync(join(cwd, "node-types.mts"), join(cwd, "node-types.cts"));
  run(process.execPath, [join(modules, "typescript/bin/tsc"), "--strict", "--module", "NodeNext",
    "--target", "ES2022", "node-types.mts", "node-types.cts"], {env: isolated});
  for (const entry of ["node-types.cjs", "node-types.mjs"]) run(process.execPath, [entry], {env: isolated});
  const interop = process.argv.includes("--interop");
  run(process.execPath, ["--test", "node-reader.test.cjs"], {
    env: {...isolated, PREVIEW: "1", INTEROP: interop ? "1" : "0"},
  });
  if (interop) {
    run("python3", ["-c", [
      "import json, sys",
      "from pathlib import Path",
      "from chartmaker.universal import project_payload, workspace_payload",
      "root = Path(sys.argv[1])",
      "actual = json.loads((root / 'responses.json').read_text(encoding='utf-8'))",
      "if actual != [project_payload(root, developer=True), workspace_payload(root)]:",
      "    raise ValueError('Node and Python reader payloads differ')",
    ].join("\n"), project], {cwd: root});
  }
  console.log(host.id + " verified with " + core.id + " and optional " + cli.id);
} finally {
  rmSync(cwd, {recursive: true, force: true});
}
