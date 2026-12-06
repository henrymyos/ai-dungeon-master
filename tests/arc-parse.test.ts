import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStoryArc } from "../lib/arc";

const beat = (t: string) => ({ title: t, goal: `${t} happens.` });

test("parseStoryArc keeps a valid arc, trimmed", () => {
  const raw = JSON.stringify({ acts: [{ name: " Act I ", beats: [{ title: " Spark ", goal: " A bell rings. " }] }] });
  assert.deepEqual(parseStoryArc(raw), { acts: [{ name: "Act I", beats: [{ title: "Spark", goal: "A bell rings." }] }] });
});

test("parseStoryArc caps at 3 acts and 3 beats per act", () => {
  const act = { name: "A", beats: ["a", "b", "c", "d"].map(beat) };
  const arc = parseStoryArc(JSON.stringify({ acts: [act, act, act, act] }));
  assert.equal(arc?.acts.length, 3);
  assert.deepEqual(arc?.acts[0].beats.map((b) => b.title), ["a", "b", "c"]);
});

test("parseStoryArc skips malformed or untitled beats and empty acts instead of failing", () => {
  const raw = JSON.stringify({ acts: [
    { name: "I", beats: [null, "x", { goal: "no title" }, beat("Keep")] },
    null,
    { name: "II", beats: [] },
    { name: "III" },
  ] });
  assert.deepEqual(parseStoryArc(raw), { acts: [{ name: "I", beats: [beat("Keep")] }] });
});

test("parseStoryArc returns null for bad JSON or nothing usable", () => {
  for (const raw of ["", "not json", "null", "[]", "{}", '{"acts":"x"}', '{"acts":[]}', '{"acts":[{"name":"I","beats":[]}]}']) {
    assert.equal(parseStoryArc(raw), null, raw);
  }
});
