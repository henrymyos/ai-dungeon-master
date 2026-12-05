import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSceneSpec } from "../lib/scene-from-narration";

test("parseSceneSpec keeps valid fields, trimmed", () => {
  assert.deepEqual(
    parseSceneSpec('{"location":" Crypt ","mood":"tense","image_prompt":" Torchlit vault. "}'),
    { location: "Crypt", mood: "tense", image_prompt: "Torchlit vault." },
  );
});

test("parseSceneSpec falls back to calm for an unknown mood", () => {
  assert.equal(parseSceneSpec('{"location":"Inn","mood":"angry","image_prompt":"Warm hearth."}')?.mood, "calm");
});

test("parseSceneSpec returns null for bad JSON, non-objects or blank fields", () => {
  for (const raw of ["", "not json", "null", "42", '{"location":"Inn"}', '{"location":" ","image_prompt":"x"}']) {
    assert.equal(parseSceneSpec(raw), null, raw);
  }
});
