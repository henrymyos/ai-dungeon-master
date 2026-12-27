import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, isStored } from "../lib/portrait";
import { pictureUrl } from "../lib/pictures";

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

test("only gear is drawn: food isn't a bow or a ring", () => {
  const plain = buildPrompt(hero(), []);
  for (const item of ["Bowl of stew", "Spring water", "Ball of string", "Memory of childhood", "Waxed thread", "Bone marrow", "Wanderer's map"]) assert.equal(buildPrompt(hero(item), []), plain, item);
  for (const item of ["Longbow", "Old spellbook", "Silver ring", "Throwing knives", "Torches", "Gold coins", "Battleaxe", "Hatchet", "Gemstone", "Coinpurse", "Ringmail", "Hooded jacket", "Lockpicking tools", "Iron keyring", "Arrowheads", "Swordbelt"]) assert.match(buildPrompt(hero(item), []), new RegExp(item), item);
});

test("a portrait the server couldn't store is tried again, a stored one is not", () => {
  assert.equal(isStored(null), false);
  assert.equal(isStored(pictureUrl("Mara", 1, 1, "a")), false);
  assert.equal(isStored("https://x.supabase.co/storage/v1/object/public/portraits/a/b.jpg"), true);
});
