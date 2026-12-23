// Local-only preflight. The publishing job receives the reviewed files, never a workspace.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from "node:fs";
import {join, relative, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {parseArgs} from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const registry = "https://registry.npmjs.org/";
const read = file => JSON.parse(readFileSync(join(root, file), "utf8"));
const lock = read("package-lock.json").packages;
const web = ["boot.js", "engine.js", "index.html", "reader.css", "reader.js"].map(file => "web/" + file);
const esm = ["index.mjs", "index.d.ts"];
const dual = [...esm, "index.cjs", "index.d.mts"];
// Also establishes publication order. Do not include a directory by wildcard.
const contents = {
  core: [...dual, "engine.js", "parse.cjs", "render.cjs"],
  reader: [...esm, ...web],
  cli: ["AGENTS.fragment.md", "workspace.cjs", "workspace.d.cts",
    ..."cli config consent directives display files gate history links preview-worker project records vue"
      .split(" ").map(name => "src/" + name + ".cjs")],
  node: [...dual, "assets.cjs", "payload.cjs", ...web],
  vue: esm,
};
const {values} = parseArgs({options: {
  channel: {type: "string", default: "check"}, ref: {type: "string"}, "upgrade-from": {type: "string"},
}});
const version = read("packages/core/package.json").version;
const release = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-rc\.(0|[1-9]\d*))?$/.exec(version);
assert(release, "Expected X.Y.Z or X.Y.Z-rc.N");
const tag = release[4] ? "next" : "latest";
if (values.channel !== "check") {
  assert.equal(values.channel, tag, "The channel must match the version");
  assert.equal(values.ref, "refs/tags/npm-v" + version, "Expected the exact npm release tag");
}
assert.equal(read("package.json").private, true);
assert.deepEqual(read("package.json").workspaces.sort(), Object.keys(contents).map(k => "packages/" + k).sort());

const dependencies = {
  cli: {"@xiaomao361/chartmaker-core": version, typescript: "5.9.3"},
  node: {"@xiaomao361/chartmaker-core": version},
  vue: {"@xiaomao361/chartmaker-reader": version},
};
const peers = {cli: {"@vue/compiler-sfc": "^3.4.0"}, vue: {vue: "^3.3.0"}};
const optional = {cli: {"@vue/compiler-sfc": {optional: true}}};
const repo = "git+https://github.com/xiaomao361/chartmaker.git";
const build = join(root, "build");
mkdirSync(build, {recursive:true});
const output = mkdtempSync(join(build, "npm-release-"));
const sums = [];
const npm = args => JSON.parse(execFileSync("npm", [...args, "--offline", "--json"], {
  cwd: output, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
}));
for (const [name, expected] of Object.entries(contents)) {
  const dir = "packages/" + name;
  const [info] = npm(["pack", join(root, dir)]);
  assert.equal(info.id, "@xiaomao361/chartmaker-" + name + "@" + version);
  assert.equal(info.filename, "xiaomao361-chartmaker-" + name + "-" + version + ".tgz");
  assert.deepEqual(info.files.map(file => file.path).sort(), ["LICENSE", "README.md", "package.json", ...expected].sort());
  const file = join(output, info.filename);
  const extract = path => execFileSync("tar", ["-xOf", file, "package/" + path]);
  const pkg = JSON.parse(extract("package.json"));
  assert.equal(pkg.name, info.name);
  assert.equal(pkg.version, version);
  assert.equal(pkg.license, "CC0-1.0");
  assert(!pkg.private && !pkg.optionalDependencies && !pkg.bundledDependencies && !pkg.bundleDependencies);
  assert.deepEqual(pkg.repository, {type:"git", url:repo, directory:dir});
  assert.deepEqual(pkg.publishConfig, {access:"public", registry});
  assert.deepEqual(pkg.dependencies, dependencies[name]);
  assert.deepEqual(pkg.peerDependencies, peers[name]);
  assert.deepEqual(pkg.peerDependenciesMeta, optional[name]);
  for (const key of ["name", "version", "dependencies", "peerDependencies", "peerDependenciesMeta", "bin", "engines"]) {
    assert.deepEqual(pkg[key], lock[dir][key], dir + " lock mismatch: " + key);
  }
  for (const script of Object.keys(pkg.scripts || {})) assert(["test", "prepack"].includes(script), script);
  assert(extract("LICENSE").equals(readFileSync(join(root, "LICENSE"))));
  assert.match(extract("README.md").toString(), new RegExp("^# @xiaomao361/chartmaker-" + name + "\\s"));
  if (name === "cli") {
    assert.deepEqual(pkg.bin, {cm:"src/cli.cjs", chartmaker:"src/cli.cjs"});
    assert(info.files.find(f => f.path === "src/cli.cjs").mode & 0o111);
  }
  // Publication must use the very same tarball and explicit dist-tag. No registry writes.
  const dry = npm(["publish", file, "--dry-run", "--ignore-scripts", "--access", "public", "--tag", tag, "--registry", registry]);
  const integrity = (dry[pkg.name] || dry).integrity;
  assert.equal(integrity, info.integrity);
  const bytes = readFileSync(file);
  assert.equal(integrity, "sha512-" + createHash("sha512").update(bytes).digest("base64"));
  sums.push(createHash("sha256").update(bytes).digest("hex") + "  " + info.filename);
  console.log(info.id, tag, info.files.length, "files,", bytes.length, "bytes");
}
const old = values["upgrade-from"];
execFileSync(process.execPath, [join(root, "integration/npm-consumer.mjs"), output, ...(old ? [resolve(old)] : [])],
  {cwd: root, stdio:"inherit"});
writeFileSync(join(output, "SHA256SUMS"), sums.join("\n") + "\n");
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, "version=" + version + "\ndirectory=" + relative(root, output) + "\n");
}
console.log("Verified archives:", output);
