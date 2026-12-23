import assert from "node:assert/strict";
import {once} from "node:events";
import {readFileSync} from "node:fs";
import {createServer} from "node:http";
import {test} from "node:test";
import {loanHandler} from "./loan.mjs";

// @chartmaker: library.loan.eligibility role=test
async function checkLoan(t) {
  const {version} = JSON.parse(readFileSync(new URL("../rule.json", import.meta.url), "utf8"));
  const cases = JSON.parse(readFileSync(new URL("../cases.json", import.meta.url), "utf8"));
  const server = createServer(loanHandler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));

  for (const {collection, expected} of cases) {
    assert.equal(typeof expected[version], "boolean", `Missing expectation for ${version}: ${collection}`);
    const response = await fetch(`http://127.0.0.1:${server.address().port}/loan?collection=${collection}`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {allowed: expected[version]}, `${version}: ${collection}`);
  }
}

test("Node loan API follows the shared loan cases", checkLoan);
