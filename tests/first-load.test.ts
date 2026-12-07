import { test } from "node:test";
import assert from "node:assert/strict";
import { firstLoad } from "../lib/first-load";

test("a failed usage request doesn't block the campaign list", async () => {
  const list = await firstLoad(
    async () => [{ id: "a" }],
    async () => {
      throw new TypeError("Failed to fetch");
    },
  );
  assert.deepEqual(list, [{ id: "a" }]);
});

test("list and usage start together, not back to back", async () => {
  let usageStarted = false;
  await firstLoad(
    async () => {
      await Promise.resolve();
      assert.ok(usageStarted, "usage should already be in flight");
    },
    async () => {
      usageStarted = true;
    },
  );
});
