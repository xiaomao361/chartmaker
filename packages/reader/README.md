# @xiaomao361/chartmaker-reader

Browser ESM entry and the five portable Chartmaker assets. The ESM entry owns no browser globals. No project data or host authentication logic is included.

Install the release candidate from npm. Both `next` and `latest` currently point to `0.11.0-rc.0`. No stable version is available yet.

```sh
npm install --save-exact @xiaomao361/chartmaker-reader@0.11.0-rc.0
```

```js
import {mount} from "@xiaomao361/chartmaker-reader";
import "@xiaomao361/chartmaker-reader/style.css";

// The host fetches an authorized protocol 1 response.
const handle = mount(element, payload, {navigation: "top"});
// On logout, permission change or component teardown
handle.destroy();
```

Use `navigation: "top"` inside a host that already has a sidebar. Omit this option for the standalone sidebar. Readers can switch flowcharts between their original size and the available width.

Give the reader an empty element of its own. Authorize each request on the server. Keep projects and responses out of static bundles. When data.developer is true the host can pass a third argument with an asynchronous `loadWorkspace` function that checks preview permission separately.

If the host already has a sidebar, use `mount(element, payload, {navigation: "top"})`. This places the four reading views in the header and the module filter in the catalog. Short workflows with a direct route and a shared exit can switch between horizontal and vertical layouts as the container changes width. The default standalone layout keeps the sidebar.

For a standalone reader, the `web/` directory contains index.html, reader.css, engine.js, reader.js and boot.js. Serve them behind the same authorization as the relative data and workspace endpoints.
