// Test installed packages with the workspace's pinned Vue, Vite and jsdom.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const build = join(root, "build");
mkdirSync(build, {recursive: true});
const cwd = mkdtempSync(join(build, "vue-consumer-"));
const env = {...process.env, npm_config_cache: join(build, "vue-npm-cache"), npm_config_offline: "true"};
const run = (cmd, args, options) => execFileSync(cmd, args, {cwd, stdio: "inherit", env, ...options});

try {
  const archives = ["reader", "vue", "core", "node"].map(name => JSON.parse(run("npm",
    ["pack", join(root, "packages", name), "--json"], {encoding: "utf8", stdio: ["ignore", "pipe", "inherit"]}))[0]);
  const assets = ["index.html", "engine.js", "reader.js", "reader.css", "boot.js"];
  for (const pkg of archives.slice(0, 2)) {
    const expected = ["LICENSE", "README.md", "package.json", "index.mjs", "index.d.ts"];
    if (pkg.name === "@xiaomao361/chartmaker-reader") expected.push(...assets.map(file => "web/" + file));
    assert.deepEqual(pkg.files.map(f => f.path).sort(), expected.sort());
  }
  writeFileSync(join(cwd, "package.json"), '{"private":true,"type":"module"}');
  run("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", join(root, "node_modules/vue"),
    ...archives.map(pkg => "./" + pkg.filename)]);
  for (const pkg of archives) {
    const dir = join(cwd, "node_modules", pkg.name);
    assert.equal(realpathSync(dir), join(realpathSync(cwd), "node_modules", pkg.name));
    assert.equal(JSON.parse(readFileSync(join(dir, "package.json"))).version, pkg.version);
  }
  for (const file of assets) {
    assert.deepEqual(readFileSync(join(cwd, "node_modules/@xiaomao361/chartmaker-reader/web", file)),
      readFileSync(join(root, "chartmaker/web", file)));
  }
  for (const file of ["vue-types.mts", "vue-lifecycle.test.mjs", "vue-build.test.mjs"]) {
    copyFileSync(join(root, "tests/js", file), join(cwd, file));
  }
  cpSync(join(root, "examples/vue_host"), join(cwd, "host"), {recursive: true});
  const isolated = {CHARTMAKER_ROOT: root, PATH: cwd, TMPDIR: cwd};
  run(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "--strict", "--noEmit", "--module",
    "NodeNext", "--target", "ES2022", "vue-types.mts"], {env: isolated});
  run(process.execPath, ["--test", "vue-lifecycle.test.mjs", "vue-build.test.mjs"], {env: isolated});
  console.log(archives[1].id + " verified with " + archives[0].id);
} finally {
  rmSync(cwd, {recursive: true, force: true});
}
