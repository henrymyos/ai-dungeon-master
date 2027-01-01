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
  let usageStarted = false, together = false;
  await firstLoad(
    async () => {
      await Promise.resolve();
      together = usageStarted;
      return [];
    },
    async () => {
      usageStarted = true;
    },
  );
  assert.ok(together, "usage should already be in flight");
});

test("a list that fails is asked for again, and given up on in the end", async () => {
  let calls = 0;
  const flaky = async () => {
    calls += 1;
    if (calls === 1) throw new TypeError("Failed to fetch");
    return calls === 2 ? undefined : [{ id: "a" }]; // A refused request gives undefined.
  };
  assert.deepEqual(await firstLoad(flaky, async () => {}, [0, 0]), [{ id: "a" }]);
  calls = 0;
  assert.equal(await firstLoad(async () => void calls++, async () => {}, [0, 0]), undefined);
  assert.equal(calls, 3);
});
