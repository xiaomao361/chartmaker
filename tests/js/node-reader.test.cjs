"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const {once} = require("node:events");
const fs = require("node:fs");
const {createServer} = require("node:http");
const {join} = require("node:path");
const {JSDOM} = require("jsdom");

const repo = process.env.CHARTMAKER_ROOT;
const preview = process.env.PREVIEW === "1";
const root = process.env.TEST_LIBRARY;
assert.ok(root && root.startsWith(join(__dirname, "library-")), "Run via npm test -w @xiaomao361/chartmaker-node");
const directory = join(root, ".chartmaker");
const history = join(directory, "history.json");
const library = fs.readFileSync(join(repo, "examples/streamlit_host/library.json"));

async function start(t, loader) {
  const {nativeHandler} = await import("./host.mjs");
  const handler = nativeHandler(root, true, loader);
  const principal = {readRules: true, previewRules: true};
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    req.principal = principal;
    return handler(req, res);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = "http://127.0.0.1:" + server.address().port + "/rules/";
  return {base, principal, requests, get: route => fetch(base + route)};
}

if (!preview) test("installed production reader boots from history alone and evaluates A/B/C offline", async t => {
  fs.mkdirSync(directory, {recursive: true});
  fs.writeFileSync(history, library);
  const {base, get, requests} = await start(t);
  const {window} = new JSDOM(await (await get("")).text(), {url: base, runScripts: "outside-only"});
  t.after(() => window.close());
  const document = window.document;
  window.fetch = (url, options) => {
    assert.equal(options.mode, "same-origin");
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.cache, "no-store");
    assert.equal(options.redirect, "error");
    assert.equal(url, "./data");
    return fetch(new URL(url, base), options);
  };
  for (const script of document.scripts) {
    assert.ok(script.src.startsWith(base));
    await window.eval(await (await fetch(script.src)).text());
  }
  assert.deepEqual(requests, ["/rules/", "/rules/engine.js", "/rules/reader.js", "/rules/boot.js", "/rules/data"]);
  assert.doesNotMatch(document.body.textContent, /工作区预览/);
  const nav = name => [...document.querySelectorAll("nav button")].find(b => b.textContent === name).click();
  function select(name, index) {
    const field = document.querySelector('[aria-label="' + name + '"]');
    assert.ok(field, name);
    field.selectedIndex = index;
    field.dispatchEvent(new window.Event("change", {bubbles: true}));
  }
  for (const [version, answer] of [[0, /拒绝.*不适用/], [2, /允许.*30 天/]]) {
    select("阅读版本", version);
    nav("条件试算");
    select("馆藏", 1);
    select("会员", 1);
    assert.match(document.querySelector(".cm-answer").textContent, answer);
  }
  nav("版本比较");
  const text = () => document.querySelector(".cm-main").textContent;
  assert.match(text(), /B → C.*结果改变 2 组/s);
  select("比较起点", 0);
  assert.match(text(), /A → C.*结果改变 1 组/s);
  assert.equal(requests.length, 5);
  assert.equal((await get("workspace")).status, 404);
  assert.deepEqual(fs.readdirSync(directory), ["history.json"]);
  assert.deepEqual(fs.readFileSync(history), library);
  assert.ok(!Object.keys(require.cache).some(name => /node_modules\/(@xiaomao361\/chartmaker-cli|typescript)\//.test(name)));
});

if (preview) test("optional CLI worker is lazy, read-only, separately authorized and retryable", async t => {
  fs.cpSync(join(repo, "examples/node_library"), root, {recursive: true});
  fs.writeFileSync(history, library);
  const {loadWorkspace} = require("@xiaomao361/chartmaker-cli/workspace.cjs");
  let loads = 0;
  const {get, principal} = await start(t, async dir => {
    loads++;
    assert.equal(dir, root);
    return loadWorkspace(dir);
  });
  const data = await (await get("data")).json();
  assert.deepEqual(data, {protocol: 1, developer: true, bundle: JSON.parse(library)});
  principal.previewRules = false;
  assert.equal((await (await get("data")).json()).developer, false);
  assert.equal((await get("workspace")).status, 404);
  principal.readRules = false;
  principal.previewRules = true;
  assert.equal((await get("workspace")).status, 404);
  assert.equal(loads, 0);
  principal.readRules = true;
  const source = join(root, "lending.mjs");
  const original = fs.readFileSync(source);
  fs.writeFileSync(source, "const PRIVATE_SENTINEL = ;");
  const failed = await get("workspace");
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), {detail: "Chartmaker unavailable"});
  fs.writeFileSync(source, original);
  const response = await get("workspace");
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.snapshot.id, "working");
  assert.deepEqual(result.review, {
    status: "needs_review", pending: [{rule: "library.loan.duration", changes: 6}], gaps: 4,
  });
  assert.equal(loads, 2);
  assert.doesNotMatch(JSON.stringify(result), /review_key|@chartmaker:|PREMIUM_DAYS|lending\.test\.mjs/);
  assert.deepEqual(fs.readdirSync(directory).sort(), ["history.json", "project.json"]);
  assert.deepEqual(fs.readFileSync(history), library);
  const path = join(directory, "project.json");
  const project = JSON.parse(fs.readFileSync(path));
  const portable = {...project, sources: [], external: []};
  fs.writeFileSync(path, JSON.stringify({...portable, rules: [], modules: [project.modules[0]]}));
  assert.equal((await get("workspace")).status, 503);
  assert.deepEqual(await (await get("data")).json(), data);
  if (process.env.INTEROP === "1") {
    // Cross-language comparison uses the same project without language-specific links.
    fs.writeFileSync(path, JSON.stringify(portable));
    const workspace = await get("workspace");
    assert.equal(workspace.status, 200);
    fs.writeFileSync(join(root, "responses.json"), JSON.stringify([data, await workspace.json()]));
  }
});
