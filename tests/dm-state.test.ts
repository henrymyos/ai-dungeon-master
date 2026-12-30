import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDynamicStateBlock, buildStaticSystemPrompt, DM_TOOLS } from "../lib/dm";
import type { DmCharacter, DmWorld } from "../lib/db";

// Pure prompt builders: no API key or database needed.
const hero: DmCharacter = {
  id: "c1",
  campaign_id: "camp",
  name: "Ash",
  class: "Rogue",
  hp: 7,
  max_hp: 10,
  attributes: { strength: 1, dexterity: 3, wits: 2 },
  inventory: [
    { item: "Rope", quantity: 1 },
    { item: "Arrow", quantity: 12 },
  ],
  skills: [{ name: "Stealth", level: 2 }],
  portrait_url: null,
  portrait_hash: null,
  backstory: "  Raised by smugglers.  ",
  created_at: "",
  updated_at: "",
};

const world: DmWorld = {
  time_minutes: 8 * 60,
  day_count: 1,
  weather: "clear",
  npcs: [],
  locations: [],
  lore: [],
  statuses: [],
  encounter: null,
  quests: [],
  arc: null,
  current_beat: 0,
  summary: null,
};

test("static prompt is stable across calls (prompt cache depends on it)", () => {
  assert.equal(buildStaticSystemPrompt(), buildStaticSystemPrompt());
});

test("empty state builds an empty block", () => {
  assert.equal(buildDynamicStateBlock(null, null), "");
  assert.equal(buildDynamicStateBlock(null, null, "   "), "");
});

test("character sheet lists HP, stats, skills, stacked items and trimmed backstory", () => {
  const out = buildDynamicStateBlock(hero, null);
  assert.match(out, /HP: 7 \/ 10/);
  assert.match(out, /STR 1 \(−5\) · DEX 3 \(−4\) · WITS 2 \(−4\)/);
  assert.match(out, /Stealth 2/);
  assert.match(out, /Carrying: Rope, Arrow \(×12\)/);
  assert.match(out, /verbatim\): Raised by smugglers\.$/m);
});

test("at 0 HP the DM is told the player is down", () => {
  assert.match(buildDynamicStateBlock({ ...hero, hp: 0 }, null), /HP: 0 \/ 10 \(down/);
  assert.doesNotMatch(buildDynamicStateBlock(hero, null), /\(down/);
  assert.match(buildStaticSystemPrompt(), /0 HP[\s\S]*Never declare a game over/);
});

test("the fixed instructions stay long enough to be cached between turns", () => {
  // 13,695 characters counted as 4,312 tokens; Haiku 4.5 caches from 4,096 (about 13,010).
  assert.ok(JSON.stringify(DM_TOOLS).length + buildStaticSystemPrompt().length >= 13_300);
});

test("bare character falls back to placeholders and skips backstory", () => {
  const out = buildDynamicStateBlock(
    { ...hero, inventory: [], skills: [], backstory: " " },
    null,
  );
  assert.match(out, /Carrying: nothing/);
  assert.match(out, /skill_name to roll_dice when relevant\): none yet/);
  assert.doesNotMatch(out, /Backstory/);
});

test("scenario comes first, then character, then world", () => {
  const out = buildDynamicStateBlock(hero, world, " Sunken city ");
  const s = out.indexOf("## Scenario");
  const c = out.indexOf("## Player character");
  const w = out.indexOf("## Current world state");
  assert.ok(s === 0 && s < c && c < w, out);
  assert.match(out, /\nSunken city\n/);
});
