import { test } from "node:test";
import assert from "node:assert/strict";
import { stripMarkdown } from "../lib/speech";

test("strips inline emphasis, code and links", () => {
  assert.equal(
    stripMarkdown("**Bold** and *soft* and `code` and [a door](http://x)"),
    "Bold and soft and code and a door",
  );
});

test("strips GFM underscores and strikethrough but keeps snake_case", () => {
  assert.equal(stripMarkdown("_whispers_ __loud__ ~~gone~~ snake_case_name"), "whispers loud gone snake_case_name");
});

test("strips headings, list markers, quotes and rules", () => {
  const md = "## The Crypt\n> A voice echoes\n- Run\n* Hide\n1. Fight\n---\nThe end.";
  assert.equal(stripMarkdown(md), "The Crypt A voice echoes Run Hide Fight The end.");
});

test("keeps plain narration and mid-line dashes", () => {
  assert.equal(stripMarkdown("You see 3 - maybe 4 - shapes."), "You see 3 - maybe 4 - shapes.");
});
