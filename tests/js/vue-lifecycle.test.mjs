// Installed Vue 3 package, offline DOM and synthetic same-origin responses.
import {after, test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {JSDOM} from "jsdom";

const {window} = new JSDOM("<!doctype html><body></body>", {url: "https://example.test/app/"});
const globals = ["window", "document", "location", "Node", "Element", "HTMLElement", "SVGElement"];
const previous = new Map(globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
for (const name of globals) {
  Object.defineProperty(globalThis, name, {configurable: true, writable: true,
    value: name === "window" ? window : window[name]});
}
after(() => {
  window.close();
  for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

const originalReaderGlobals = [globalThis, window].map(object =>
  ["Chartmaker", "ChartmakerEngine"].map(name => Object.getOwnPropertyDescriptor(object, name)));
// Vue's runtime-dom captures document when first imported.
const {createApp, h, KeepAlive, reactive, nextTick} = await import("vue");
const {ChartmakerReader} = await import("@xiaomao361/chartmaker-vue");

const library = JSON.parse(readFileSync(join(process.env.CHARTMAKER_ROOT,
  "examples/streamlit_host/library.json"), "utf8"));
const present = "合成登记项目甲";
const next = "合成登记项目乙";
const stale = "迟到的合成项目";
const workspaceName = "合成开发工作区";
const secret = "synthetic-private-error-detail";

function payload(name = present, developer = false) {
  const bundle = structuredClone(library);
  for (const version of bundle.versions) version.project.name = name;
  return {protocol: 1, developer, bundle};
}

function workspace(name = workspaceName) {
  const snapshot = structuredClone(library.versions.at(-1));
  snapshot.id = "working";
  snapshot.project.name = name;
  return {snapshot, review: {status: "passed", pending: [], gaps: 0}};
}

async function settle() {
  await nextTick();
  await new Promise(resolve => setImmediate(resolve));
  await nextTick();
}

async function waitForTitle(view, expected) {
  // The first successful response also imports the installed reader module.
  for (let attempt = 0; attempt < 100; attempt++) {
    await settle();
    if (view.title() === expected) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(view.title(), expected);
}

function mockFetch(t) {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = (input, options = {}) => new Promise((resolve, reject) => {
    requests.push({input, options, resolve, reject});
  });
  t.after(() => { globalThis.fetch = original; });

  function request(path) {
    const item = requests.shift();
    assert.ok(item, `Expected fetch to ${path}`);
    const url = new URL(item.input, window.location.href);
    assert.equal(url.href, new URL(path, window.location.href).href);
    assert.equal(item.options.credentials, "same-origin");
    assert.equal(item.options.mode, "same-origin");
    assert.equal(item.options.cache, "no-store");
    assert.equal(item.options.redirect, "error");
    assert.equal(item.options.signal.aborted, false);
    return {
      signal: item.options.signal,
      respond(data) { item.resolve({ok: true, json: async () => data}); },
      fail(status = 404) { item.resolve({ok: false, status, json: async () => ({error: secret})}); },
      reject(error) { item.reject(error); }
    };
  }

  return {requests, request};
}

function host(t, props = {}) {
  const root = document.createElement("div");
  document.body.append(root);
  const state = reactive({...props});
  const app = createApp({render: () => h(ChartmakerReader, {...state})});
  app.mount(root);
  let mounted = true;
  function unmount() {
    if (!mounted) return;
    mounted = false;
    app.unmount();
  }
  t.after(() => {
    unmount();
    root.remove();
  });
  const title = () => root.querySelector(".cm-header h1")?.textContent;
  const button = label => [...root.querySelectorAll("button")].find(node => node.textContent.startsWith(label));
  const click = label => {
    const node = button(label);
    assert.ok(node, `Expected button '${label}'`);
    node.click();
  };
  const error = () => {
    const alert = root.querySelector('[role="alert"]');
    assert.ok(alert?.textContent.trim(), "Expected a visible error message");
    assert.ok(!root.textContent.includes(secret));
    assert.equal(title(), undefined);
  };
  const retry = () => {
    const node = root.querySelector("button");
    assert.ok(node, "Expected a retry button");
    node.click();
  };

  return {state, root, title, button, click, error, retry, unmount};
}

test("disabled by default; only a valid identity and enabled flag load data", async t => {
  const fetch = mockFetch(t);
  const view = host(t, {identityKey: "scope-one"});
  await settle();
  assert.equal(fetch.requests.length, 0);
  assert.equal(view.title(), undefined);
  view.state.identityKey = undefined;
  view.state.enabled = true;
  await settle();
  assert.equal(fetch.requests.length, 0);
  for (const identity of ["", "  ", null, NaN, Infinity]) {
    view.state.identityKey = identity;
    await settle();
    assert.equal(fetch.requests.length, 0);
    assert.equal(view.title(), undefined);
  }
  view.state.identityKey = 0;
  await settle();
  fetch.request("/rules/data").respond(payload());
  await waitForTitle(view, present);
  const nav = () => view.root.querySelector(".cm-reader.cm-embedded .cm-header .cm-top-nav");
  assert.ok(nav());
  assert.equal(view.root.querySelector(".cm-layout .cm-nav"), null);
  assert.deepEqual([...nav().querySelectorAll("button")].map(node => node.textContent),
    ["项目总览", "全部规则", "条件试算", "版本比较"]);
  assert.equal(nav().querySelector("[aria-current]").textContent, "项目总览");
  assert.ok(view.button("项目总览"));
  assert.ok(view.button("条件试算"));
  assert.ok(view.button("版本比较"));
  assert.equal(view.button("加载工作区预览"), undefined);
  assert.equal(view.root.querySelector(".cm-dev-nav"), null);

  view.click("全部规则");
  const moduleFilter = () => view.root.querySelector('select[aria-label="业务模块"]');
  const mainTitle = () => view.root.querySelector(".cm-main h2")?.textContent;
  assert.equal(mainTitle(), "全部规则");
  assert.equal(moduleFilter().selectedIndex, 0);
  moduleFilter().selectedIndex = 2;
  moduleFilter().dispatchEvent(new window.Event("change"));
  assert.equal(mainTitle(), "借阅");
  assert.equal(nav().querySelector("[aria-current]").textContent, "全部规则");
  view.root.querySelector(".cm-main button.cm-row").click();
  assert.equal(nav().querySelector("[aria-current]").textContent, "全部规则");
  view.click("← 返回规则目录");
  assert.equal(mainTitle(), "借阅");
  assert.equal(moduleFilter().selectedIndex, 2);
  view.click("全部规则");
  assert.equal(moduleFilter().selectedIndex, 0);

  view.state.enabled = false;
  await nextTick();
  assert.equal(view.title(), undefined);
  assert.ok(!view.root.textContent.includes(present));
  assert.equal(fetch.requests.length, 0);
});

test("identity and endpoint changes clear old data and ignore out-of-order replies", async t => {
  const fetch = mockFetch(t);
  const view = host(t, {identityKey: "scope-one", enabled: true});
  await settle();
  fetch.request("/rules/data").respond(payload());
  await settle();
  assert.equal(view.title(), present);
  view.state.identityKey = "scope-two";
  await nextTick();
  assert.equal(view.title(), undefined);
  assert.ok(!view.root.textContent.includes(present));
  await settle();
  const late = fetch.request("/rules/data");

  view.state.endpoint = "/team/rules/";
  await settle();
  assert.equal(late.signal.aborted, true);
  assert.equal(view.title(), undefined);
  fetch.request("/team/rules/data").respond(payload(next));
  await settle();
  assert.equal(view.title(), next);
  // The mock intentionally ignores AbortSignal.
  late.respond(payload(stale));
  await settle();
  assert.equal(view.title(), next);
  assert.ok(!view.root.textContent.includes(stale));
  view.state.identityKey = "scope-three";
  await settle();
  const disabled = fetch.request("/team/rules/data");
  view.state.enabled = false;
  await settle();
  assert.equal(disabled.signal.aborted, true);
  disabled.respond(payload(stale));
  await settle();
  assert.equal(view.title(), undefined);
  assert.ok(!view.root.textContent.includes(stale));
});

test("malformed or failed data reports a safe error and retry obtains fresh data", async t => {
  const fetch = mockFetch(t);
  const view = host(t, {identityKey: "scope-one", enabled: true});
  await settle();
  fetch.request("/rules/data").reject(new Error(secret));
  await settle();
  view.error();

  view.retry();
  await settle();
  fetch.request("/rules/data").fail(503);
  await settle();
  view.error();

  view.retry();
  await settle();
  fetch.request("/rules/data").respond({...payload(), protocol: 2});
  await settle();
  view.error();

  view.retry();
  await settle();
  const malformed = payload();
  malformed.bundle.versions.at(-1).rules = {[secret]: {}};
  fetch.request("/rules/data").respond(malformed);
  await settle();
  view.error();

  view.retry();
  await settle();
  fetch.request("/rules/data").respond({...payload(present, true), workspace: workspace()});
  await settle();
  assert.ok(!view.root.textContent.includes(workspaceName));
  view.error();

  view.retry();
  await settle();
  fetch.request("/rules/data").respond(payload());
  await settle();
  assert.equal(view.title(), present);
  assert.equal(view.root.querySelector('[role="alert"]'), null);
  assert.equal(fetch.requests.length, 0);
});

test("invalid endpoints cannot make network requests or retain the previous reader", async t => {
  const fetch = mockFetch(t);
  const view = host(t, {identityKey: "scope-one", enabled: true});
  await settle();
  fetch.request("/rules/data").respond(payload());
  await settle();
  assert.equal(view.title(), present);
  for (const endpoint of ["https://other.test/rules/", "//other.test/rules/",
    "https://user:password@example.test/rules/"]) {
    view.state.endpoint = endpoint;
    await settle();
    assert.equal(fetch.requests.length, 0);
    assert.ok(!view.root.textContent.includes(present));
    assert.ok(!view.root.textContent.includes("password"));
    view.error();
  }
  view.state.endpoint = "/rules/";
  await settle();
  fetch.request("/rules/data").respond(payload());
  await settle();
  assert.equal(view.title(), present);
});

test("workspace needs a fresh authorized request, can retry and cannot cross a scope change", async t => {
  const fetch = mockFetch(t);
  const view = host(t, {identityKey: "developer-one", enabled: true, endpoint: "/rules/"});
  await settle();
  fetch.request("/rules/data").respond(payload(present, true));
  await settle();
  assert.equal(view.title(), present);
  assert.ok(view.root.querySelector(".cm-dev-nav"));
  view.click("模拟改动");
  assert.equal(view.root.querySelector(".cm-main h2")?.textContent, "模拟改动");
  assert.equal(view.root.querySelector(".cm-dev-nav [aria-current]")?.textContent, "模拟改动");
  assert.equal(fetch.requests.length, 0);
  view.click("加载工作区预览");
  await settle();
  fetch.request("/rules/workspace").fail(404);
  await settle();
  assert.equal(view.title(), present);
  assert.ok(!view.root.textContent.includes(secret));
  view.click("工作区不可用，重试");
  await settle();
  const late = fetch.request("/rules/workspace");

  view.state.identityKey = "reader-two";
  await settle();
  assert.equal(late.signal.aborted, true);
  assert.equal(view.title(), undefined);
  fetch.request("/rules/data").respond(payload(next));
  await settle();
  late.respond(workspace(stale));
  await settle();
  assert.equal(view.title(), next);
  assert.ok(!view.root.textContent.includes(stale));
  assert.equal(view.button("加载工作区预览"), undefined);

  view.state.identityKey = "developer-three";
  await settle();
  fetch.request("/rules/data").respond(payload(present, true));
  await settle();
  view.click("加载工作区预览");
  await settle();
  fetch.request("/rules/workspace").respond(workspace());
  await settle();
  assert.equal(view.title(), workspaceName);
  assert.equal(view.button("加载工作区预览"), undefined);
  assert.match(view.root.querySelector(".cm-main").textContent, /工作区预览/);
  assert.equal(fetch.requests.length, 0);
});

test("unmount aborts pending data and workspace, without disturbing another installed reader", async t => {
  const fetch = mockFetch(t);
  const one = host(t, {identityKey: "scope-one", enabled: true});
  const two = host(t, {identityKey: "scope-two", enabled: true, endpoint: "/second/"});
  await settle();
  fetch.request("/rules/data").respond(payload(present, true));
  fetch.request("/second/data").respond(payload(next));
  await settle();
  assert.equal(one.title(), present);
  assert.equal(two.title(), next);
  one.click("加载工作区预览");
  await settle();
  const preview = fetch.request("/rules/workspace");
  one.unmount();
  assert.equal(preview.signal.aborted, true);
  preview.respond(workspace(stale));
  await settle();
  assert.equal(one.root.childElementCount, 0);
  assert.equal(two.title(), next);

  const three = host(t, {identityKey: "scope-three", enabled: true, endpoint: "/third/"});
  await settle();
  const pending = fetch.request("/third/data");
  three.unmount();
  assert.equal(pending.signal.aborted, true);
  pending.respond(payload(stale));
  await settle();
  assert.equal(three.root.childElementCount, 0);
  assert.equal(two.title(), next);
  two.click("条件试算");
  assert.ok(two.root.querySelector(".cm-trial"));
  assert.deepEqual([globalThis, window].map(object =>
    ["Chartmaker", "ChartmakerEngine"].map(name => Object.getOwnPropertyDescriptor(object, name))),
  originalReaderGlobals);
});

test("KeepAlive deactivation clears cached readers and reactivation reloads authorization", async t => {
  const fetch = mockFetch(t);
  const root = document.createElement("div");
  document.body.append(root);
  const state = reactive({visible: true, identityKey: "scope-one"});
  const app = createApp({render: () => h(KeepAlive, null, {
    default: () => state.visible ? h(ChartmakerReader, {
      enabled: true, identityKey: state.identityKey,
    }) : null,
  })});
  app.mount(root);
  t.after(() => { app.unmount(); root.remove(); });

  await settle();
  const pending = fetch.request("/rules/data");
  state.visible = false;
  await settle();
  assert.equal(pending.signal.aborted, true);
  pending.respond(payload(stale));
  await settle();
  assert.equal(root.querySelector(".cm-reader"), null);

  state.identityKey = "scope-two";
  state.visible = true;
  await settle();
  fetch.request("/rules/data").respond(payload(present, true));
  await settle();
  assert.equal(root.querySelector(".cm-header h1")?.textContent, present);
  const cached = root.querySelector(".cm-reader");
  const button = [...cached.querySelectorAll("nav button")].find(node => node.textContent === "加载工作区预览");
  assert.ok(button);
  button.click();
  await settle();
  const preview = fetch.request("/rules/workspace");
  state.visible = false;
  await settle();
  assert.equal(preview.signal.aborted, true);
  assert.equal(cached.parentNode, null);
  preview.respond(workspace(stale));
  await settle();

  state.visible = true;
  await settle();
  assert.equal(root.querySelector(".cm-reader"), null);
  fetch.request("/rules/data").respond(payload(next));
  await settle();
  assert.equal(root.querySelector(".cm-header h1")?.textContent, next);
  assert.ok(!root.textContent.includes(stale));
  assert.equal(fetch.requests.length, 0);
});
