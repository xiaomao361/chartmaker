"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {spawnSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {scanLinks} = require("@xiaomao361/chartmaker-cli/src/links.cjs");

const rule = "library.loan.duration";
const marker = "// @chartmaker: " + rule;
const tsx = "BorrowButton.tsx";
const vue = "LoanDesk.vue";
const reference = (path, symbol) => ({rule, role: "implementation", path, symbol});
const scan = (file, source, external = [], gaps = []) => scanLinks([file], external, {[rule]: {}}, () => source, gaps);

function fingerprint(source, file = tsx, symbol = "render") {
  const [link] = scanLinks([], [reference(file, symbol)], {[rule]: {}}, () => source);
  assert.match(link.digest, /^[a-f0-9]{64}$/);
  return link.digest;
}

test("TSX links resolve named functions and components without loading imports or executing source", () => {
  const source = [
    'import {Component} from "missing-runtime";',
    'throw new Error("source must never run");',
    marker,
    'export const BorrowButton = (allowed: boolean) => (',
    '  <>',
    '    <Component title="// @chartmaker: missing" disabled={!allowed} />',
    '    <p>',
    '      // @chartmaker: unknown',
    '    </p>',
    '    {/* // @chartmaker: unknown */}',
    '  </>',
    ');',
    'class Desk {',
    '  render() { return <BorrowButton allowed={true} />; }',
    '}',
  ].join("\n");
  const links = scan(tsx, source, [reference(tsx, "Desk.render")]);
  assert.deepEqual(links.map(({digest, ...row}) => row), [
    {...reference(tsx, "BorrowButton"), origin: "marker", line: 4},
    {...reference(tsx, "Desk.render"), origin: "external", line: 14},
  ]);
  assert.ok(links.every(link => /^[a-f0-9]{64}$/.test(link.digest)));
});

test("TSX formatting, wrapped text and empty comment/indentation children retain the fingerprint", () => {
  const original = `const render = (allowed: boolean) => <><button disabled={!allowed} onClick={submit} title="Borrow &amp; renew">Borrow books</button><p>{allowed ? 'yes' : 'no'}</p></>;`;
  const formatted = `
    // prose
    const render=(allowed: boolean)=>
      <>
        {/* comment */}
        <button
          disabled={ !allowed }
          onClick={submit /* note */}
          title='Borrow &amp; renew'
        >
          Borrow
          books
        </button>
        <p>{ allowed ? "yes" : "no" }</p>
      </>`;
  assert.equal(fingerprint(original), fingerprint(formatted));
  assert.equal(fingerprint(formatted), fingerprint(formatted.replaceAll("\n", "\r\n")));
  assert.equal(fingerprint("const render = <p></p>"), fingerprint("const render = <p>\n  {/* comment */}\n</p>"));
});

test("TSX fingerprints preserve display text, significant spaces, entities and ordered JSX syntax", () => {
  const digest = expression => fingerprint("const render = " + expression);
  for (const [original, change] of [
    ["<p>Borrow books</p>", "<p>Return books</p>"],
    ["<p>Borrow books</p>", "<p>Borrow  books</p>"],
    ["<p>Borrow</p>", "<p> Borrow</p>"],
    ["<p>Borrow</p>", "<p>Borrow </p>"],
    ["<><b/> <b/></>", "<><b/><b/></>"],
    ['<><b/>{" "}<b/></>', "<><b/><b/></>"],
    ["<p>Borrow\tbooks</p>", "<p>Borrow books</p>"],
    ["<p>Borrow&#32;books</p>", "<p>Borrow&#160;books</p>"],
    ["<p>Borrow\n&#32;\nbooks</p>", "<p>Borrow &#32; books</p>"],
    ["<p>Borrow\n\u00a0books</p>", "<p>Borrow \u00a0books</p>"],
    ["<p>Borrow &amp; renew</p>", "<p>Borrow &gt; renew</p>"],
    ['<button title="\\n"/>', '<button title="\n"/>'],
    ['<button title="Borrow"/>', '<button title="Return"/>'],
    ["<button disabled={!allowed}/>", "<button disabled={allowed}/>"],
    ["<button onClick={submit}/>", "<button onClick={cancel}/>"],
    ["<button {...props} disabled={blocked}/>", "<button disabled={blocked} {...props}/>"],
    ["<Panel/>", "<OtherPanel/>"],
    ["<><Panel/><Notice/></>", "<><Notice/><Panel/></>"],
    ["<List>{items.map(item => <Row item={item}/>)}</List>",
      "<List>{items.filter(item => <Row item={item}/>)}</List>"],
    ["<Panel<string>/>", "<Panel<number>/>"],
  ]) {
    assert.notEqual(digest(original), digest(change), original + " vs " + change);
  }
});

test("invalid TSX syntax, actual detached markers and unsupported script languages fail closed", () => {
  assert.throws(() => scan(tsx, marker + "\nconst render = <div></span>"), /BorrowButton\.tsx:2.*无法解析/);
  assert.throws(() => scan(tsx, "const render = <div>{\n" + marker + "\n}</div>"), /标记后缺少/);
  assert.throws(() => scan("bad.ts", marker + "\nconst render = <div/>"), /无法解析/);
  assert.throws(() => scan("bad.vue", '<script lang="jsx">const render = <div/></script>'), /lang=jsx/);
  assert.throws(() => scan("bad.vue", '<script lang="tsx">const render = <div></span></script>'), /无法解析/);
  assert.throws(() => scan("bad.vue", '<script lang="ts">export default {};</script>\n<script setup lang="tsx">const render = <div/></script>'),
    /lang 必须一致/);
  assert.throws(() => scan("bad.vue", '<script src="./render.tsx" lang="tsx"/>'), /外部 src/);
});

test("Vue TSX setup and Options API links retain SFC lines and combine existing template evidence", () => {
  const source = [
    '<script lang="tsx">',
    'export default {',
    '  methods: {',
    '    renderDesk() { return <button disabled={this.blocked}>Borrow books</button>; }',
    '  },',
    '};',
    '</script>',
    '<script setup lang="tsx">',
    marker,
    'const render = (allowed: boolean) => <button disabled={!allowed}>Borrow books</button>;',
    '</script>',
    '<template>',
    '  <button :disabled="!renderDesk()">Borrow</button>',
    '</template>',
  ].join("\n");
  const refs = [reference(vue, "methods.renderDesk")];
  function links(value) {
    const gaps = [];
    const rows = scan(vue, value, refs, gaps);
    assert.deepEqual(gaps, []);
    return rows;
  }
  const [method, setup] = links(source);
  assert.deepEqual([method.symbol, method.line, method.origin], ["methods.renderDesk", 4, "external"]);
  assert.deepEqual(method.template_conditions, [{directive: ":disabled", line: 13}]);
  assert.deepEqual([setup.symbol, setup.line, setup.origin], ["render", 10, "marker"]);
  const formatted = links(source.replaceAll(">Borrow books</button>", ">\n  Borrow\n  books\n</button>"));
  assert.deepEqual(formatted.map(link => link.digest), [method.digest, setup.digest]);
  const updated = links(source.replace("this.blocked", "!this.blocked"));
  assert.notEqual(updated[0].digest, method.digest);
  assert.equal(updated[1].digest, setup.digest);
  const changedTemplate = links(source.replace(":disabled=\"!renderDesk()", ":disabled=\"renderDesk()"));
  assert.notEqual(changedTemplate[0].digest, method.digest);
  assert.equal(changedTemplate[1].digest, setup.digest);
});

test("installed CLI records and replays a baseline for standalone and inline TSX", t => {
  const root = fs.mkdtempSync(path.resolve("tsx-host-"));
  t.after(() => fs.rmSync(root, {force: true, recursive: true}));
  const write = (name, source) => fs.writeFileSync(path.join(root, name), source);
  fs.mkdirSync(path.join(root, ".chartmaker"));
  fs.copyFileSync(path.join(process.env.CHARTMAKER_ROOT, "examples/library/A.json"), path.join(root, "A.json"));
  const manifest = {
    schema: 1, name: "图书馆", overview: "合成 JSX 界面", flow: ["借阅"],
    modules: [{id: "loan", name: "借阅", summary: "借阅判断", entrypoints: [tsx, vue]}],
    rules: ["A.json"], sources: [tsx, vue], external: [],
  };
  write(".chartmaker/project.json", JSON.stringify(manifest));
  const standalone = marker + '\nconst render = (blocked: boolean) => <button disabled={blocked}>Borrow books</button>;';
  const inline = '<script setup lang="tsx">\n' + standalone + '\n</script>';
  write(tsx, standalone);
  write(vue, inline);
  function run(code, ...args) {
    const result = spawnSync(path.resolve("node_modules/.bin/cm"), args, {encoding: "utf8", timeout: 15000});
    assert.equal(result.status, code, [args, result.error, result.stdout, result.stderr].join("\n"));
    return JSON.parse(result.stdout);
  }
  const strict = code => run(code, "verify", root, "--mode", "strict", "--json");
  const initial = strict(1);
  const key = initial.rules[0].review_key;
  const baseline = run(0, "record", root, "baseline", rule, "add", "--revision", "fixture-tsx",
    "--reason", "Synthetic TSX review", "--check", "Static JSX declaration",
    "--bind", key, ...["A.json", tsx, vue].flatMap(name => ["--file", name]));
  assert.ok(baseline.entry.binding.snapshot.links.some(link => link.path === tsx));
  const passed = strict(0);
  assert.equal(passed.rules[0].baseline, "baseline");
  write(tsx, standalone.replace(">Borrow books<", ">\n  Borrow books\n<"));
  assert.deepEqual(strict(0), passed);
  write(tsx, standalone.replace("disabled={blocked}", "disabled={!blocked}"));
  const changedExpression = strict(1);
  assert.deepEqual(changedExpression.rules[0].changes.map(row => [row.path, row.symbol, row.kind]),
    [[tsx, "render", "link_changed"]]);
  write(tsx, standalone);
  write(vue, inline.replace("Borrow books", "Return books"));
  const changedText = strict(1);
  assert.deepEqual(changedText.rules[0].changes.map(row => [row.path, row.symbol, row.kind]),
    [[vue, "render", "link_changed"]]);
  assert.deepEqual(changedText.rules[0].business, passed.rules[0].business);
  write(vue, inline);
  assert.deepEqual(strict(0), passed);
});
