// Exercise real local CLI commands, a compiled Vue button and a Node HTTP
// handler. Only this synthetic copy is edited. No owner approval is issued.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {test} from "node:test";
import {fileURLToPath} from "node:url";
import {evaluate, parseRule, validateBundle} from "@xiaomao361/chartmaker-core";
import {loadWorkspace} from "@xiaomao361/chartmaker-cli/workspace.cjs";

const base = fileURLToPath(new URL("../", import.meta.url));
const source = join(base, "examples/joint_library");
const ruleId = "library.loan.eligibility";
const button = "frontend/BorrowButton.vue";
const policy = "shared/policy.mjs";
const cli = join(base, "node_modules/@xiaomao361/chartmaker-cli/src/cli.cjs");
const privateNote = "PRIVATE_SYNTHETIC_P10_CHECK";
const {NODE_TEST_CONTEXT, ...env} = process.env;

function run(cwd, args, expected = 0) {
  const result = spawnSync(process.execPath, args, {cwd, env, encoding: "utf8", timeout: 30000});
  if (result.error) throw result.error;
  assert.equal(result.status, expected, [args[0], result.stdout, result.stderr].join("\n").slice(0, 2000));
  return result.stdout;
}

function checkPublic(data, links) {
  const wire = JSON.stringify(data);
  for (const token of [privateNote, "review_key", "review_links", "template_conditions", "binding",
    ".chartmaker", "entrypoints", ...links.map(link => link.path)]) {
    assert.ok(!wire.includes(token), "Unexpected development detail " + token);
  }
}

test("联合复核 · 同一规则的按钮、接口、参数和两侧测试", async t => {
  const build = join(base, "build");
  mkdirSync(build, {recursive: true});
  const root = mkdtempSync(join(build, "joint-library-"));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  for (const name of ["rule.json", "cases.json", ".chartmaker/project.json", button, policy,
    "backend/loan.mjs", "frontend/button.test.mjs", "backend/loan.test.mjs"]) {
    cpSync(join(source, name), join(root, name));
  }
  const read = file => readFileSync(join(root, file), "utf8");
  const write = (file, data) => writeFileSync(join(root, file), data);
  const cm = (action, ...args) => JSON.parse(run(root, [cli, action, ".", ...args]));
  const verify = code => {
    const result = JSON.parse(run(root, [cli, "verify", ".", "--mode", "strict", "--json"], code));
    assert.equal(result.status, code ? "needs_review" : "passed");
    assert.equal(result.rules.length, 1);
    assert.equal(result.rules[0].business.status, "pending");
    return result.rules[0];
  };
  const vectors = JSON.parse(read("cases.json"));
  assert.deepEqual(vectors.map(v => v.collection), ["regular", "reference", "archive"]);
  const tests = (version, faulty = false) => {
    const rule = parseRule(read("rule.json"));
    assert.equal(rule.version, version);
    for (const {collection, expected} of vectors) {
      assert.equal(evaluate(rule, {collection}).result.allowed, expected[version], collection);
    }
    const frontend = run(root, ["--test", "--test-reporter=tap", "frontend/button.test.mjs"], faulty ? 1 : 0);
    if (faulty) assert.match(frontend, /A: reference/);
    else assert.match(frontend, /# pass 1\b/);
    assert.match(run(root, ["--test", "--test-reporter=tap", "backend/loan.test.mjs"]), /# pass 1\b/);
  };
  const bind = (id, kind, row, paths) => {
    const saved = cm("record", id, ruleId, kind, "--revision", id, "--reason", privateNote,
      "--check", "三种馆藏逐项核对规则、Vue 按钮及 HTTP 接口", "--bind", row.review_key,
      ...paths.flatMap(path => ["--file", path]));
    assert.equal(saved.entry.binding.key, row.review_key);
    assert.equal(verify(0).baseline, id);
  };

  const {links} = cm("review", button, "--json");
  assert.deepEqual(links.map(link => [link.symbol, link.role]), [
    ["loanHandler", "implementation"], ["checkLoan", "test"], ["canBorrow", "implementation"],
    ["checkButton", "test"], ["allowArchive", "parameter"],
  ]);
  assert.ok(links.every(link => link.rule === ruleId));
  const initial = verify(1);
  tests("A");
  bind("baseline", "add", initial, ["rule.json", ...links.map(link => link.path)]);
  assert.equal(cm("snapshot", "A").action, "created");
  const baseline = cm("export");
  t.diagnostic("A 版 · 5 处关联，普通和归档馆藏允许外借，仅供阅览的图书禁止外借。");

  // A one-sided template mistake bypasses the disabled state for reference books.
  const original = read(button);
  write(button, original.replace(':disabled="!canBorrow"', ':disabled="!canBorrow && props.collection !== \'reference\'"'));
  const broken = verify(1);
  assert.deepEqual(broken.changes.map(c => [c.kind, c.path, c.symbol]), [["link_changed", button, "canBorrow"]]);
  assert.deepEqual(broken.review_links, links.filter(link => link.path !== button));
  const condition = broken.changes[0].template_conditions[0];
  assert.equal(condition.directive, ":disabled");
  assert.match(read(button).split("\n")[condition.line - 1], /:disabled/);
  const summary = run(root, [cli, "verify", ".", "--mode", "strict"], 1);
  assert.match(summary, /实际变更[\s\S]*canBorrow[\s\S]*其他待复核位置[\s\S]*loanHandler/);
  t.diagnostic(summary.slice(summary.indexOf("实际变更"), summary.indexOf("核对码")).trim());
  tests("A", true);
  const preview = await loadWorkspace(root);
  assert.deepEqual(preview.review.pending, [{rule: ruleId, changes: 1}]);
  assert.equal(preview.snapshot.states[ruleId].technical, "needs_review");
  checkPublic(preview, links);
  assert.deepEqual(cm("export"), baseline);
  t.diagnostic("遗漏演练 · Vue 错误放开阅览专用馆藏，接口仍拒绝。正式阅读包保持 A 版。");

  // Restore the guard and make the reference exclusion explicit in the named check.
  write(button, original.replace(/const canBorrow = .+;/, [
    "const canBorrow = computed(() => {",
    '  if (props.collection === "reference") return false;',
    '  return props.collection === "archive" ? allowArchive : props.collection === "regular";',
    "});",
  ].join("\n")));
  const repaired = verify(1);
  assert.notEqual(repaired.review_key, broken.review_key);
  assert.equal(repaired.changes[0].symbol, "canBorrow");
  const fixedLinks = cm("review", button, "--json").links;
  assert.equal(fixedLinks.find(link => link.path === button).template_conditions[0].line, condition.line + 3);
  tests("A");
  bind("repair", "no_change", repaired, [button]);
  assert.equal(cm("snapshot", "repair").action, "unchanged");
  assert.deepEqual(cm("export"), baseline);
  t.diagnostic("修复 · 两侧重新通过 3 组样例。行为未变化，不新增正式版本。");

  const rule = JSON.parse(read("rule.json"));
  rule.version = "B";
  rule.parameters.allowArchive.value = false;
  write("rule.json", JSON.stringify(rule));
  write(policy, read(policy).replace("allowArchive = true", "allowArchive = false"));
  const changed = verify(1);
  assert.deepEqual(changed.changes.map(item => item.path), ["rule.json", policy]);
  assert.deepEqual(changed.review_links, fixedLinks.filter(link => link.path !== policy));
  tests("B");
  bind("archive", "modify", changed, ["rule.json", policy]);
  assert.equal(cm("snapshot", "B").action, "created");
  const bundle = validateBundle(cm("export"));
  assert.deepEqual(bundle.versions.map(item => item.id), ["A", "B"]);
  assert.deepEqual(bundle.versions[0], baseline.versions[0]);
  checkPublic(bundle, links);
  const diff = cm("diff", "--before", "A", "--after", "B", "--json");
  const [{report}] = diff.rules;
  assert.equal(report.coverage, "complete");
  assert.equal(report.counts.unchanged, 2);
  assert.deepEqual(report.rows.filter(r => r.kind === "changed").map(r =>
    [r.inputs.collection, r.before.result.allowed, r.after.result.allowed]), [["archive", true, false]]);
  t.diagnostic("A → B · 仅归档馆藏由允许改为拒绝。另两组结果不变，业务确认仍待负责人处理。");
});
