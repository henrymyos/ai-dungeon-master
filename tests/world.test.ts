import { test } from "node:test";
import assert from "node:assert/strict";
import { describeTimeOfDay, formatTime, inPlay, recalledLore, worldStateForPrompt } from "../lib/world";
import { minutesLeft, timeLeft } from "../lib/status";
import type { DmWorld } from "../lib/db";
import { activeFirst } from "../components/world-panel";

const base: DmWorld = {
  time_minutes: 8 * 60 + 5,
  day_count: 3,
  weather: "light rain",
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

test("formatTime wraps past midnight and zero-pads", () => {
  assert.equal(formatTime(0), "00:00");
  assert.equal(formatTime(8 * 60 + 5), "08:05");
  assert.equal(formatTime(23 * 60 + 59), "23:59");
  assert.equal(formatTime(1440 + 90), "01:30");
});

test("describeTimeOfDay buckets each hour boundary", () => {
  const at = (h: number) => describeTimeOfDay(h * 60);
  assert.equal(at(0), "deep night");
  assert.equal(at(5), "predawn");
  assert.equal(at(7), "early morning");
  assert.equal(at(9), "midmorning");
  assert.equal(at(12), "midday");
  assert.equal(at(14), "afternoon");
  assert.equal(at(17), "evening");
  assert.equal(at(19), "night");
  assert.equal(at(22), "late night");
  assert.equal(describeTimeOfDay(1440 + 12 * 60), "midday");
});

test("worldStateForPrompt with an empty world prints only time and weather", () => {
  assert.equal(
    worldStateForPrompt(base),
    "## Current world state\nTime: Day 3, 08:05 (early morning)\nWeather: light rain",
  );
});

const arc = {
  acts: [
    { name: "Act I", beats: [{ title: "Arrival", goal: "reach town" }] },
    { name: "Act II", beats: [{ title: "Heist", goal: "steal the key" }, { title: "Finale", goal: "escape" }] },
  ],
};

test("worldStateForPrompt shows current and next beat across acts", () => {
  const out = worldStateForPrompt({ ...base, arc, current_beat: 0 });
  assert.match(out, /Current beat \(Act I\): Arrival — reach town/);
  assert.match(out, /Next beat \(Act II\): Heist — steal the key/);
  assert.doesNotMatch(out, /last beat planned/);
});

test("worldStateForPrompt asks for an ending on the last beat, and doesn't replay it once played", () => {
  const last = worldStateForPrompt({ ...base, arc, current_beat: 2 });
  assert.match(last, /Current beat \(Act II\): Finale — escape\nThis is the last beat planned/);
  assert.doesNotMatch(last, /Next beat/);
  for (const current_beat of [3, 99]) {
    const over = worldStateForPrompt({ ...base, arc, current_beat });
    assert.match(over, /The planned story is over \(it ended with "Finale"\)/);
    assert.doesNotMatch(over, /Current beat|last beat planned/);
  }
});

test("worldStateForPrompt skips an arc with no acts", () => {
  assert.doesNotMatch(worldStateForPrompt({ ...base, arc: { acts: [] } }), /HIDDEN DM NOTES/);
});

test("worldStateForPrompt keeps closed quests apart and marks defeated enemies", () => {
  const q = (name: string, status: DmWorld["quests"][number]["status"]) =>
    ({ name, description: `${name} desc`, status }) as DmWorld["quests"][number];
  const out = worldStateForPrompt({
    ...base,
    quests: [q("Find the cat", "active"), { ...q("Old job", "completed"), notes: "The miller paid" }],
    encounter: {
      name: "Ambush",
      description: "",
      enemies: [
        { name: "Goblin", hp: 3, max_hp: 7, is_active: true, description: "" },
        { name: "Wolf", hp: 0, max_hp: 9, is_active: false, description: "grey" },
      ],
    } as unknown as DmWorld["encounter"],
  });
  assert.match(out, /- Find the cat: Find the cat desc/);
  assert.doesNotMatch(out, /Old job desc/);
  assert.match(out, /Closed quests \(.+\):\n- Old job \(completed\): The miller paid\n/);
  assert.match(out, /Active encounter: Ambush\n/);
  assert.match(out, /· Goblin \(3\/7 HP\)\n/);
  assert.match(out, /· Wolf \(defeated\) — grey/);
});

test("worldStateForPrompt caps NPCs and locations at 12", () => {
  const npcs = Array.from({ length: 15 }, (_, i) =>
    ({ name: `N${i}`, attitude: "neutral", relationship: 0, description: "d" }) as unknown as DmWorld["npcs"][number],
  );
  const out = worldStateForPrompt({ ...base, npcs });
  assert.match(out, /- N11 \(neutral, relationship 0\): d/);
  assert.doesNotMatch(out, /- N12 /);
});

test("worldStateForPrompt adds an older person or place the player names", () => {
  const recent = Array.from({ length: 12 }, (_, i) => `Guard ${i}`);
  const rows = [...recent, "Mira Thornwood", "The Old Mill", "Bo"].map((name) => ({ name, attitude: "neutral", relationship: 0, description: "d", notes: null }));
  const at = (action: string) => worldStateForPrompt({ ...base, npcs: rows, locations: rows } as unknown as DmWorld, action);
  assert.equal(at("I ride back to mira's house.").match(/- Mira Thornwood/g)?.length, 2);
  assert.match(at("Return to the mill"), /- The Old Mill/);
  // "the" alone names nothing, and part of a word is not a name.
  assert.doesNotMatch(at("I open the door"), /Old Mill|Thornwood/);
  assert.doesNotMatch(at("I admired the miller"), /Old Mill|Thornwood/);
  // One already in the recent twelve isn't listed twice.
  assert.equal(at("I greet the guard").match(/- Guard 3 \(/g)?.length, 1);
});

test("worldStateForPrompt gives the DM its own notes on people and places", () => {
  const npc = { name: "Mara", attitude: "friendly", relationship: 10, description: "innkeeper" };
  const place = { name: "Old Mill", description: "a ruin" };
  const world = (notes: string | null) =>
    worldStateForPrompt({ ...base, npcs: [{ ...npc, notes }], locations: [{ ...place, notes }] } as unknown as DmWorld);
  const out = world("Spies for the baron. ");
  assert.match(out, /- Mara .*: innkeeper \[DM notes: Spies for the baron\.\]/);
  assert.match(out, /- Old Mill: a ruin \[DM notes: Spies for the baron\.\]/);
  assert.match(out, /yours alone/);
  for (const empty of [null, " "]) assert.doesNotMatch(world(empty), /DM notes/);
});

test("the panel lists a long-running quest before errands finished since", () => {
  const q = (name: string, status: string) => ({ name, status }) as DmWorld["quests"][number];
  const quests = [q("Errand 2", "completed"), q("Rescue Mira", "active"), q("Errand 1", "failed"), q("The Drowned Bell", "active")];
  assert.deepEqual(activeFirst(quests).map((x) => x.name), ["Rescue Mira", "The Drowned Bell", "Errand 2", "Errand 1"]);
});

test("the DM is sent the 12 newest lore facts, however many the panel shows", () => {
  const lore = Array.from({ length: 30 }, (_, i) => ({ id: i, campaign_id: "c", fact: `fact ${i}.`, created_at: "" })) as DmWorld["lore"];
  const prompt = worldStateForPrompt({ ...base, lore });
  assert.equal(prompt.match(/^- fact \d+\./gm)?.length, 12);
  assert.ok(prompt.includes("fact 0.") && !prompt.includes("fact 12."));
});

test("an older lore fact comes back when the player brings it up, and only then", () => {
  const facts = [...Array.from({ length: 30 }, (_, i) => `Guard ${i} walks with the watch.`), "The baron's brother drowned at Elmsford."];
  const lore = facts.map((fact, id) => ({ id, campaign_id: "c", fact, created_at: "" })) as DmWorld["lore"];
  const at = (action: string) => worldStateForPrompt({ ...base, lore }, action).match(/^- .*/gm) ?? [];
  // Best match first, ahead of the facts that only share "with".
  assert.equal(at("I walk with Mira and ask about the baron's brother")[12], "- The baron's brother drowned at Elmsford.");
  assert.equal(at("I walk with Mira").length, 18);
  assert.equal(at("I open it").length, 12);
});

test("the DM is told about the 8 last closed quests, and nothing when none are", () => {
  const quests = Array.from({ length: 12 }, (_, i) => ({ name: `job ${i}.`, description: "", status: "failed" })) as DmWorld["quests"];
  assert.equal(worldStateForPrompt({ ...base, quests }).match(/- job \d+\. \(failed\)/g)?.length, 8);
  assert.doesNotMatch(worldStateForPrompt(base), /quests/i);
});

test("the DM and the sheet get the time left on a status, and none for one without a clock", () => {
  const now = (3 - 1) * 1440 + 8 * 60 + 5; // base: day 3, 08:05
  const at = (expires_at_minutes: number | null) => ({ name: "Blessed", kind: "buff", description: "+1.", expires_at_minutes }) as DmWorld["statuses"][number];
  assert.match(worldStateForPrompt({ ...base, statuses: [at(now + 20)] }), /^- Blessed \[buff, 20 min left\]: \+1\.$/m);
  assert.match(worldStateForPrompt({ ...base, statuses: [at(null)] }), /^- Blessed \[buff\]: \+1\.$/m);
  assert.deepEqual([180, 1440, 3000].map(timeLeft), ["3 h left", "1 day left", "2 days left"]);
  assert.equal(minutesLeft(at(now), base), 0);
});

test("the DM is told to close a fight only once every enemy is down", () => {
  const fight = (...up: boolean[]) => ({ name: "Ambush", description: null, enemies: up.map((is_active, i) => ({ name: `Goblin ${i}`, hp: 5, max_hp: 5, is_active, description: null })) }) as unknown as DmWorld["encounter"];
  assert.match(worldStateForPrompt({ ...base, encounter: fight(false, false) }), /end_encounter/);
  assert.doesNotMatch(worldStateForPrompt({ ...base, encounter: fight(false, true) }), /end_encounter/);
});

test("older lore and people are recalled by plural or singular", () => {
  assert.deepEqual(recalledLore(["A smuggler runs the docks.", "The king is ill."], "I ask about the smugglers"), ["A smuggler runs the docks."]);
  const rows = [...Array.from({ length: 12 }, (_, i) => ({ name: `Guard ${i}` })), { name: "Tom Blackwood" }, { name: "Gus" }];
  assert.deepEqual(inPlay(rows, "I visit the Blackwoods").slice(12), [{ name: "Tom Blackwood" }]);
});
