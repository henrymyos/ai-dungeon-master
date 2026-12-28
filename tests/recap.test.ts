import { test } from "node:test";
import assert from "node:assert/strict";
import { messagesToCompress, recapTranscript, wholeSentences } from "../lib/summarize";

// Pure helpers: no API key or database needed, and no Claude call.
const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    role: (i % 2 ? "assistant" : "user") as "user" | "assistant",
    content: `m${i + 1}`,
  }));

test("under the threshold nothing is compressed (no summary call)", () => {
  assert.equal(messagesToCompress(rows(0)), null);
  assert.equal(messagesToCompress(rows(15)), null);
});

test("at and over the threshold all but the last 6 are compressed", () => {
  assert.deepEqual(messagesToCompress(rows(16))?.map((m) => m.id), rows(10).map((m) => m.id));
  const out = messagesToCompress(rows(25))!;
  assert.equal(out.length, 19);
  assert.equal(out.at(-1)?.id, 19); // cursor lands just before the kept tail
});

test("transcript labels speakers and collapses whitespace", () => {
  assert.equal(
    recapTranscript([
      { role: "user", content: "open  the\n\ndoor" },
      { role: "assistant", content: " It creaks.\t" },
    ]),
    "PLAYER: open the door\nDM:  It creaks. ",
  );
});

test("a recap cut off at the token limit ends on a whole sentence", () => {
  assert.equal(wholeSentences('You met Mira. She said "run!" Then the bri'), 'You met Mira. She said "run!"');
  assert.equal(wholeSentences("You paid 3.5 gold and le"), "You paid 3.5 gold and le"); // nothing whole to keep
});
