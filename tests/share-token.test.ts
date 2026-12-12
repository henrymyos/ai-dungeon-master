import { test } from "node:test";
import assert from "node:assert/strict";
import { isShareToken, mintShareToken } from "../lib/share-token";

test("minted share tokens pass the format check", () => {
  for (let i = 0; i < 50; i++) assert.ok(isShareToken(mintShareToken()));
});

test("junk share tokens are rejected", () => {
  for (const t of ["", "abc", "0123456789abcdef0", "0123456789ABCDEF", "0123456789abcdeg", "../../etc/passwd", "0123456789abcde%"])
    assert.equal(isShareToken(t), false, t);
});
