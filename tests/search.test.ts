import test from "node:test";
import assert from "node:assert/strict";
import { matchesWords } from "../lib/search";

test("adventures are found by words in any order, without accents or punctuation", () => {
  const title = "Fork of I creep into the Dragon's café";
  for (const q of ["", "dragons fork", "cafe dragon", "CREEP"]) assert.ok(matchesWords(title, q), q);
  assert.ok(!matchesWords(title, "dragon tavern"));
});
