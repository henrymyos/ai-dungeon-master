import { test } from "node:test";
import assert from "node:assert/strict";
import { executeTool, findItem, numberTwins, pickEnemy, trainSkill } from "../lib/tools";
import { loadDmContext } from "../lib/summarize";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub";

/** Runs one tool with every database call answered by `reply`; returns the methods used. */
async function run(t: { mock: typeof import("node:test").mock }, name: string, input: object, reply: (method: string) => Response) {
  const methods: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    methods.push(init?.method ?? "GET");
    return reply(init?.method ?? "GET");
  });
  const result = await executeTool(name, input, "11111111-1111-4111-8111-111111111111").catch((e: Error) => e);
  return { methods, result };
}
const failed = () => Response.json({ message: "nope", code: "XX000", details: null, hint: null }, { status: 400 });

for (const tool of ["add_item", "remove_item"]) {
  test(`${tool}: a failed inventory read never overwrites the inventory`, async (t) => {
    const { methods, result } = await run(t, tool, { item: "Rope" }, failed);
    assert.ok(result instanceof Error);
    assert.ok(!methods.includes("PATCH"), methods.join());
  });
}

test("removing an item the player doesn't hold tells the DM what they do hold", async (t) => {
  const pack = () => Response.json({ inventory: [{ item: "Pine torch", quantity: 2 }] });
  const { methods, result } = await run(t, "remove_item", { item: "Torch" }, pack);
  assert.match((result as Error).message, /no "Torch".*Pine torch/);
  assert.ok(!methods.includes("PATCH"), methods.join());
});

test("paying more than the player has takes nothing and tells the DM the real amount", async (t) => {
  const pack = () => Response.json({ inventory: [{ item: "Gold coins", quantity: 12 }] });
  const { methods, result } = await run(t, "remove_item", { item: "gold coins", quantity: 50 }, pack);
  assert.match((result as Error).message, /only 12 "Gold coins", not 50/);
  assert.ok(!methods.includes("PATCH"), methods.join());
});

test("a price over 999 is checked and paid in full", async (t) => {
  const inventories: unknown[] = [];
  let purse = 1200;
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    if (init?.method === "PATCH") inventories.push(JSON.parse(String(init.body)).inventory);
    return Response.json({ inventory: [{ item: "Gold coins", quantity: purse }] });
  });
  // The paid-in-full result isn't checked: the portrait redraw after it needs a live request.
  const pay = () => executeTool("remove_item", { item: "gold coins", quantity: 1500 }, "11111111-1111-4111-8111-111111111111").catch((e: Error) => e);
  assert.match(((await pay()) as Error).message, /only 1200 "Gold coins", not 1500/);
  assert.deepEqual(inventories, []);
  purse = 2000;
  await pay();
  assert.deepEqual(inventories, [[{ item: "Gold coins", quantity: 500 }]]);
});

test("a reward over 999 pays in full, onto the pile the player already has", async (t) => {
  const inventories: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    if (init?.method === "PATCH") inventories.push(JSON.parse(String(init.body)).inventory);
    return Response.json({ inventory: [{ item: "Gold coin", quantity: 5 }] });
  });
  // As above, the result isn't checked: the portrait redraw needs a live request.
  await executeTool("add_item", { item: "gold coins", quantity: 1500 }, "11111111-1111-4111-8111-111111111111").catch(() => {});
  assert.deepEqual(inventories, [[{ item: "Gold coin", quantity: 1505 }]]);
});

test("findItem takes singular for plural, the exact name first, and never another item", () => {
  const pack = ["Arrow", "Pine torch", "Healing berries", "Axe", "Silver key", "Potion of healing", "Glass vial", "Torches"].map((item) => ({ item, quantity: 1 }));
  const find = (name: string) => findItem(pack, name)?.item;
  assert.deepEqual(
    ["arrows", "pine torches", "Healing berry", "axes", "Silver keys", "potions of healing", "glass vials", "torch"].map(find),
    ["Arrow", "Pine torch", "Healing berries", "Axe", "Silver key", "Potion of healing", "Glass vial", "Torches"],
  );
  for (const other of ["Fire arrow", "Key", "Glass", "Potion", ""]) assert.equal(find(other), undefined, other);
  assert.equal(findItem([{ item: "Arrows", quantity: 5 }, { item: "Arrow", quantity: 20 }], "arrow")?.quantity, 20);
});

test("findItem tells look-alike items apart and pairs pie with pies, both ways", () => {
  const same = (a: string, b: string) => [[a, b], [b, a]].map(([held, name]) => !!findItem([{ item: held, quantity: 1 }], name));
  for (const [a, b] of [["Cap", "Cape"], ["Cap", "Capes"], ["Plan", "Plane"], ["Princes", "Princess"], ["Cloak", "Cloves"]]) assert.deepEqual(same(a, b), [false, false], `${a}/${b}`);
  for (const [a, b] of [["Pie", "Pies"], ["Cookie", "Cookies"], ["Cape", "Capes"], ["Healing berry", "Healing berries"], ["Glass", "Glasses"], ["Potato", "Potatoes"], ["Throwing knife", "Throwing knives"], ["Leaf", "Leaves"], ["Cuff", "Cuffs"], ["Spellbook (battered)", "Spellbooks (battered)"]])
    assert.deepEqual(same(a, b), [true, true], `${a}/${b}`);
});

test("a d20 check adds the attribute's modifier and the skill; other dice and unknown attributes don't", async (t) => {
  const sheet = () => Response.json({ skills: [{ name: "Stealth", level: 2 }], attributes: { strength: 7, dexterity: 14, wits: 11 } });
  const bonus = async (input: Record<string, unknown>) => {
    const r = (await run(t, "roll_dice", { sides: 20, reason: "sneak", ...input }, sheet)).result as { total: number; rolls: number[] };
    return r.total - r.rolls.reduce((a, b) => a + b, 0);
  };
  assert.equal(await bonus({ attribute: "dexterity", skill_name: "Stealth" }), 4);
  assert.equal(await bonus({ attribute: "strength" }), -2);
  assert.equal(await bonus({ attribute: "wits" }), 0);
  assert.equal(await bonus({ attribute: "strength", sides: 6 }), 0);
  assert.equal(await bonus({ attribute: "strength", count: 2 }), 0);
  assert.equal(await bonus({ attribute: "toString" }), 0);
});

test("a skill roll whose skill can't be read fails instead of dropping the bonus", async (t) => {
  const { result } = await run(t, "roll_dice", { sides: 20, reason: "sneak", skill_name: "Stealth" }, failed);
  assert.ok(result instanceof Error);
});

for (const [tool, method] of [["update_quest_status", "PATCH"], ["clear_status_effect", "DELETE"]]) {
  // One reply serves both reads: the character row ({ id }) and the list of names.
  const rows = (m: string) => Response.json(m === "GET" ? [{ id: 1, name: "Find the Lost Sword" }] : []);
  test(`${tool}: a near-miss name is an error listing the real ones`, async (t) => {
    const { methods, result } = await run(t, tool, { name: "Lost Sword", status: "completed" }, rows);
    assert.match((result as Error).message, /no .*"Lost Sword".*Find the Lost Sword/);
    assert.ok(!methods.includes(method), methods.join());
  });
  test(`${tool}: the right name, in any case, still works`, async (t) => {
    // The result isn't checked: clearing a status then redraws the portrait, which needs a live request.
    const { methods } = await run(t, tool, { name: "find the lost sword", status: "completed" }, rows);
    assert.ok(methods.includes(method), methods.join());
  });
}

test("taking on a quest that was closed makes it active again", async (t) => {
  const sent: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    if (init?.method === "PATCH") sent.push(String(init.body));
    return Response.json([{ id: 1, name: "Find the Lost Sword" }]);
  });
  await executeTool("record_quest", { name: "find the lost sword", description: "It's missing again." }, "11111111-1111-4111-8111-111111111111");
  assert.equal(JSON.parse(sent[0]).status, "active");
  assert.equal(JSON.parse(sent[0]).notes, null, "how it ended the first time is no longer true");
  // Closed again, the World panel shows the new ending without a reload.
  const event = await executeTool("update_quest_status", { name: "Find the Lost Sword", status: "failed", notes: " It sank. " }, "11111111-1111-4111-8111-111111111111");
  assert.deepEqual(event, { kind: "update_quest_status", name: "Find the Lost Sword", status: "failed", notes: "It sank." });
  assert.equal(JSON.parse(sent[1]).notes, "It sank.");
  // Reopened by status, the old ending goes too: closed without notes, it would be shown as the new one.
  const reopened = await executeTool("update_quest_status", { name: "Find the Lost Sword", status: "active", notes: "It washed ashore." }, "11111111-1111-4111-8111-111111111111");
  assert.equal(JSON.parse(sent[2]).notes, null);
  assert.deepEqual(reopened, { kind: "update_quest_status", name: "Find the Lost Sword", status: "active" });
});

test("a failed write is an error, not a reported success", async (t) => {
  const { result } = await run(t, "update_hp", { delta: -3, reason: "slash" }, (m) =>
    m === "GET" ? Response.json({ hp: 10, max_hp: 10 }) : failed(),
  );
  assert.ok(result instanceof Error);
});

test("pickEnemy prefers the exact name, then a substring, and skips the fallen", () => {
  const foes = [
    { name: "Goblin Archer", is_active: true },
    { name: "Goblin", is_active: true },
    { name: "Wolf", is_active: false },
  ];
  assert.equal(pickEnemy(foes, "goblin")?.name, "Goblin");
  assert.equal(pickEnemy(foes, "archer")?.name, "Goblin Archer");
  assert.equal(pickEnemy(foes, "the Goblin Archer")?.name, "Goblin Archer");
  assert.equal(pickEnemy(foes, "Wolf"), undefined);
  assert.equal(pickEnemy(null, "Wolf"), undefined);
  const cult = [{ name: "Cult Sorcerer", is_active: true }, { name: "Orc Raider", is_active: true }];
  assert.equal(pickEnemy(cult, "Orc")?.name, "Orc Raider");
  assert.equal(pickEnemy(cult, "sorc")?.name, "Cult Sorcerer");
  // The last blow named a goblin already down: nobody else takes it.
  const band = [{ name: "Goblin 1", is_active: false }, { name: "Goblin 10", is_active: true }];
  assert.equal(pickEnemy(band, "Goblin 1"), undefined);
  assert.equal(pickEnemy(band, "goblin")?.name, "Goblin 10");
});

test("a failed history read is an error, not an empty story", async (t) => {
  t.mock.method(globalThis, "fetch", async () => failed());
  await assert.rejects(loadDmContext("11111111-1111-4111-8111-111111111111", { summary: "Before…", cursor: 3 }));
});

for (const tool of ["damage_enemy", "defeat_enemy"]) {
  test(`${tool}: a wrong name is an error listing the enemies still standing`, async (t) => {
    // One reply serves both reads: the encounter row ({ id }) and the enemies.
    let reads = 0;
    const rows = () =>
      Response.json(reads++ ? [{ id: 2, name: "Grey Wolf", hp: 4, max_hp: 9, is_active: true }, { id: 3, name: "Bandit", hp: 0, max_hp: 9, is_active: false }] : [{ id: 1 }]);
    const { methods, result } = await run(t, tool, { name: "Bandit", amount: 3 }, rows);
    assert.match((result as Error).message, /"Bandit".*Existing: Grey Wolf\./);
    assert.ok(!methods.includes("PATCH"), methods.join());
  });
}

test("advance_arc before the arc is written doesn't use up its first beat", async (t) => {
  const { methods, result } = await run(t, "advance_arc", {}, () => Response.json({ current_beat: 0, story_arc: null }));
  assert.match((result as Error).message, /no story arc yet/);
  assert.ok(!methods.includes("PATCH"), methods.join());
});

test("the last beat of an act raises max HP once; other beats and a finished story don't", async (t) => {
  const beats = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Beat ${i}`, goal: "" }));
  const story_arc = { acts: [{ name: "I", beats: beats(2) }, { name: "II", beats: beats(3) }] };
  for (const [current_beat, raised] of [[0, false], [1, true], [2, false], [4, true], [5, false]] as const) {
    const { methods, result } = await run(t, "advance_arc", {}, () => Response.json({ current_beat, story_arc, hp: 3, max_hp: 20 }));
    assert.deepEqual((result as { tougher?: object }).tougher, raised ? { hp: 8, max_hp: 25 } : undefined, `beat ${current_beat}`);
    assert.equal(methods.filter((m) => m === "PATCH").length, raised ? 2 : 1);
  }
});

test("a beat that couldn't be saved gives the act's HP back, so asking again doesn't pay twice", async (t) => {
  const beats = [{ title: "Only", goal: "" }];
  const hero = { hp: 3, max_hp: 20 };
  let down = true;
  t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    const campaigns = String(url).includes("/dm_campaigns");
    if (init?.method !== "PATCH") return Response.json(campaigns ? { current_beat: 0, story_arc: { acts: [{ name: "I", beats }] } } : hero);
    if (campaigns && down) return failed();
    if (!campaigns) {
      const { hp, max_hp } = JSON.parse(String(init.body));
      Object.assign(hero, { hp, max_hp });
    }
    return new Response(null, { status: 204 });
  });
  const advance = () => executeTool("advance_arc", {}, "11111111-1111-4111-8111-111111111111");
  await assert.rejects(advance, /nope/);
  assert.deepEqual(hero, { hp: 3, max_hp: 20 });
  down = false;
  await advance();
  assert.deepEqual(hero, { hp: 8, max_hp: 25 });
});

test("enemies that share a name are told apart, so hits don't scatter between them", () => {
  const names = (list: string[]) => numberTwins(list.map((name) => ({ name }))).map((e) => e.name);
  assert.deepEqual(names(["Goblin", "Wolf", "goblin"]), ["Goblin 1", "Wolf", "goblin 2"]);
  assert.deepEqual(names(["Goblin", "Goblin Archer"]), ["Goblin", "Goblin Archer"]);
  // Reinforcements never take a name that is already in the fight.
  const join = (list: string[], taken: string[]) => numberTwins(list.map((name) => ({ name })), taken).map((e) => e.name);
  assert.deepEqual(join(["Goblin"], ["goblin"]), ["Goblin 2"]);
  assert.deepEqual(join(["Goblin", "Goblin", "Wolf"], ["Goblin 1", "Goblin 2"]), ["Goblin 3", "Goblin 4", "Wolf"]);
});

test("reinforcements join the fight under way; without the flag, or without a fight, a new one starts", async (t) => {
  for (const [joins, active, started] of [[true, true, false], [true, false, true], [false, true, true]]) {
    const writes: { method: string; table: string; body: unknown }[] = [];
    t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const table = new URL(String(url)).pathname.split("/").pop()!;
      if (method === "GET") return Response.json(active ? [{ id: "old", name: "Ambush", dm_enemies: [{ name: "Goblin" }] }] : []);
      writes.push({ method, table, body: JSON.parse(String(init?.body)) });
      return Response.json(table === "dm_encounters" && method === "POST" ? { id: "new" } : null);
    });
    const event = await executeTool(
      "start_encounter",
      { name: "Second wave", joins_current: joins, enemies: [{ name: "Goblin", hp: 7 }] },
      "11111111-1111-4111-8111-111111111111",
    );
    assert.equal(writes.some((w) => w.table === "dm_encounters"), started);
    const [enemy] = writes.find((w) => w.table === "dm_enemies")!.body as { encounter_id: string; name: string }[];
    assert.deepEqual([enemy.encounter_id, enemy.name], started ? ["new", "Goblin"] : ["old", "Goblin 2"]);
    assert.deepEqual("encounter" in event && [event.encounter, event.joined], started ? ["Second wave", undefined] : ["Ambush", true]);
  }
});

test("a skill goes up one level, a new one starts at 1, and 5 is the top", () => {
  const skills = [{ name: "Stealth", level: 3 }, { name: "Arcana", level: 5 }];
  assert.deepEqual(trainSkill(skills, "stealth")?.skills, [{ name: "Stealth", level: 4 }, skills[1]]);
  assert.deepEqual(trainSkill(skills, "Climbing")?.skills.at(-1), { name: "Climbing", level: 1 });
  assert.equal(trainSkill(skills, "Arcana"), null);
});

test("finishing a quest raises a skill once, not again when a Retry finishes it again", async (t) => {
  for (const [before, wrote] of [["active", true], ["completed", false]] as const) {
    const bodies: string[] = [];
    t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
      if (init?.method === "PATCH") bodies.push(String(init.body));
      // The quest list, then the character row.
      return Response.json(
        String(_url).includes("dm_quests")
          ? [{ id: 1, name: "Find the Lost Sword", status: before }]
          : { skills: [{ name: "Stealth", level: 3 }] },
      );
    });
    const event = await executeTool(
      "update_quest_status",
      { name: "Find the Lost Sword", status: "completed", skill: "stealth" },
      "11111111-1111-4111-8111-111111111111",
    );
    assert.equal("skill" in event && event.skill?.level, wrote ? 4 : false);
    assert.equal(bodies.some((b) => b.includes("skills")), wrote);
  }
});

for (const broken of ["GET", "PATCH"]) {
  test(`a failed skill ${broken} leaves the quest open, so finishing it again still pays`, async (t) => {
    const questWrites: string[] = [];
    t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (String(url).includes("dm_quests")) {
        if (method === "PATCH") questWrites.push(String(init?.body));
        return Response.json([{ id: 1, name: "Find the Lost Sword", status: "active" }]);
      }
      return method === broken ? failed() : Response.json({ skills: [{ name: "Stealth", level: 3 }] });
    });
    await assert.rejects(
      executeTool(
        "update_quest_status",
        { name: "Find the Lost Sword", status: "completed", skill: "stealth" },
        "11111111-1111-4111-8111-111111111111",
      ),
    );
    assert.deepEqual(questWrites, []);
  });
}

test("a lore fact is written once, however often the DM records it", async (t) => {
  for (const [rows, writes] of [[[], true], [[{ id: 7 }], false]] as const) {
    const { methods, result } = await run(t, "record_lore", { fact: "The river runs 100% uphill." }, (m) => Response.json(m === "GET" ? rows : null));
    assert.deepEqual(result, { kind: "record_lore", fact: "The river runs 100% uphill." });
    assert.equal(methods.includes("POST"), writes, methods.join());
  }
});

test("a place named again with \"the\" updates its row instead of adding a second", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    urls.push(`${init?.method ?? "GET"} ${decodeURIComponent(String(url))}`);
    return Response.json([{ id: "l1", name: "Rusty Tankard" }]);
  });
  const event = await executeTool("record_location", { name: "The Rusty Tankard", description: "Loud." }, "11111111-1111-4111-8111-111111111111");
  assert.deepEqual(event, { kind: "record_location", name: "Rusty Tankard", description: "Loud.", isNew: false });
  assert.match(urls[0].replaceAll("+", " "), /name=ilike\.%rusty tankard/);
  assert.match(urls[1], /^PATCH .*id=eq\.l1/);
});

test("the pack holds one pile of a thing the DM names with an article", () => {
  assert.equal(findItem([{ item: "Iron key", quantity: 1 }], "the iron key")?.item, "Iron key");
});

test("someone whose real name comes out keeps their row and gets the new name", async (t) => {
  const record = async (known: string[], input: object) => {
    const writes: { method: string; url: string; body: Record<string, unknown> }[] = [];
    t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
      const query = new URL(String(url)).searchParams;
      if (init?.method && init.method !== "GET") {
        writes.push({ method: init.method, url: String(url), body: JSON.parse(String(init.body)) });
        return Response.json(null);
      }
      const asked = query.get("name")!.replace(/^ilike\.%/, "");
      return Response.json(known.filter((name) => name.toLowerCase().endsWith(asked)).map((name) => ({ id: name, name, relationship: 10 })));
    });
    const event = await executeTool("record_npc", { description: "Tall.", attitude: "allied", ...input }, "11111111-1111-4111-8111-111111111111");
    return { event: event as { name: string; was?: string; isNew: boolean; relationship: number }, write: writes[0] };
  };

  const told = await record(["The hooded stranger"], { name: "Captain Voss", known_as: "hooded stranger" });
  assert.deepEqual([told.event.name, told.event.was, told.event.isNew, told.event.relationship], ["Captain Voss", "The hooded stranger", false, 10]);
  assert.equal(told.write.method, "PATCH");
  assert.equal(told.write.body.name, "Captain Voss");

  // Already on record under the new name: that row is the one, and nobody is renamed.
  const both = await record(["Mira", "Captain Voss"], { name: "captain voss", known_as: "Mira" });
  assert.deepEqual([both.event.name, both.event.was, both.write.body.name], ["Captain Voss", undefined, "Captain Voss"]);

  // An old name nobody has is just a new person.
  const fresh = await record(["Mira"], { name: "Captain Voss", known_as: "the stranger" });
  assert.deepEqual([fresh.event.isNew, fresh.write.method], [true, "POST"]);
});
