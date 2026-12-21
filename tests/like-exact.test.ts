import { test } from "node:test";
import assert from "node:assert/strict";
import { likeExact } from "../lib/tools";

test("likeExact escapes LIKE wildcards and backslashes", () => {
  assert.equal(likeExact("Old_Tom"), "Old\\_Tom");
  assert.equal(likeExact("100% Cursed"), "100\\% Cursed");
  assert.equal(likeExact("a\\b"), "a\\\\b");
  assert.equal(likeExact("Goblin King"), "Goblin King");
});
