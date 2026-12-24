# @xiaomao361/chartmaker-node

Serve the Chartmaker reader on an existing Node.js 20+ HTTP server or Express app. The runtime needs no Python, Git, Express installation for native HTTP, or separate listener.

Install the release candidate from npm. Both `next` and `latest` currently point to `0.11.0-rc.0`. No stable version is available yet.

```sh
npm install --save-exact @xiaomao361/chartmaker-node@0.11.0-rc.0
```

Place the reviewed bundle in `<root>/.chartmaker/history.json` with at least one recorded version. Use a fixed, trusted directory outside public static roots. Only the host should be able to replace its contents. Keep the root, metadata directory and history file free of symlinks. Every authorized reader can inspect the entire bundle, including free text and previous versions.

```js
import {createChartmaker, mountChartmaker} from "@xiaomao361/chartmaker-node";

const options = {
  enabled: config.showRules === true,
  root: config.rulesDirectory,
  path: "/rules",
  authorize: req => req.principal?.readRules === true,
};

// Express, after trusted session middleware and before catch-all routes.
mountChartmaker(app, options);

// For native HTTP, create the handler once. Call it after authentication.
const reader = createChartmaker(options);
async function onAuthenticatedRequest(req, res) {
  if (await reader(req, res)) return;
  return handleOtherRoutes(req, res);
}
```

Choose one integration. CommonJS supports the same exports via `require("@xiaomao361/chartmaker-node")`. With Express, pass the prefix as `path` and mount once on the application. A disabled mount returns false. A native handler returns false for unrelated or disabled requests and calls an optional `next` once.

Only `enabled: true` activates the handler. Reserve the prefix for this reader. Keep the host's same-origin access policy and disable shared caching. Each GET or HEAD requires a literal true from the sync or async authorization callback, including redirects and assets. Denials return 404. Invalid data returns a generic 503. The reader fetches `./data` on page load. Version changes, trials and comparisons run locally.

## Optional development preview

Only in a trusted development host with the matching CLI installed, extend the options before mounting.

```js
import {loadWorkspace} from "@xiaomao361/chartmaker-cli/workspace.cjs";

const developmentOptions = {
  ...options,
  developer: req => req.principal?.previewRules === true,
  loadWorkspace,
};
```

The reader loads `./workspace` on demand. Both checks run again. The CLI inspects registered sources in a worker thread and returns a working snapshot and review counts. Keep the CLI, development entry point, project manifest and source files out of production. An optional custom loader must return the same protocol 1 payload and protect sensitive text.
