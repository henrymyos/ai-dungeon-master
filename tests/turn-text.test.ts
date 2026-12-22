import { test } from "node:test";
import assert from "node:assert/strict";
import { lastTurn, nextParagraph } from "../lib/turn-text";

const rows = [
  { id: 5, role: "assistant", content: "It opens." },
  { id: 4, role: "user", content: "Open the door" },
  { id: 3, role: "assistant", content: "A hall." },
  { id: 2, role: "user", content: "Go in" },
  { id: 1, role: "assistant", content: "A keep looms." },
];

test("last turn is the reply plus the action that prompted it", () => {
  assert.deepEqual(lastTurn(rows), { ids: [5, 4], action: "Open the door" });
  assert.deepEqual(lastTurn(rows, "Open the door"), { ids: [5, 4], action: "Open the door" });
  // Reply never saved: only the action goes.
  assert.deepEqual(lastTurn(rows.slice(1)), { ids: [4], action: "Open the door" });
});

test("a turn the server never saved leaves the one before it alone", () => {
  assert.equal(lastTurn(rows, "Kick the door"), null);
});

test("the opening narration can't be rewound", () => {
  assert.equal(lastTurn(rows.slice(4)), null);
  assert.equal(lastTurn([]), null);
});

test("narration around a tool call keeps its paragraph break", () => {
  assert.equal(nextParagraph("", "You swing."), "You swing.");
  assert.equal(nextParagraph("You swing.", "The goblin reels."), "\n\nThe goblin reels.");
  assert.equal(nextParagraph("You swing.\n\n", "The goblin reels."), "The goblin reels.");
  assert.equal(nextParagraph("You swing.", "\nThe goblin reels."), "\nThe goblin reels.");
});
