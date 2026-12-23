# @chartmaker/reader

Browser ESM entry and the five portable Chartmaker assets. The ESM entry owns no browser globals. No project data or host authentication logic is included.

```js
import {mount} from "@chartmaker/reader";
import "@chartmaker/reader/style.css";

// The host fetches an authorized protocol 1 response.
const handle = mount(element, payload);
// On logout, permission change or component teardown
handle.destroy();
```

Give the reader an empty element of its own. Authorize each request on the server. Keep projects and responses out of static bundles. When data.developer is true the host can pass a third argument with an asynchronous `loadWorkspace` function that checks preview permission separately.

For a standalone reader, the `web/` directory contains index.html, reader.css, engine.js, reader.js and boot.js. Serve them behind the same authorization as the relative data and workspace endpoints.
