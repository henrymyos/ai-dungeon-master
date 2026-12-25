import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub";
process.env.ANTHROPIC_API_KEY = "stub";
process.env.DEFAULT_USER_ID = "22222222-2222-4222-8222-222222222222";
delete process.env.TOGETHER_API_KEY;
const id = "11111111-1111-4111-8111-111111111111";
const since = "2026-12-25T08:00:00+00:00";

const hero = { id: "c1", campaign_id: id, name: "Ash", class: "Rogue", hp: 20, max_hp: 20, attributes: {}, inventory: [{ item: "Dagger", quantity: 2 }], skills: [] };
const mira = { id: "n1", campaign_id: id, name: "Mira", description: "A smith", attitude: "friendly", relationship: 5, notes: null };
const wolf = { id: "e1", encounter_id: "f1", name: "Wolf", hp: 7, max_hp: 9, is_active: true };
const fight = { id: "f1", campaign_id: id, name: "Wolves", status: "active", outcome: null, ended_at: null };
const tables: Record<string, unknown> = {
  dm_campaigns: { id, title: "The Bell", time_minutes: 600, day_count: 2, weather: "rain", current_beat: 1, story_arc: null },
  dm_characters: hero,
  dm_npcs: [mira, { ...mira, id: "n2", name: "Old Tom" }],
  dm_encounters: fight,
  dm_enemies: [wolf],
  dm_statuses: [],
};

const use = (tid: string, name: string, input: object) => [
  { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: tid, name, input: {} } },
  { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
  { type: "content_block_stop", index: 0 },
];
const reply = (blocks: object[], stop: string) =>
  new Response(
    ([
      { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
      ...blocks,
      { type: "message_delta", delta: { stop_reason: stop }, usage: { output_tokens: 1 } },
      { type: "message_stop" },
    ] as { type: string }[]).map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );

type Write = { method: string; table: string; query: URLSearchParams; body: unknown };

test("a turn notes how things were, and undoing it puts them back", async (t) => {
  t.mock.method(createRequire(import.meta.url)("next/server"), "after", () => {});
  const writes: Write[] = [];
  let rows: object[] = [];
  let refuse = "";
  let round = 0;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.pathname.includes("/v1/messages")) {
      round++;
      if (round === 1) return reply(use("t1", "update_hp", { delta: -6, reason: "bite" }), "tool_use");
      if (round === 2) return reply(use("t2", "record_npc", { name: "mira", description: "Hurt", attitude: "hostile" }), "tool_use");
      return reply([
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "It bites." } },
        { type: "content_block_stop", index: 0 },
      ], "end_turn");
    }
    const table = url.pathname.split("/").pop()!;
    const method = init?.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      writes.push({ method, table, query: url.searchParams, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (table === refuse) return Response.json({ message: "nope" }, { status: 500 });
    }
    if (table === "dm_messages") return Response.json(method === "POST" ? { id: 8 } : rows);
    return Response.json(tables[table] ?? []);
  });

  const { POST: play } = await import("../app/api/dm/stream/route");
  const res = await play(new Request("http://app.test", { method: "POST", body: JSON.stringify({ campaignId: id, action: "I pet it" }) }));
  assert.match(await res.text(), /"done"/);
  const saves = writes.filter((w) => w.table === "dm_messages");
  // The player's row, a note per round that changed something, and only then the reply.
  assert.deepEqual(saves.map((w) => w.method), ["POST", "PATCH", "PATCH", "POST"]);
  const { scene } = saves[2].body as { scene: { before: Record<string, unknown> } };
  assert.equal((scene.before.character as typeof hero).hp, 20);
  assert.deepEqual(scene.before.npcs, [mira], "only the people this turn touched");

  const { POST: rewind } = await import("../app/api/campaigns/[id]/rewind/route");
  const undo = async () => {
    writes.length = 0;
    const r = await rewind(new Request("http://app.test", { method: "POST", body: JSON.stringify({ expected: "I pet it" }) }), { params: Promise.resolve({ id }) });
    return r.status;
  };
  const wrote = (method: string, table: string) => writes.find((w) => w.method === method && w.table === table);
  const reply9 = { id: 9, role: "assistant", content: "It bites.", scene: { location: "Den" }, created_at: since };
  const action = { id: 8, role: "user", content: "I pet it", scene: null as unknown, created_at: since };

  // An older turn, or one copied into a branch, has no note: only its words go.
  rows = [reply9, action, { id: 7, role: "user", content: "Hi", scene: null, created_at: since }];
  assert.equal(await undo(), 200);
  assert.deepEqual([...new Set(writes.map((w) => w.table))], ["dm_messages", "dm_campaigns"]);

  rows[1] = { ...action, scene };
  assert.equal(await undo(), 200);
  assert.deepEqual(wrote("PATCH", "dm_characters")!.body, { hp: 20, inventory: hero.inventory, skills: [] });
  assert.equal(wrote("PATCH", "dm_characters")!.query.get("class"), "eq.Rogue");
  assert.deepEqual(wrote("PATCH", "dm_campaigns")!.body, { time_minutes: 600, day_count: 2, weather: "rain", current_beat: 1 });
  assert.deepEqual(wrote("POST", "dm_npcs")!.body, [mira]);
  assert.deepEqual(wrote("POST", "dm_encounters")!.body, [fight]);
  assert.deepEqual(wrote("POST", "dm_enemies")!.body, [wolf]);
  // Everything the turn added goes, never without a limit in time and owner.
  const gone = writes.filter((w) => w.method === "DELETE" && w.table !== "dm_messages");
  assert.equal(gone.length, 6);
  for (const w of gone) {
    const limits = [...w.query.values()];
    assert.ok(limits.includes(`gte.${since}`), w.table);
    assert.ok(limits.includes(w.table === "dm_statuses" ? "eq.c1" : `eq.${id}`), w.table);
  }

  // A refused write leaves the turn in place, so Undo can be tried again.
  refuse = "dm_npcs";
  assert.equal(await undo(), 500);
  assert.equal(wrote("DELETE", "dm_messages"), undefined);
});
