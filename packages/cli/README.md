# @xiaomao361/chartmaker-cli

Review registered JavaScript, TypeScript and Vue decisions without running host code. The CLI uses Node 20+ and TypeScript 5.9.3. No Python runtime or service is required.

Install the release candidate from npm. Both `next` and `latest` currently point to `0.11.0-rc.0`. No stable version is available yet.

```sh
npm install -D --save-exact @xiaomao361/chartmaker-cli@0.11.0-rc.0
```

Check the installation with `./node_modules/.bin/cm --version`. To try source review, copy the [Node library example](https://github.com/xiaomao361/chartmaker/tree/main/examples/node_library), including `.chartmaker/project.json`, into a `library/` directory in your npm project. Run these commands from the project root.

```sh
./node_modules/.bin/cm map library
./node_modules/.bin/cm review library desk.ts
./node_modules/.bin/cm verify library --mode warn --json
```

Expect five associations and `needs_review` on the first check. The same executable is available as `chartmaker`.

For your own project, start from an explicit `.chartmaker/project.json` manifest. Associate a named function, initialized variable or class method with a rule using a line comment immediately before it, or use the manifest's `external` list. Only files in `sources` are scanned for markers.

```ts
// @chartmaker: library.loan.duration role=parameter
const PREMIUM_DAYS = 30;
```

For Vue SFCs, add `@vue/compiler-sfc` matching your Vue installation as a development dependency (peer range `^3.4.0`, tested with 3.4.38 and 3.5.22). The scanner loads it only for registered `.vue` files. Link a top-level declaration in `<script setup>` or an Options API member such as `computed.canBorrow` or `methods.validateLoan`. Markers and the manifest's `external` links use the same roles as JS/TS. Template conditions such as `v-if="canBorrow"` and `:disabled="!canBorrow"` contribute to the linked declaration's fingerprint. Read `map --json`'s optional `template_gaps` and the gaps in `verify` for complex or unlinked expressions. This scanner does not compile the application, infer rule IDs, or run the component.

Standalone `.tsx` and Vue `<script setup lang="tsx">` use the same named associations. JSX expressions, attributes and visible text belong to their registered definition. Plain `.jsx` and external SFC scripts are unsupported.

The CLI watches `v-auth` and `v-permission` by default. Add custom names with `"vue_directives": ["v-access"]` in `.chartmaker/project.json`. Register a named handler on the same element when a permission references an imported constant. For example, register `lend` for `<button v-access="Rights.LEND" @click="lend">`. Existing links with newly tracked directives may require a one-time review. Recheck the condition and action before rebinding.

Check `map --json` and `review --json` for `configuration_gaps` from relative imports such as `./data`, `./config` and `../policy`. A warning identifies a possible unlinked parameter. The CLI does not follow imports. Register the relevant named export explicitly to track its edits.

Use the same rule ID for explicitly linked client and server definitions, configuration and tests in one checkout. Before editing, `review` lists the selected files and the other linked locations. After editing, `verify --json` reports actual changes against a bound baseline in `rules[].changes`. The optional `review_links` lists other current links for that rule whose fingerprints did not change. Live links include definition line numbers and, where applicable, `template_conditions` with current Vue directive locations. A location is a review prompt. Run the same cases on both implementations to check their behavior. Keep these details private.

Read `status` and `gaps` in warning mode. Strict verification exits 1 for unreviewed changes and 2 on invalid data. An uncovered project reports `uncovered` even in strict mode. Review the actual changes and tests before binding a key. Business confirmation requires explicit owner approval. Do not run write commands during a build.

Use a trusted local checkout on a POSIX filesystem. Serialize writes with other tools. A Node writer creates a temporary lock directory under `.chartmaker`. After an interrupted write, inspect the worktree and verify that no writer is active before removing a leftover empty lock directory.

See the [source and synthetic examples](https://github.com/xiaomao361/chartmaker). CC0 1.0.
