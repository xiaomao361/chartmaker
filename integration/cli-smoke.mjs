// Install actual npm archives, with the workspace's pinned compiler supplied
// locally. Only the optional cross-runtime comparison invokes Python.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";

const root = fileURLToPath(new URL("../", import.meta.url));
const build = join(root, "build");
mkdirSync(build, {recursive: true});
const cwd = mkdtempSync(join(build, "cli-consumer-"));
const env = {...process.env, npm_config_cache: join(build, "cli-npm-cache"), npm_config_offline: "true"};
const run = (cmd, args, options) => execFileSync(cmd, args, {cwd, stdio: "inherit", env, ...options});

function pack(directory, flags = []) {
  const [info] = JSON.parse(run("npm", ["pack", directory, "--json", ...flags],
    {encoding: "utf8", stdio: ["ignore", "pipe", "inherit"]}));
  return info;
}

try {
  const core = pack(join(root, "packages/core"));
  const cli = pack(join(root, "packages/cli"));
  const compiler = pack(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), ["--ignore-scripts"]);
  const files = cli.files.map(f => f.path);
  const required = ["LICENSE", "README.md", "AGENTS.fragment.md", "package.json",
    "workspace.cjs", "workspace.d.cts", "src/preview-worker.cjs", "src/vue.cjs"];
  assert(required.every(name => files.includes(name)));
  assert(files.every(name => required.includes(name) || /^src\/[a-z]+\.cjs$/.test(name)));
  writeFileSync(join(cwd, "package.json"), '{"private":true}');
  run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts",
    join(root, "node_modules/@vue/compiler-sfc"),
    ...[compiler, core, cli].map(pkg => "./" + pkg.filename)]);
  for (const pkg of [compiler, core, cli]) {
    const packagePath = join(cwd, "node_modules", pkg.name);
    assert.equal(realpathSync(packagePath), realpathSync(cwd) + "/node_modules/" + pkg.name);
    assert.equal(JSON.parse(readFileSync(join(packagePath, "package.json"))).version, pkg.version);
  }
  const tests = ["cli-links.test.cjs", "cli-gate.test.cjs", "cli-history.test.cjs", "cli-vue.test.cjs",
    "cli-joint.test.cjs", "cli.test.cjs"];
  for (const file of tests) copyFileSync(join(root, "tests/js", file), join(cwd, file));
  cpSync(join(root, "examples/joint_library"), join(cwd, "examples/joint_library"), {recursive: true});
  const rehearsal = "examples/rehearse_joint.mjs";
  copyFileSync(join(root, rehearsal), join(cwd, rehearsal));
  // npm bin wrappers can only find the selected Node binary, no Python or Git.
  symlinkSync(process.execPath, join(cwd, "node"));
  const isolated = {PATH: cwd, CHARTMAKER_ROOT: root};
  run(process.execPath, ["--test", ...tests, rehearsal], {env: isolated});
  if (process.argv.includes("--interop")) {
    run("python3", ["-m", "integration.cli_interop", cwd], {cwd: root});
  }
  console.log(cli.id + " verified with " + core.id + " and " + compiler.id);
} finally {
  rmSync(cwd, {recursive: true, force: true});
}
