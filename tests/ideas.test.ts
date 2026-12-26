import test from "node:test";
import assert from "node:assert/strict";
import type { DmWorld } from "@/lib/db";
import { actionIdeas } from "@/lib/ideas";

const world = (w: object) =>
  ({ npcs: [], quests: [], statuses: [], encounter: null, ...w }) as unknown as DmWorld;

test("a new story still offers something", () => {
  assert.deepEqual(actionIdeas(world({}), ""), ["I look around", "I press on"]);
});

test("people only when the last reply names them, and only open quests", () => {
  const w = world({
    npcs: [{ name: "Old Tom" }, { name: "Mira Thornwood" }, { name: "The Baron" }],
    quests: [{ name: "Lost ring", status: "completed" }, { name: "Find the miller", status: "active" }],
  });
  assert.deepEqual(actionIdeas(w, "**Mira** sets down the lantern by the door."), [
    "I talk to Mira Thornwood",
    "I get back to my quest: Find the miller",
    "I look around",
  ]);
  assert.equal(actionIdeas(w, "The door is shut.")[1], "I look around");
});

test("an ordinary word that is also in a name doesn't put that person in the room", () => {
  const first = (name: string, reply: string) => actionIdeas(world({ npcs: [{ name }] }), reply)[0];
  const absent = [
    ["Old Tom", "An old door creaks. Old stones line the path."],
    ["The Young Widow", "A young guard waves you on."],
    ["Rose", "Smoke rose over the hill."],
    ["The woman with the scar", "You leave with the lantern."],
  ];
  for (const [name, reply] of absent) assert.equal(first(name, reply), "I look around", name);
  const present = [
    ["Old Tom", "Tom grins."],
    ["The Young Widow", "The Widow's eyes narrow."],
    ["The Baron", "Behind the desk, the baron looks up."],
    ["The woman with the scar", "The woman with the scar nods."],
  ];
  for (const [name, reply] of present) assert.equal(first(name, reply), `I talk to ${name}`, name);
});

test("a fight is about the fight, until everyone is down", () => {
  const enemies = [{ name: "Goblin 1", is_active: false }, { name: "Goblin 2", is_active: true }];
  assert.equal(actionIdeas(world({ encounter: { enemies } }), "")[0], "I attack Goblin 2");
  const over = world({ encounter: { enemies: enemies.slice(0, 1) }, statuses: [{ kind: "injury" }] });
  assert.equal(actionIdeas(over, "")[0], "I tend to my wounds");
});
