import { test } from "node:test";
import assert from "node:assert/strict";
import { storyFileName, storyText } from "../lib/story";

test("the saved story marks actions, drops markdown and keeps paragraphs", () => {
  assert.equal(
    storyText("The Lighthouse", [
      { role: "assistant", content: "The **fog** rolls in.\n\n---\n\n*Silence.*\n1. a key\n2. a **lamp**" },
      { role: "user", content: " I light the lamp\n" },
      { role: "assistant", content: "It 2 * 3 * 4 flickers.\r\n" },
    ]),
    "The Lighthouse\n\nThe fog rolls in.\n\nSilence.\n\n1. a key\n\n2. a lamp\n\n> I light the lamp\n\nIt 2 * 3 * 4 flickers.\n",
  );
});

test("the file name is safe on every system and never empty", () => {
  assert.equal(storyFileName('Who\'s there? / "Élan": part 2'), "Who's there Élan part 2.txt");
  assert.equal(storyFileName("???"), "My adventure.txt");
});
