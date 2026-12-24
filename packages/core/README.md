# @xiaomao361/chartmaker-core

Evaluate ordered JSON rules, trace decisions, render a Markdown decision table or Mermaid flowchart, and compare two versions. This package supports Node.js 20+, CommonJS, ESM and TypeScript. It has no runtime dependencies. No Python installation or service is needed.

Install the release candidate from npm. Both `next` and `latest` currently point to `0.11.0-rc.0`. No stable version is available yet.

```sh
npm install --save-exact @xiaomao361/chartmaker-core@0.11.0-rc.0
```

Copy [A.json](https://github.com/xiaomao361/chartmaker/blob/main/examples/library/A.json) and [C.json](https://github.com/xiaomao361/chartmaker/blob/main/examples/library/C.json) into `examples/library/` in your project. Run the example from the project root with Node in module mode.

```js
import {readFileSync} from "node:fs";
import {parseRule, evaluate, compare, decisionTable, mermaid} from "@xiaomao361/chartmaker-core";

const read = id => parseRule(readFileSync("examples/library/" + id + ".json", "utf8"));
const a = read("A");
console.log(evaluate(a, {collection: "reference", member: "premium"}));
const report = compare(a, read("C"));
console.log(report.coverage, report.counts.changed); // complete 1
console.log(decisionTable(a), mermaid(a));
```

CommonJS users can use `const {parseRule, evaluate} = require("@xiaomao361/chartmaker-core")`.

## Data boundaries

- For custom tooling, `parseDocument(text)` decodes strict JSON without schema validation, and `validateProject(project, catalog)` checks the public project map against the rule IDs.
- Start with `parseRule(text, catalog?)` or `validateRule(object, catalog?)`. Catalog keys identify available sibling rules. Validate each definition separately. JSON text parsing rejects duplicate keys, fractions, exponent notation and unsafe integers. The object API cannot recover the original tokens. Use plain JSON data.
- Pass validated rules to `evaluate`, `compare`, `sameBehavior`, `traceCondition`, `intervals`, `simulate`, `decisionTable` and `mermaid`. Use `evaluateJson(rule, text)` for raw trial inputs. Missing or invalid inputs produce an unknown evaluation, including fractional tokens in integer fields. Check coverage before using comparison counts. Simulation returns a copy. `parseNumber(spec, text)` converts display input to a stored integer using the field scale.
- `parseBundle(text)`, `validateBundle(object)`, `validateSnapshot(object, working?)` and `stringifyBundle(bundle)` validate the schema 1 reading format. Use `compareVersions(before, after)` with two validated snapshots. A working snapshot has the reserved ID `working`. Reading bundles exclude source links and review evidence. Only distribute authorized, curated content.
- Serialization does not record reviews, create a baseline, confirm a decision or deploy changes. The project maintenance CLI is separate.

See the [project](https://github.com/xiaomao361/chartmaker) for the source, examples and CC0 1.0 license.
