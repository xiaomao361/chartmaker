"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {scanLinks, validateSymbol, isSource} = require("./node_modules/@xiaomao361/chartmaker-cli/src/links.cjs");

const rule = "library.loan.duration";
const other = "library.loan.eligibility";
const catalog = {[rule]: {}, [other]: {}};
const marker = (role = "implementation", id = rule) => "// @chartmaker: " + id + " role=" + role;

function scan(files, sources = Object.keys(files), external = []) {
  return scanLinks(sources, external, catalog, path => {
    assert.ok(Object.hasOwn(files, path), "missing " + path);
    return files[path];
  });
}

function ref(path, symbol, role = "implementation", id = rule) {
  return {rule: id, role, path, symbol};
}

function sourceDigest(source, path = "src/loan.js", symbol = "choose") {
  const [link] = scan({[path]: source}, [], [ref(path, symbol)]);
  assert.match(link.digest, /^[0-9a-f]{64}$/);
  return link.digest;
}

test("seven supported extensions parse without executing project code", () => {
  for (const suffix of ["js", "mjs", "cjs", "ts", "mts", "cts", "tsx"]) {
    const path = "src/loan." + suffix;
    const source = [
      'throw new Error("this file must never be executed");',
      marker("parameter"), "const DAYS = 30;",
      marker(), "function choose(value) { return value ? DAYS : 14; }",
      marker("test"), "const sample = () => choose(true) === 30;",
      'require("node:test").test("sample", sample);',
    ].join("\n");
    assert.equal(isSource(path), true);
    const links = scan({[path]: source});
    assert.deepEqual(links.map(({digest, ...link}) => link), [
      {...ref(path, "DAYS", "parameter"), line: 3, origin: "marker"},
      {...ref(path, "choose"), line: 5, origin: "marker"},
      {...ref(path, "sample", "test"), line: 7, origin: "marker"},
    ]);
    assert.ok(links.every(link => /^[0-9a-f]{64}$/.test(link.digest)));
  }
  assert.throws(() => scan({"bad.js": marker() + "\nconst typed: number = 1;"}), /无法解析/);
  for (const path of ["x.py", "x.jsx", "x.JS", "x"]) {
    assert.equal(isSource(path), false);
    assert.throws(() => scan({[path]: ""}), /仅支持/);
  }
});

test("stacked markers, decorators, lexical names, Unicode and default parameters", () => {
  const path = "src/loan.ts";
  const source = [
    marker("parameter"), "export const DAYS: number = 30",
    marker(), marker("implementation", other),
    "export async function $choose(",
    "  " + marker("parameter"),
    "  days: number = DAYS,",
    ") {",
    "  class Loan {",
    "    " + marker("test"),
    "    @unknown()",
    "    static async 验证() { throw new Error(); }",
    "  }",
    "  return days;",
    "}",
  ].join("\n");
  const links = scan({[path]: source}).map(({digest, ...link}) => link);
  assert.deepEqual(links, [
    {...ref(path, "DAYS", "parameter"), line: 2, origin: "marker"},
    {...ref(path, "$choose"), line: 5, origin: "marker"},
    {...ref(path, "$choose", "implementation", other), line: 5, origin: "marker"},
    {...ref(path, "$choose.days", "parameter"), line: 7, origin: "marker"},
    {...ref(path, "$choose.Loan.验证", "test"), line: 12, origin: "marker"},
  ]);
  for (const name of ["$choose", "_$x.验证", "𐐀.名"]) assert.doesNotThrow(() => validateSymbol(name));
  for (const name of ["", "guess()", "Class.method-name", "9a", ".a", "a..b", "a.", "a b", "a\n", null]) {
    assert.throws(() => validateSymbol(name), /无效/);
  }
});

test("only explicit scans discover markers, and actual comment tokens are required", () => {
  const path = "src/legacy.mts";
  const source = [
    '// @chartmaker: unknown',
    'function ignored() {}',
    'const text = "// @chartmaker: unknown";',
    'const re = /\\/\\/ @chartmaker: unknown/;',
    'const tpl = `// @chartmaker: unknown',
    '${"// @chartmaker: unknown"}',
    '// @chartmaker: unknown`;',
    '/*',
    '// @chartmaker: unknown',
    '*/',
    'const Loan = class {',
    '  choose() { return 14; }',
    '};',
  ].join("\n");
  assert.deepEqual(scan({[path]: source}, [], [ref(path, "Loan.choose")]).map(({digest, ...link}) => link),
    [{...ref(path, "Loan.choose"), line: 12, origin: "external"}]);
  const withoutUnknownMarker = source.split("\n").slice(1).join("\n");
  assert.deepEqual(scan({[path]: withoutUnknownMarker}), []);
  assert.throws(() => scan({[path]: source}), /未定义规则/);
});

test("initialized class fields, constructors and unambiguous accessors can be linked", () => {
  const path = "loan.ts";
  const source = [
    "class Loan {",
    "  " + marker("parameter"),
    "  static DAYS = 14;",
    "  " + marker(),
    "  constructor() { this.days = Loan.DAYS; }",
    "  " + marker(),
    "  get duration() { return this.days; }",
    "}",
  ].join("\n");
  assert.deepEqual(scan({[path]: source}).map(link => link.symbol), ["Loan.DAYS", "Loan.constructor", "Loan.duration"]);
  assert.throws(() => scan({[path]: source.replace("\n}", "\n  set duration(value) { this.days = value; }\n}")}), /歧义/);
});

test("invalid, detached, duplicate or ambiguous markers fail closed", () => {
  const path = "src/loan.ts";
  const bad = [
    "// @chartmaker: unknown\nfunction f() {}",
    "// @chartmaker: " + rule + " role=unknown\nfunction f() {}",
    "// @chartmaker: " + rule + " tail\nfunction f() {}",
    "// @chartmaker " + rule + "\nfunction f() {}",
    "const x = 1; " + marker() + "\nfunction f() {}",
    marker() + "\n\nfunction f() {}",
    marker() + "\n  function f() {}",
    marker() + "\nclass C {}",
    marker() + "\nconst x = 1, y = 2;",
    marker() + "\nconst x = 1, {y} = object;",
    marker() + "\nconst {x} = object;",
    marker() + "\nlet x;",
    marker() + "\nrequire('node:test').test('sample', () => true);",
    marker() + "\n",
    "function invalid( {",
    marker() + "\n" + marker() + "\nfunction f() {}",
    marker() + "\nfunction f() {}\nfunction f() {}",
    marker() + "\nfunction f(a: number): number;\nfunction f(a: number) { return a; }",
    "class Loan {\n  " + marker() + "\n  choose() {}\n}\nclass Loan {}",
    "class Loan {\n  " + marker() + "\n  choose() {}\n  static choose() {}\n}",
    "class Loan {\n  " + marker() + "\n  choose() {}\n  ['choose']() {}\n}",
  ];
  for (const source of bad) assert.throws(() => scan({[path]: source}), undefined, source);
});

test("external links are validated, cached and cannot duplicate a marker", () => {
  const path = "main.js";
  const files = {[path]: marker() + "\nconst choose = () => 14;"};
  const valid = ref(path, "choose");
  for (const [sources, external] of [
    [[path, path], []], [[path], [valid]], [[], [valid, valid]], [[], [{...valid, role: "bad"}]],
    [[], [{...valid, rule: "missing"}]], [[], [{...valid, symbol: "missing"}]],
    [[], [{...valid, symbol: "choose()"}]], [[], [{...valid, extra: true}]],
    [[], [{...valid, path: "missing.js"}]],
  ]) assert.throws(() => scan(files, sources, external));
  let reads = 0;
  const links = scanLinks([], [valid, {...valid, rule: other}], catalog, name => {
    reads++;
    return files[name];
  });
  assert.equal(reads, 1);
  assert.equal(links.length, 2);
  assert.equal(links[0].digest, links[1].digest);
});

test("fingerprints ignore formatting, comments and line movement but detect syntax change", () => {
  const before = `const choose = (value) => {
    const x = [1, 2,];
    return value >= 12 ? "yes" : 'no';
  };`;
  const formatted = `
    // comment
    const choose = value=>{
      const x = [ 1 , 2 ]
      return value >= 12 ? 'yes' : "no"
    }`;
  assert.equal(sourceDigest(before), sourceDigest(formatted));
  assert.notEqual(sourceDigest(before), sourceDigest(before.replace(">=", ">")));
  assert.notEqual(sourceDigest(before), sourceDigest(before.replace("12", "13")));
  assert.notEqual(sourceDigest(before), sourceDigest(before.replace("const choose", "let choose")));
  assert.notEqual(sourceDigest(before), sourceDigest(before, "src/loan.ts"));
  assert.equal(sourceDigest("const choose = 14, unrelated = 1"), sourceDigest("const choose = 14, unrelated = 2"));
  assert.equal(sourceDigest(`const choose = "It's OK";`), sourceDigest(`const choose = 'It\\'s OK';`));
});

test("fingerprints distinguish operators, binding kinds, ASI, array holes and for headers", () => {
  for (const [before, after] of [
    ["return a + b;", "return a - b;"],
    ["return ++a;", "return --a;"],
    ["return a++;", "return ++a;"],
    ["return a?.b;", "return a.b;"],
    ["const a = 1;", "let a = 1;"],
    ["let a = 1;", "var a = 1;"],
    ["return\n1;", "return 1;"],
    ["return [1,,];", "return [1,];"],
    ["for (;a;b) {}", "for (a;;b) {}"],
    ["'use strict';", "'use\\x20strict';"],
    ["return tag`a\\n`;", "return tag`a\n`;"],
    ["return /a/g;", "return /a/i;"],
  ]) {
    assert.notEqual(sourceDigest("function choose() {" + before + "}"),
      sourceDigest("function choose() {" + after + "}"), before + " vs " + after);
  }
});
