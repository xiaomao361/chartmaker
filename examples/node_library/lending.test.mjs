import {test} from "node:test";
import assert from "node:assert/strict";
import {offer} from "./lending.mjs";

// @chartmaker: library.loan.duration role=test
function testOffer() {
  for (const member of ["regular", "premium"]) {
    assert.deepEqual(offer("reference", member), {allowed: false, days: null});
    assert.deepEqual(offer("regular", member), {allowed: true, days: member === "premium" ? 30 : 14});
  }
}
test("loan conditions for standard and premium members", testOffer);
