# @chartmaker/vue

Embed the Chartmaker reader in a Vue 3.3+ host. Install matching local `@chartmaker/reader` and `@chartmaker/vue` archives together. Import the reader stylesheet once, preferably in a lazy route.

```vue
<script setup>
import {ChartmakerReader} from "@chartmaker/vue";
import "@chartmaker/reader/style.css";
defineProps({canRead: Boolean, sessionRevision: [String, Number]});
</script>

<template>
  <ChartmakerReader :enabled="canRead" :identity-key="sessionRevision" endpoint="/rules/" />
</template>
```

The component starts disabled. Supply a nonempty string or finite number as `identityKey` and change it on login, tenant change and permission changes. Disable the component on logout or while resolving access. The key only invalidates local state. It is never sent with the request. The server must authorize every request and return only snapshots this reader may see.

Use a fixed same-origin absolute path. The default is `/rules/`. The component fetches protocol 1 from `./data` using same-origin credentials and no caching or redirects. It requests `./workspace` separately when an authorized developer opens the preview. Deactivation, unmounting and scope changes dispose of the reader and cancel pending work. Loading failures offer a retry without showing internal errors.

Keep private data out of client imports, public assets, source maps and Vite environment variables. A public build flag can remove the route entirely. See the repository's `examples/vue_host` for an example.
