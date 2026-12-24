<p align="center">
  <a href="assets/chartmaker.png"><img src="assets/chartmaker-192.png" width="96" height="96" alt="Chartmaker"></a>
</p>

# Chartmaker · 海图师

**See which decisions change when you edit a business rule.**

Chartmaker evaluates ordered JSON rules and shows the path each input took. It generates decision tables, Mermaid flowcharts, and comparisons you can review alongside a code change.

[中文使用指南](docs/guide.zh-CN.md) · [Node.js and Vue guide](docs/node-vue.zh-CN.md) · [Example report](examples/library/report.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [CC0 1.0](LICENSE)

[Python 0.5.1](https://pypi.org/project/chartmaker/0.5.1/) is available on PyPI. All [five npm packages](#use-the-npm-packages) are available as release candidate `0.11.0-rc.0`.

## Try it in a minute

With Python 3.10 or later, run these commands from a source checkout. The core uses only the standard library. The CLI messages and example reports are currently in Chinese.

```sh
git clone https://github.com/xiaomao361/chartmaker.git
cd chartmaker
python3 -m chartmaker compare examples/library/A.json examples/library/C.json
```

Suppose a library checks borrowing restrictions before membership perks. What happens if a developer swaps those checks? Version C makes that one edit. Version B shows a separate change to the loan period.

| Collection | Member | [A · Original](examples/library/A.json) | [B · Longer loans](examples/library/B.json) | [C · Reordered checks](examples/library/C.json) |
| --- | --- | --- | --- | --- |
| General | Standard | 14 days | 14 days | 14 days |
| General | Premium | 30 days | **45 days** | 30 days |
| Reference only | Standard | Denied | Denied | Denied |
| Reference only | Premium | Denied | Denied | **30 days** |

**Only one of four outcomes changes from A to C.** The premium branch returns immediately, so the reference-only restriction never runs. Inspect that path or generate the full report with both comparisons.

```sh
python3 -m chartmaker eval examples/library/C.json '{"collection":"reference","member":"premium"}'
python3 -m chartmaker demo
```

For machine-readable comparisons, add `--json` to `compare`. Check `coverage` before interpreting counts. Small finite domains can be exhaustive (`complete`). Time ranges may use boundary samples (`partial`). Incompatible rule definitions can be displayed separately (`display_only`).

## Use the npm packages

Use Node.js 20 or newer for the core, CLI and Node server adapter. All five packages share the same npm version.

| Package | Purpose |
| --- | --- |
| [@xiaomao361/chartmaker-core](packages/core/README.md) | Evaluate rules, compare versions, render tables and diagrams |
| [@xiaomao361/chartmaker-cli](packages/cli/README.md) | Review registered JS, TS, TSX and Vue definitions and maintain history |
| [@xiaomao361/chartmaker-node](packages/node/README.md) | Serve authorized reading bundles over native HTTP or Express |
| [@xiaomao361/chartmaker-reader](packages/reader/README.md) | Embed the browser reader or serve its portable assets |
| [@xiaomao361/chartmaker-vue](packages/vue/README.md) | Embed the reader in a Vue 3 application |

Both `next` and `latest` currently point to `0.11.0-rc.0`. No stable npm version is available yet. To try the CLI, run these commands in your npm project. If you start in an empty directory, run `npm init -y` first.

```sh
npm install -D --save-exact @xiaomao361/chartmaker-cli@0.11.0-rc.0
./node_modules/.bin/cm --version
```

Expect `0.11.0-rc.0`. npm installs the matching core and TypeScript automatically. The CLI works without Python or a Chartmaker checkout. The [Node library walkthrough](#review-a-javascript-typescript-or-vue-project) below uses the repository examples.

### Use the Node.js core

The [@xiaomao361/chartmaker-core package](packages/core/README.md) supports CommonJS, ESM and TypeScript. It runs without Python. To compare the library rules, copy [A.json](examples/library/A.json) and [C.json](examples/library/C.json) into `examples/library/` under your npm project root, then run the following commands there.

```sh
npm install --save-exact @xiaomao361/chartmaker-core@0.11.0-rc.0
node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
import { parseRule, compare } from "@xiaomao361/chartmaker-core";
const read = id => parseRule(readFileSync("examples/library/" + id + ".json", "utf8"));
const report = compare(read("A"), read("C"));
console.log(report.coverage, report.counts.changed); // complete 1
JS
```

The core reads and serializes validated bundles. Use the separate CLI for source associations and review records.

## Review a JavaScript, TypeScript or Vue project

The [Node CLI](packages/cli/README.md) uses the TypeScript syntax tree to inspect registered definitions without executing host code. Try the synthetic [Node library](examples/node_library) from the workspace root with Node.js 20+ and npm.

```sh
npm ci
node --test examples/node_library/lending.test.mjs
./node_modules/.bin/cm map examples/node_library
./node_modules/.bin/cm review examples/node_library desk.ts
./node_modules/.bin/cm verify examples/node_library --mode warn --json
```

Expect five associations and `needs_review` before the first bound review. Both `cm` and `chartmaker` point to the same local executable. Use a project-local installation to avoid conflicts with other tools. See the [Node.js and Vue guide](docs/node-vue.zh-CN.md#cli) for installation options, AST coverage, history and checks.

For Vue single-file components, install `@vue/compiler-sfc` matching your Vue version (supported peer range `^3.4.0`, tested with 3.4.38 and 3.5.22). Try `./node_modules/.bin/cm map examples/vue_library`. Changing a registered button binding from `:disabled="!canBorrow"` to `:disabled="canBorrow"` triggers review even when the function stays unchanged. Standalone `.tsx` and inline Vue TSX are also supported, including JSX expressions and visible text in registered definitions.

The scanner tracks `v-auth` and `v-permission` by default. Add custom permission directives with `"vue_directives": ["v-access"]` in `.chartmaker/project.json`. Register the relevant named condition or handler for each linked rule. Use `cm map ROOT --json` to inspect template and configuration gaps, and `cm review ROOT PATH --json` to focus configuration suggestions on selected files. Static relative imports of likely configuration modules suggest additional definitions to register. The CLI detects only changes to registered definitions, and these suggestions require review. See the [CLI package guide](packages/cli/README.md) for attribution and coverage limits.

## Review one rule across Vue and Node

Run `npm run demo:joint` after `npm ci`. The [synthetic library](examples/joint_library/README.md) links one borrowing rule to a Vue button, a Node endpoint, a shared setting and two tests. The demo changes only the button. The CLI separates the changed association from the four unchanged locations to check. The compiled button and the HTTP endpoint then run against the same cases. The demo repairs the discrepancy and compares two recorded versions in a disposable copy.

Use `cm review ROOT PATH` to plan the review and `cm verify ROOT --mode strict --json` to find actual changes against the bound baseline. Each affected rule can include `review_links` alongside `changes`. Keep both in development tools. See the [joint review guide](docs/node-vue.zh-CN.md#joint).

## Install the Python CLI

On macOS or Linux, create a virtual environment and install the released package from PyPI.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install 'chartmaker==0.5.1'
chartmaker --version
chartmaker demo
```

To try the current source, run `python -m pip install .` from the repository root. The demo works from any directory. For your own files, run `chartmaker check path/to/rule.json`. Writing review records and snapshots requires POSIX directory operations and file locking.

## Review a Python project

A [project manifest](examples/library/.chartmaker/project.json) lists business questions, rules, and Python sources. Connect a rule to a function, parameter, or test with a comment or an explicit entry in the manifest. Your application can keep running without importing Chartmaker.

```sh
chartmaker map examples/library
chartmaker review examples/library lending.py test_lending.py
chartmaker verify examples/library --mode warn --json
```

The sample starts without a recorded review, so expect `needs_review`. Warning mode returns exit code 0 even when a review is needed. Look at `status` and `gaps`. Only registered definitions are checked. The [warehouse exercise](examples/warehouse/report.md) demonstrates the same defect going undetected before a helper is linked and triggering a warning afterward.

For your own project, adapt the [manifest template](skills/chartmaker-maintain/assets/project.json) and [sample rule](skills/chartmaker-maintain/assets/rule.json). Run `chartmaker init ROOT DRAFT` with the existing project directory and your prepared JSON draft. Follow the [setup guide](docs/guide.zh-CN.md#new-project) to connect sources and tests.

## Compare recorded versions

A project can keep snapshots in version control and export a self-contained reading bundle. Try this comparison without starting a server.

```sh
chartmaker diff examples/streamlit_host/library.json --before A --after C
```

Snapshots describe recorded decisions. Deployment and business approval are tracked separately.

## Embed a rule explorer

Chartmaker 0.5.1 packages a single dependency-free HTML/CSS/JS reader. Start with a module workflow, follow labeled branches and review loops, then open a linked rule. Inspect exact intervals or try sample inputs to highlight the actual path. Return to the selected step without losing the map position. Expand the full table for supporting details. The host controls registration, authorization and access to private snapshots. Evaluation, simulation and comparison run in the page. No separate Chartmaker server is required.

Install `python -m pip install '.[streamlit]'` or `python -m pip install '.[fastapi]'` from this checkout. In an already authorized Streamlit view, read the private `.chartmaker/history.json` with two lines.

```python
from chartmaker.reader import embed_project

embed_project(project_root, enabled=True)
```

In FastAPI, register the same reader on your existing app. Supply the host's own access check, which receives the request. A disabled mount adds no routes.

```python
from chartmaker.fastapi import mount_project

mount_project(app, project_root, enabled=feature_enabled, authorize=can_read)
```

On Node.js 20+, install [@xiaomao361/chartmaker-node](packages/node/README.md) from npm. The adapter includes the matching core as a dependency. Use [native HTTP or Express](examples/node_host/host.mjs) on the existing server. In Express, register the reader after trusted authentication middleware.

```js
import {mountChartmaker} from "@xiaomao361/chartmaker-node";

mountChartmaker(app, {
  enabled: config.showRules === true,
  root: config.projectRoot,
  authorize: req => req.principal?.readRules === true,
});
```

The default path is `/rules/`. Production needs only the recorded `.chartmaker/history.json` from the project. [Installation and optional development preview](docs/node-vue.zh-CN.md#node-host) are documented separately.

For Vue 3.3+, install the [Vue adapter](packages/vue/README.md) and [reader](packages/reader/README.md) from npm. The example imports the reader stylesheet directly. Use the [Vite route example](examples/vue_host/rules.mjs) to omit the page from disabled builds. The component fetches the authorized bundle on demand. Change the identity key on every session or permission change, and disable the component on logout.

```vue
<script setup>
import {ChartmakerReader} from "@xiaomao361/chartmaker-vue";
import "@xiaomao361/chartmaker-reader/style.css";
defineProps({canRead: Boolean, sessionRevision: [String, Number]});
</script>

<template>
  <ChartmakerReader :enabled="canRead" :identity-key="sessionRevision" endpoint="/rules/" />
</template>
```

The Vue component uses navigation at the top to fit an existing host sidebar, and the catalog filters by module. Select a workflow node to highlight its incoming and outgoing paths. Short workflows with a direct path and shared exit can adapt their layout to the available width. The [reader protocol](docs/reader-protocol.zh-CN.md) describes data and session boundaries for hosts.

For Java or another host, run `python -m chartmaker.universal chartmaker-web.zip` to export only the five static files. Load `reader.css`, `engine.js`, and `reader.js`, then call `Chartmaker.mount(element, payload)` with an authorized protocol 1 response. Keep project data out of static directories and developer previews off in production.

See the [integration contract](docs/reader-protocol.zh-CN.md), [Streamlit loader example](examples/streamlit_host/app.py), and [FastAPI example](examples/fastapi_host/app.py).

The Node and Vue integrations have been exercised with synthetic examples and an isolated local application build, including route access, simulated session changes, disabled builds and desktop and narrow-screen browser checks. Production deployment, real-account authorization and business acceptance remain to be verified.

## More resources

- [Rule format](docs/guide.zh-CN.md#rule-schema) and [portable test vectors](examples/library/expected.json)
- [Project maintenance guide](docs/guide.zh-CN.md#project-maintenance) and [optional coding agent skill](skills/chartmaker-maintain/SKILL.md)
- [Node.js and Vue guide](docs/node-vue.zh-CN.md), [npm release guide](docs/release-npm.zh-CN.md) and [PyPI release guide](docs/release-pypi.zh-CN.md)
- [Contributing and running tests](CONTRIBUTING.md)
- Repository icons in [192 × 192](assets/chartmaker-192.png) and [512 × 512](assets/chartmaker.png)

## License

The original code, documentation, and artwork in this project are dedicated to the public domain under [CC0 1.0 Universal](LICENSE). Third-party dependencies retain their own licenses.
