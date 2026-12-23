// Run from a source checkout. The consumer gets only a local tarball.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const build = join(root, "build");
mkdirSync(build, {recursive: true});
const cwd = mkdtempSync(join(build, "core-consumer-"));
const run = (cmd, args, options) => execFileSync(cmd, args, {cwd, stdio: "inherit", ...options});
const env = {...process.env, npm_config_cache: join(build, "core-npm-cache"), npm_config_offline: "true"};
try {
  const [pack] = JSON.parse(run("npm", ["pack", join(root, "packages/core"), "--json"],
    {env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"]}));
  const expected = ["LICENSE", "README.md", "package.json", "index.cjs", "index.mjs", "index.d.ts",
    "index.d.mts", "engine.js", "parse.cjs", "render.cjs"];
  assert.deepEqual(pack.files.map(file => file.path).sort(), expected.sort());
  writeFileSync(join(cwd, "package.json"), '{"private":true}');
  run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "./" + pack.filename], {env});
  const pkg = join(cwd, "node_modules/@xiaomao361/chartmaker-core");
  const manifest = JSON.parse(readFileSync(join(pkg, "package.json")));
  assert.deepEqual(manifest.dependencies ?? {}, {});
  assert.deepEqual(readFileSync(join(pkg, "engine.js")), readFileSync(join(root, "chartmaker/web/engine.js")));
  const tests = ["core.test.mjs", "core-render.test.cjs"];
  for (const file of [...tests, "core-types.mts"]) {
    copyFileSync(join(root, "tests/js", file), join(cwd, file));
  }
  // A bare PATH and no NODE_PATH disallow accidentally loading Python or global dependencies.
  const isolated = {PATH: cwd, CHARTMAKER_ROOT: root};
  run(process.execPath, ["--test", ...tests], {env: isolated});
  copyFileSync(join(cwd, "core-types.mts"), join(cwd, "core-types.cts"));
  run("tsc", ["--strict", "--module", "NodeNext", "--target", "ES2022", "--noEmitOnError",
    "core-types.mts", "core-types.cts"]);
  for (const file of ["core-types.mjs", "core-types.cjs"]) run(process.execPath, [file], {env: isolated});
  console.log("Strict TypeScript consumers compiled and ran (ESM + CommonJS).");
  if (process.argv.includes("--interop")) {
    run("python3", ["-m", "integration.core_interop", cwd], {cwd: root});
  }
  console.log(pack.id + " verified");
} finally {
  rmSync(cwd, {recursive: true, force: true});
}
