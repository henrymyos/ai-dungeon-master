import test from "node:test";
import assert from "node:assert/strict";
import { STARTERS, surprise } from "../lib/starters";

test("every starter fits the form and is its own story", () => {
  assert.equal(STARTERS.length, 12);
  assert.equal(new Set(STARTERS.map((s) => s.title)).size, 12);
  for (const s of STARTERS) {
    // The server trims the scenario and refuses more than 1,000 characters.
    assert.equal(s.scenario, s.scenario.trim());
    assert.ok(s.scenario.length <= 1000, s.title);
  }
  assert.deepEqual(new Set(STARTERS.map((s) => s.cls)), new Set(["Wanderer", "Fighter", "Rogue", "Mage", "Ranger"]));
});

test("Surprise me never picks the story already in the form", () => {
  for (const s of STARTERS) for (let i = 0; i < 40; i++) assert.notEqual(surprise(s.scenario), s);
  assert.ok(STARTERS.includes(surprise("my own words")));
});
