"use strict";

const {test} = require("node:test");
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const examples = path.join(process.env.CHARTMAKER_ROOT, "examples");
const sample = path.join(examples, "node_library");
const loan = "library.loan.duration";
const read = file => fs.readFileSync(file, "utf8");
const write = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj));

function run(code, ...args) {
  const exe = args[0] === "verify" ? "chartmaker" : "cm";
  const result = spawnSync(path.resolve("node_modules/.bin", exe), args, {encoding: "utf8", timeout: 15000});
  assert.equal(result.status, code, [args, result.error, result.stdout, result.stderr].join("\n"));
  if (code === 2 && !result.stdout) assert.match(result.stderr, /^chartmaker · /);
  return result.stdout || result.stderr;
}

function fixture(t) {
  const root = fs.mkdtempSync(path.resolve("host-"));
  t.after(() => fs.rmSync(root, {force: true, recursive: true}));
  fs.cpSync(sample, root, {recursive: true});
  return root;
}

test("actual npm binaries: evaluate, compare and validate references", () => {
  const a = path.join(sample, "A.json");
  assert.equal(read(a), read(path.join(examples, "library/A.json")));
  assert.match(run(0, "--help"), /verify/);
  assert.match(run(0, "show", a), /flowchart TD/);
  assert.equal(JSON.parse(run(1, "eval", a, "{}")).status, "unknown");
  assert.equal(JSON.parse(run(0, "eval", a, '{"collection":"reference","member":"premium"}')).branch, "reading_only");
  assert.equal(JSON.parse(run(0, "compare", a, path.join(examples, "library/C.json"), "--json")).counts.changed, 1);
  run(2, "compare", a, a, "--limit", "0");
  const action = path.join(examples, "warehouse/rules/action.json");
  const structure = path.join(examples, "warehouse/rules/structure.json");
  run(2, "check", action);
  assert.deepEqual(JSON.parse(run(0, "check", action, structure)).validated, ["warehouse.action", "warehouse.structure"]);
  run(0, "show", action, "--related", structure);
  run(2, "check", a, a);
  run(2, "verify", sample, "--mode", "warn", "--mode", "strict");
  run(2, "record", sample, "invalid", loan, "modify");
});

test("init validates before writing, instructions only preview, review follows callers", t => {
  const root = fixture(t);
  const config = path.join(root, ".chartmaker/project.json");
  const draft = path.join(root, "draft.json");
  fs.renameSync(config, draft);
  const manifest = JSON.parse(read(draft));
  write(draft, {...manifest, sources: ["../escape.ts"]});
  run(2, "init", root, draft);
  assert(!fs.existsSync(config));
  write(draft, manifest);
  const init = JSON.parse(run(0, "init", root, draft, "--json"));
  assert.deepEqual(init, JSON.parse(run(0, "map", root, "--json")));
  assert.equal(init.links.length, 5);
  assert(!init.links.some(link => Object.hasOwn(link, "digest")));
  assert.match(run(0, "map", root), /Desk.offer/);
  run(2, "init", root, draft);
  const guide = path.join(root, "AGENTS.md");
  fs.writeFileSync(guide, "Keep this\n");
  const proposed = run(0, "instructions", root);
  assert.match(proposed, /Keep this\n\n<!-- chartmaker:begin -->/);
  assert.match(proposed, /chartmaker verify/);
  assert.equal(read(guide), "Keep this\n");
  for (const name of ["structure", "action"]) {
    fs.copyFileSync(path.join(examples, "warehouse/rules", name + ".json"), path.join(root, name + ".json"));
    manifest.rules.push(name + ".json");
  }
  write(config, manifest);
  const report = JSON.parse(run(0, "review", root, "structure.json", "desk.ts", "missing.ts", "--json"));
  assert.deepEqual(report.callers, ["warehouse.action"]);
  assert.deepEqual(report.unmatched, ["missing.ts"]);
  assert.equal(report.links.length, 5);
  assert.equal(report.questions[loan].length, 2);
  assert.match(run(0, "review", root, "desk.ts"), /testOffer/);
  run(2, "review", root, "../a.ts");
});

test("technical review, skipped maintenance, explicit consent and closeout use separate evidence", t => {
  const root = fixture(t);
  const status = code => JSON.parse(run(code, "verify", root, "--mode", "strict", "--json"));
  const source = path.join(root, "lending.mjs");
  const initial = status(1).rules[0];
  const args = ["record", root, "baseline", loan, "add", "--revision", "fixture-A", "--reason", "synthetic",
    "--check", "four outcomes", "--check", "test parameters", "--bind", initial.review_key,
    ...["A.json", "desk.ts", "lending.mjs", "lending.test.mjs"].flatMap(name => ["--file", name])];
  assert.equal(JSON.parse(run(0, ...args)).entry.binding.key, initial.review_key);
  run(2, ...args);
  assert.equal(status(0).rules[0].business.status, "pending");
  const owner = ["confirm", root, loan, "--owner", "fictional", "--evidence", "fixture A", "--accept"];
  run(2, ...owner, "stale");
  assert.equal(JSON.parse(run(0, ...owner, initial.business.behavior)).status, "confirmed");
  assert.equal(JSON.parse(run(0, "snapshot", root, "first")).action, "created");
  const baseline = run(0, "export", root);
  fs.writeFileSync(source, read(source).replace("= 30", "= 45"));
  const changes = status(1).rules[0].changes;
  assert.deepEqual(changes.map(c => [c.kind, c.symbol]), [["link_changed", "PREMIUM_DAYS"]]);
  assert.equal(JSON.parse(run(0, "snapshot", root, "first")).action, "coverage_updated");
  fs.copyFileSync(path.join(examples, "library/B.json"), path.join(root, "A.json"));
  assert.equal(status(1).rules[0].business.status, "reconfirmation_required");
  const preview = JSON.parse(run(0, "diff", root, "--preview", "--before", "first", "--after", "working", "--json"));
  assert.equal(preview.rules[0].report.counts.changed, 1);
  assert.equal(JSON.parse(run(0, "export", root)).versions.length, 1);
  run(2, "snapshot", root, "first");
  run(0, "snapshot", root, "second");
  assert.equal(JSON.parse(run(0, "changes", root)).length, 1);
  fs.unlinkSync(source);
  const exported = run(0, "export", root);
  assert.deepEqual(JSON.parse(exported).versions[0], JSON.parse(baseline).versions[0]);
  assert.doesNotMatch(exported, /fictional|fixture-A|lending\.mjs|Desk\.offer/);
  const bundle = path.join(root, "bundle.json");
  fs.writeFileSync(bundle, exported);
  assert.equal(run(0, "diff", bundle, "--json"), run(0, "diff", root, "--json"));
  assert.match(run(0, "history", bundle), /second/);
  run(2, "history", bundle, "--preview");
  assert.equal(status(2).status, "invalid");
  assert.equal(JSON.parse(run(0, "verify", root, "--json")).status, "invalid");
});

test("external files, malformed documents and competing writers fail closed", t => {
  const root = fixture(t);
  const config = path.join(root, ".chartmaker/project.json");
  const original = read(config);
  const invalid = () => assert.equal(JSON.parse(run(2, "verify", root, "--json", "--mode", "strict")).status, "invalid");
  fs.writeFileSync(config, original.replace('"schema":', '"schema": 2, "schema":'));
  invalid();
  fs.writeFileSync(config, original);
  const lock = path.join(root, ".chartmaker/.node-write.lock");
  fs.mkdirSync(lock);
  assert.match(run(2, "snapshot", root, "first"), /写入锁/);
  assert(fs.existsSync(lock));
  fs.rmdirSync(lock);
  const source = path.join(root, "lending.mjs");
  fs.unlinkSync(source);
  fs.symlinkSync(path.join(sample, "lending.mjs"), source);
  invalid();
  fs.unlinkSync(source);
  fs.writeFileSync(source, Buffer.from([0xff]));
  invalid();
  fs.copyFileSync(path.join(sample, "lending.mjs"), source);
  const elsewhere = path.join(root, "other");
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(root, ".chartmaker/changes"));
  invalid();
  run(2, "record", root, "x", loan, "modify", "--revision", "v1", "--reason", "test", "--file", "A.json", "--check", "x");
  assert.deepEqual(fs.readdirSync(elsewhere), []);
});
