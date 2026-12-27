import { test } from "node:test";
import assert from "node:assert/strict";
import { likeExact, pickByName } from "../lib/tools";

test("likeExact escapes LIKE wildcards and backslashes", () => {
  assert.equal(likeExact("Old_Tom"), "Old\\_Tom");
  assert.equal(likeExact("100% Cursed"), "100\\% Cursed");
  assert.equal(likeExact("a\\b"), "a\\\\b");
  assert.equal(likeExact("Goblin King"), "Goblin King");
});

test("likeExact turns PostgREST's unescapable * into a one-char _", () => {
  assert.equal(likeExact("**Goblin**"), "__Goblin__");
});

test("pickByName keeps only the exact case-insensitive name", () => {
  // What "A*B" -> "A_B" can return: the literal row plus one-char lookalikes.
  const rows = [
    { id: 1, name: "AxB" },
    { id: 2, name: "a*b" },
  ];
  assert.equal(pickByName(rows, "A*B")?.id, 2);
  assert.equal(pickByName(rows, "A?B"), null);
  assert.equal(pickByName(null, "A*B"), null);
});

test("pickByName finds a name with or without its article, the exact one first", () => {
  const rows = [{ name: "Rusty Tankard" }, { name: "The Hunt" }, { name: "Hunt" }, { name: "Thea" }];
  const pick = (name: string) => pickByName(rows, name)?.name;
  assert.equal(pick("the Rusty Tankard"), "Rusty Tankard");
  assert.equal(pick("Hunt"), "Hunt");
  assert.equal(pick("A hunt"), "The Hunt");
  assert.equal(pick("a"), undefined);
  assert.equal(pick("The Tankard"), undefined);
});
