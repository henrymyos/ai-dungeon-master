import { test } from "node:test";
import assert from "node:assert/strict";
import { forkSummaryCursor } from "../lib/fork";

test("no source recap: fork has none", () => {
  assert.equal(forkSummaryCursor(null, [1, 2], [10, 11]), null);
});

test("cursor maps onto the fork's copy of that message", () => {
  assert.equal(forkSummaryCursor(5, [3, 5, 9], [40, 41, 42]), 41);
});

test("recap past the fork point is dropped", () => {
  assert.equal(forkSummaryCursor(12, [3, 5, 9], [40, 41, 42]), null);
});
