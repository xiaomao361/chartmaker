// Compile a real Vite application, then run its emitted modules with the
// installed HTTP adapter on a private loopback port and a synthetic DOM.
import assert from "node:assert/strict";
import {test} from "node:test";
import {once} from "node:events";
import {createServer} from "node:http";
import {cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {JSDOM} from "jsdom";
import {build} from "vite";
import vue from "@vitejs/plugin-vue";
import {createChartmaker} from "@xiaomao361/chartmaker-node";

const title = "PRIVATE_LIBRARY_P9_3f06de";
const secret = "PRIVATE_BRANCH_P9_a18329";
const previewTitle = "PRIVATE_WORKSPACE_P9_ad1084";
const project = mkdtempSync(join(process.cwd(), "p9-project-"));
const host = join(project, "host");
cpSync(join(process.cwd(), "host"), host, {recursive: true});
const library = JSON.parse(readFileSync(join(process.env.CHARTMAKER_ROOT, "examples/streamlit_host/library.json")));
for (const version of library.versions) {
  version.project.name = title;
  version.rules["library.loan.duration"].notes.description = secret;
}
// Exercise a colocated checkout. Neither these inputs nor the private reader
// payload may appear in a frontend chunk or in its sourcesContent.
mkdirSync(join(host, ".chartmaker"));
writeFileSync(join(host, ".chartmaker/history.json"), JSON.stringify(library));
writeFileSync(join(host, "A.json"), JSON.stringify(library.versions[0].rules["library.loan.duration"]));
writeFileSync(join(host, ".chartmaker/project.json"), JSON.stringify({name: previewTitle}));

async function compile(enabled) {
  const outDir = join(project, enabled ? "on" : "off");
  await build({
    root: host, configFile: false, envFile: false, logLevel: "error",
    plugins: [vue()],
    define: {"import.meta.env.VITE_CHARTMAKER": JSON.stringify(String(enabled))},
    build: {
      outDir, sourcemap: true, cssCodeSplit: false, modulePreload: false,
      rollupOptions: {output: {entryFileNames: "app.mjs", chunkFileNames: "chunks/[name]-[hash].mjs"}},
    },
  });
  const files = readdirSync(outDir, {recursive: true}).filter(f => statSync(join(outDir, f)).isFile());
  assert.ok(files.includes("index.html") && files.includes("app.mjs.map"));
  assert.equal(files.some(f => f.startsWith("chunks/") && f.endsWith(".mjs")), enabled);
  assert.equal(files.some(f => f.endsWith(".css")), enabled);
  for (const file of files) {
    const content = readFileSync(join(outDir, file), "utf8");
    for (const marker of [title, secret, previewTitle, "library.loan.duration", ".chartmaker/history.json"]) {
      assert.ok(!content.includes(marker), "Leaked " + marker + " in " + file);
    }
    if (!enabled) {
      assert.doesNotMatch(content, /cm-reader|ChartmakerEngine|\.chartmaker\/|工作区预览/);
    }
  }
  return pathToFileURL(join(outDir, "app.mjs")).href;
}

test("Vite flags, chunks and source maps stay private; compiled Vue page uses host authorization", async t => {
  writeFileSync(join(host, "index.html"), '<div id="app"></div><script type="module" src="/main.mjs"></script>');
  writeFileSync(join(host, "main.mjs"), [
    'import {createApp, h, reactive} from "vue";',
    'import {RulesPage} from "./rules.mjs";',
    'const session = reactive({canRead: true, sessionRevision: 1});',
    'const app = createApp({render: () => RulesPage ? h(RulesPage, {...session}) : h("p", "Disabled")});',
    'app.mount("#app");',
    'globalThis.testHost = {app, session};',
  ].join("\n"));
  const off = await compile(false);
  const on = await compile(true);
  const requests = [];
  let allowed = false, developer = false;
  const reader = createChartmaker({
    enabled: true, root: host, authorize: () => allowed, developer: () => developer,
    loadWorkspace: () => {
      const snapshot = structuredClone(library.versions.at(-1));
      snapshot.id = "working";
      snapshot.project.name = previewTitle;
      return {snapshot, review: {status: "passed", pending: [], gaps: 0}};
    },
  });
  const server = createServer((req, res) => {
    requests.push(req.url);
    reader(req, res, () => res.writeHead(404).end());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const {window} = new JSDOM('<div id="app"></div>', {url: "http://127.0.0.1:" + server.address().port + "/app"});
  for (const key of ["window", "document", "location", "HTMLElement", "SVGElement", "Element", "Node", "MutationObserver"]) {
    globalThis[key] = window[key];
  }
  t.after(() => window.close());
  const text = () => document.body.textContent;
  const wait = async predicate => {
    for (let attempt = 0; attempt < 200; attempt++) {
      if (predicate()) return;
      await delay(10);
    }
    assert.fail("Timed out. DOM starts with " + text().slice(0, 150));
  };
  const click = (selector, name) => {
    const button = Array.from(document.querySelectorAll(selector)).find(node => node.textContent.startsWith(name));
    assert.ok(button, name);
    button.click();
  };
  await import(off);
  assert.equal(text(), "Disabled");
  assert.deepEqual(requests, []);
  globalThis.testHost.app.unmount();
  await import(on);
  const {app, session} = globalThis.testHost;
  await wait(() => document.querySelector('[role="alert"]'));
  assert.ok(!text().includes(title));
  allowed = true;
  click("button", "重试");
  await wait(() => text().includes(title));
  assert.doesNotMatch(text(), /模拟改动|工作区预览/);
  click("nav button", "全部规则");
  click("button.cm-row", "这本书");
  assert.ok(text().includes(secret));
  assert.ok(document.querySelector(".cm-rule-chart"));
  click("nav button", "条件试算");
  assert.ok(document.querySelector(".cm-answer"));
  click("nav button", "版本比较");
  assert.match(text(), /B → C/);
  assert.deepEqual(requests, ["/rules/data", "/rules/data"]);
  developer = true;
  session.sessionRevision++;
  await wait(() => text().includes("模拟改动"));
  click("nav button", "模拟改动");
  assert.ok(document.querySelector('[aria-label="模拟值"]'));
  click("nav button", "加载工作区预览");
  await wait(() => text().includes(previewTitle));
  assert.deepEqual(requests.slice(2), ["/rules/data", "/rules/workspace"]);
  allowed = false;
  session.sessionRevision++;
  await wait(() => document.querySelector('[role="alert"]'));
  assert.ok(!text().includes(title) && !text().includes(previewTitle));
  app.unmount();
  assert.equal(text(), "");
});

test("Vue library SFCs compile and apply their registered conditions to the synthetic collection", async () => {
  const root = join(project, "loan");
  cpSync(join(process.env.CHARTMAKER_ROOT, "examples/vue_library"), root, {recursive: true});
  writeFileSync(join(root, "entry.mjs"), [
    'import {createApp, h, ref, nextTick} from "vue";',
    'import BorrowPanel from "./BorrowPanel.vue";',
    'import LoanDesk from "./LoanDesk.vue";',
    'import LoanValidation from "./LoanValidation.vue";',
    'const collection = ref("reference");',
    'const app = createApp({render: () => [BorrowPanel, LoanDesk, LoanValidation].map(',
    '  view => h(view, {collection: collection.value}))});',
    'export {app, collection, nextTick};',
  ].join("\n"));
  const outDir = join(project, "loan-out");
  await build({
    root, logLevel: "error", configFile: false, envFile: false, plugins: [vue()],
    build: {outDir, lib: {entry: join(root, "entry.mjs"), formats: ["es"], fileName: () => "loan.mjs"}},
  });
  const {window} = new JSDOM('<div id="loan"></div>');
  for (const key of ["window", "document", "HTMLElement", "SVGElement", "Element", "Node"]) {
    globalThis[key] = window[key];
  }
  const {app, collection, nextTick} = await import(pathToFileURL(join(outDir, "loan.mjs")).href);
  app.mount("#loan");
  for (const value of ["reference", "regular", "reference"]) {
    collection.value = value;
    await nextTick();
    const restricted = value === "reference";
    assert.deepEqual(Array.from(document.querySelectorAll("button"), b => b.disabled), [restricted, restricted]);
    assert.equal(Array.from(document.querySelectorAll("p")).filter(p => p.style.display !== "none").length,
      restricted ? 0 : 3);
  }
  app.unmount();
  window.close();
});
