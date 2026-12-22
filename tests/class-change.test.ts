import { test } from "node:test";
import assert from "node:assert/strict";
import { CLASS_PRESETS, kitForClassChange } from "../lib/db";

test("saving the same class (a rename) keeps HP, inventory and skills", () => {
  assert.deepEqual(kitForClassChange("Mage", "Mage"), {});
});

test("a new class starts with its own kit", () => {
  const kit = kitForClassChange("Mage", "Fighter");
  assert.equal(kit.class, "Fighter");
  assert.equal(kit.hp, CLASS_PRESETS.Fighter.hp);
  assert.equal(kit.max_hp, CLASS_PRESETS.Fighter.hp);
  assert.deepEqual(kit.inventory, CLASS_PRESETS.Fighter.inventory);
});
