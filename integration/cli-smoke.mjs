// Install actual npm archives, with each pinned Vue compiler supplied locally.
// Only the optional cross-runtime comparison invokes Python.
import assert from "node:assert/strict";
import {execFileSync, spawnSync} from "node:child_process";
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

// Compare the actual saved binding, including link digests and review key,
// between compiler versions. Only these synthetic copies are modified.
function vueBinding(consumer, isolated) {
  const project = join(consumer, "vue-compatibility");
  cpSync(join(root, "examples/vue_library"), project, {recursive: true});
  const cm = join(consumer, "node_modules/.bin/cm");
  function json(code, ...args) {
    const result = spawnSync(cm, args, {cwd: consumer, env: isolated, encoding: "utf8", timeout: 15000});
    assert.equal(result.status, code, [args, result.error, result.stdout, result.stderr].join("\n"));
    return JSON.parse(result.stdout);
  }
  const report = json(0, "map", project, "--json");
  const pending = json(1, "verify", project, "--mode", "strict", "--json");
  const {rule, review_key} = pending.rules[0];
  const {entry} = json(0, "record", project, "baseline", rule, "add",
    "--reason", "Synthetic Vue compiler compatibility", "--revision", "vue-compatibility",
    "--check", "Static declaration and template association checks", "--bind", review_key,
    ...["A.json", "BorrowPanel.vue", "LoanDesk.vue", "LoanValidation.vue"].flatMap(name => ["--file", name]));
  assert.equal(entry.binding.key, review_key);
  return {report, binding: entry.binding};
}

function verifyCompiler(packageName, version, archives, tests, primary) {
  const consumer = join(cwd, version);
  mkdirSync(consumer);
  const vueCompiler = dirname(createRequire(import.meta.url).resolve(packageName + "/package.json"));
  writeFileSync(join(consumer, "package.json"), '{"private":true}');
  run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", "--no-install-links",
    vueCompiler, ...archives.map(pkg => join(cwd, pkg.filename))], {cwd: consumer});
  for (const pkg of archives) {
    const packagePath = join(consumer, "node_modules", pkg.name);
    assert.equal(realpathSync(packagePath), realpathSync(consumer) + "/node_modules/" + pkg.name);
    assert.equal(JSON.parse(readFileSync(join(packagePath, "package.json"))).version, pkg.version);
  }
  // Verify resolution from the installed CLI itself. The alias's nested Vue
  // dependencies must stay with that compiler when npm links it as its peer.
  const cliRequire = createRequire(join(consumer, "node_modules/@xiaomao361/chartmaker-cli/src/vue.cjs"));
  const resolved = cliRequire.resolve("@vue/compiler-sfc/package.json");
  assert.equal(realpathSync(resolved), realpathSync(join(vueCompiler, "package.json")));
  assert.equal(cliRequire("@vue/compiler-sfc/package.json").version, version);
  assert.equal(cliRequire("@vue/compiler-sfc").version, version);
  for (const dep of ["compiler-core", "compiler-dom", "compiler-ssr", "shared"]) {
    assert.equal(createRequire(resolved)(`@vue/${dep}/package.json`).version, version);
  }

  for (const file of tests) copyFileSync(join(root, "tests/js", file), join(consumer, file));
  if (primary) {
    cpSync(join(root, "examples/joint_library"), join(consumer, "examples/joint_library"), {recursive: true});
    const rehearsal = "examples/rehearse_joint.mjs";
    copyFileSync(join(root, rehearsal), join(consumer, rehearsal));
    tests = [...tests, rehearsal];
  }
  // npm bin wrappers can only find the selected Node binary, no Python or Git.
  symlinkSync(process.execPath, join(consumer, "node"));
  const isolated = {PATH: consumer, CHARTMAKER_ROOT: root};
  console.log(`CLI smoke with @vue/compiler-sfc ${version}`);
  run(process.execPath, ["--test", ...tests], {cwd: consumer, env: isolated});
  if (primary && process.argv.includes("--interop")) {
    run("python3", ["-m", "integration.cli_interop", consumer], {cwd: root});
  }
  return vueBinding(consumer, isolated);
}

try {
  const core = pack(join(root, "packages/core"));
  const cli = pack(join(root, "packages/cli"));
  const typescript = pack(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), ["--ignore-scripts"]);
  const files = cli.files.map(f => f.path);
  const required = ["LICENSE", "README.md", "AGENTS.fragment.md", "package.json",
    "workspace.cjs", "workspace.d.cts", "src/preview-worker.cjs", "src/vue.cjs"];
  assert(required.every(name => files.includes(name)));
  assert(files.every(name => required.includes(name) || /^src\/[a-z]+\.cjs$/.test(name)));
  const vueTests = ["cli-vue.test.cjs", "cli-tsx.test.cjs", "cli-directives.test.cjs"];
  const tests = ["cli-links.test.cjs", "cli-gate.test.cjs", "cli-history.test.cjs",
    ...vueTests, "cli-config.test.cjs", "cli-joint.test.cjs", "cli.test.cjs"];
  const archives = [typescript, core, cli];
  const current = verifyCompiler("@vue/compiler-sfc", "3.5.22", archives, tests, true);
  const earlier = verifyCompiler("@vue/compiler-sfc-34", "3.4.38", archives, vueTests, false);
  assert.deepEqual(earlier, current, "Vue compiler versions produced different review bindings");
  console.log(cli.id + " verified with " + core.id + " and " + typescript.id +
    "; Vue 3.4.38 and 3.5.22 bindings match");
} finally {
  rmSync(cwd, {recursive: true, force: true});
}
