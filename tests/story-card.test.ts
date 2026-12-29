import { test } from "node:test";
import assert from "node:assert/strict";
import type { DmQuest, DmScene } from "../lib/db";
import { PICTURE_HOST } from "../lib/pictures";
import { storyCard, wrapLines } from "../lib/story-card";

const scene = (image_url: string) => ({ location: "Pier", mood: "calm", image_prompt: "", image_url }) as DmScene;
const quest = (name: string, status: DmQuest["status"], day: number) =>
  ({ name, status, updated_at: `2026-12-0${day}T00:00:00Z` }) as DmQuest;
const hero = { name: "Wren", class: "Rogue", portrait_url: null };

test("the card counts the player's turns and names the finished quests first", () => {
  const card = storyCard(
    "The Lighthouse",
    [
      { role: "assistant", content: "Fog.", scene: null },
      { role: "user", content: "I climb", scene: null },
      { role: "assistant", content: "\n\n**The lamp** wakes.\n\nA bell.", scene: null },
    ],
    hero,
    { day_count: 3, quests: [quest("Old", "completed", 1), quest("Find Mara", "active", 9), quest("New", "completed", 2), quest("Gone", "failed", 3)] },
  );
  assert.equal(card.hero, "Wren the Rogue");
  assert.equal(card.facts, "1 turn  ·  Day 3  ·  2 quests finished");
  assert.deepEqual(card.quests, ["✓ New", "✓ Old", "Still open: Find Mara"]);
  assert.equal(card.moment, "The lamp wakes.");
});

test("the card uses the newest stored scene, never one still to be drawn or an undo note", () => {
  const card = storyCard(
    "T",
    [
      { role: "assistant", content: "a", scene: scene("https://x.test/1.jpg") },
      { role: "assistant", content: "b", scene: scene("https://x.test/2.jpg") },
      { role: "user", content: "c", scene: scene("https://x.test/undo.jpg") },
      { role: "assistant", content: "d", scene: scene(`${PICTURE_HOST}prompt/x`) },
    ],
    { ...hero, portrait_url: `${PICTURE_HOST}prompt/y` },
    { day_count: 1, quests: [] },
  );
  assert.equal(card.scene, "https://x.test/2.jpg");
  assert.equal(card.portrait, null);
});

test("lines wrap to the width, stop at the limit and cut what doesn't fit", () => {
  const fits = (l: string) => l.length <= 10;
  assert.deepEqual(wrapLines("the old bell rings", fits, 3), ["the old", "bell rings"]);
  assert.deepEqual(wrapLines("the old bell rings at dawn", fits, 2), ["the old", "bell ring…"]);
  assert.deepEqual(wrapLines("Brandywinehall", fits, 2), ["Brandywin…"]);
  assert.deepEqual(wrapLines("", fits, 2), []);
  assert.deepEqual(wrapLines("a b", fits, 0), []);
});
