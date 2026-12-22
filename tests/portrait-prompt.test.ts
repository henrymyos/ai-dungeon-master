import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrompt } from "../lib/portrait";

const hero = (...items: string[]) => ({
  name: "Mara",
  class: "Fighter",
  inventory: items.map((item) => ({ item, quantity: 1 })),
});

test("the portrait prompt only changes when something visible does", () => {
  const before = buildPrompt(hero("Iron sword"), []);
  assert.equal(buildPrompt(hero("Iron sword", "Trail rations"), []), before);
  assert.equal(buildPrompt(hero("Iron sword"), [{ name: "Poisoned", kind: "debuff", description: "" }]), before);
  assert.notEqual(buildPrompt(hero("Iron sword", "Round shield"), []), before);
  assert.notEqual(buildPrompt(hero("Iron sword"), [{ name: "Broken Arm", kind: "injury", description: "" }]), before);
  assert.notEqual(buildPrompt({ ...hero("Iron sword"), name: "Rook" }, []), before);
});
