import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {fileURLToPath} from "node:url";
import {JSDOM} from "jsdom";
import {build} from "vite";
import vue from "@vitejs/plugin-vue";

// @chartmaker: library.loan.eligibility role=test
async function checkButton(t) {
  const {version} = JSON.parse(readFileSync(new URL("../rule.json", import.meta.url), "utf8"));
  const cases = JSON.parse(readFileSync(new URL("../cases.json", import.meta.url), "utf8"));
  const entry = fileURLToPath(new URL("button-entry.mjs", import.meta.url));
  const result = await build({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    envFile: false,
    logLevel: "error",
    plugins: [
      vue(),
      {
        name: "loan-button-test-entry",
        resolveId(id) { if (id === entry) return entry; },
        load(id) {
          if (id === entry) return [
            'import BorrowButton from "./BorrowButton.vue";',
            'export {createApp, h, nextTick, ref} from "vue";',
            'export {BorrowButton};',
          ].join("\n");
        },
      },
    ],
    build: {write: false, lib: {entry, formats: ["es"], fileName: () => "button.mjs"}},
  });
  const outputs = result.flatMap(buildResult => buildResult.output);
  assert.equal(outputs.length, 1);
  assert.equal(outputs[0].type, "chunk");

  const {window} = new JSDOM('<div id="app"></div>');
  for (const key of ["window", "document", "HTMLElement", "SVGElement", "Element", "Node"]) {
    globalThis[key] = window[key];
  }
  let app;
  t.after(() => {
    app?.unmount();
    window.close();
  });

  const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputs[0].code).toString("base64")}`;
  const {BorrowButton, createApp, h, nextTick, ref} = await import(moduleUrl);
  const collection = ref(cases[0].collection);
  app = createApp({render: () => h(BorrowButton, {collection: collection.value})});
  app.mount("#app");

  for (const vector of cases) {
    assert.equal(typeof vector.expected[version], "boolean", `Missing expectation for ${version}: ${vector.collection}`);
    collection.value = vector.collection;
    await nextTick();
    assert.equal(document.querySelector("button").disabled, !vector.expected[version], `${version}: ${vector.collection}`);
  }
}

test("Vite-compiled Vue borrow button follows the shared loan cases", checkButton);
