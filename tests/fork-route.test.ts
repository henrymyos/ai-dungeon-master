import { test } from "node:test";
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub";
process.env.DEFAULT_USER_ID = "22222222-2222-4222-8222-222222222222";

const AT = "2026-12-20T10:00:00.123456+00:00";
const quest = (name: string, status: string, updated_at: string) => ({ name, status, updated_at, notes: "n" });

test("a branch leaves out what happened after its message", async (t) => {
  const cutoffs: Record<string, string | null> = {};
  let quests: { name: string; status: string; notes: string | null }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const table = url.pathname.split("/").pop()!;
    if (init?.method === "POST") {
      if (table === "dm_quests") quests = JSON.parse(String(init.body));
      return Response.json(table === "dm_messages" ? [{ id: 9 }] : { id: "new" });
    }
    const since = { dm_npcs: "first_seen_at", dm_locations: "first_visited_at" }[table] ?? "created_at";
    if (!["dm_campaigns", "dm_messages", "dm_characters"].includes(table)) cutoffs[table] = url.searchParams.get(since);
    if (table === "dm_quests")
      return Response.json([
        quest("Closed later", "completed", "2026-12-20T11:00:00+00:00"),
        quest("Closed before", "failed", "2026-12-20T09:00:00+00:00"),
      ]);
    if (table === "dm_campaigns") return Response.json({ id: "src", title: "Keep", summary_through_message_id: null });
    if (table === "dm_characters") return Response.json([{ id: "c1", name: "Ash" }]);
    const one = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
    return Response.json(one ? { id: 5, created_at: AT } : []);
  });

  const { POST } = await import("../app/api/campaigns/[id]/fork-from/[msgId]/route");
  const res = await POST(new Request("http://app.test", { method: "POST" }), {
    params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111", msgId: "5" }),
  });
  assert.equal(res.status, 200);
  const lte = `lte.${AT}`;
  assert.deepEqual(cutoffs, { dm_npcs: lte, dm_locations: lte, dm_lore: lte, dm_quests: lte, dm_statuses: lte });
  assert.deepEqual(
    quests.map((q) => [q.name, q.status, q.notes]),
    [["Closed later", "active", null], ["Closed before", "failed", "n"]],
  );
});

test("a branch has the HP, items, clock and people of its message, not of today", async (t) => {
  const sent: Record<string, Record<string, unknown> | Record<string, unknown>[]> = {};
  const mira = (attitude: string) => ({ id: "n1", campaign_id: "src", name: "Mira", attitude, first_seen_at: AT });
  const before = (hp: number, over: object) => ({
    character: { class: "Rogue", hp, max_hp: 10, inventory: [{ name: "Rope", qty: 1 }], skills: [] },
    campaign: { time_minutes: 600, day_count: 1, weather: "rain", current_beat: 1 },
    statuses: [
      { id: "s1", character_id: "c1", name: "Blessed", kind: "buff", description: "d", expires_at_minutes: null, created_at: AT },
      { id: "s2", character_id: "c1", name: "Later", kind: "buff", description: "d", expires_at_minutes: null, created_at: "2026-12-20T12:00:00+00:00" },
    ],
    encounter: null, npcs: [], locations: [], quests: [], ...over,
  });
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const table = url.pathname.split("/").pop()!;
    if (init?.method === "POST") {
      sent[table] = JSON.parse(String(init.body));
      return Response.json(table === "dm_messages" ? [{ id: 9 }] : { id: "new" });
    }
    // Copied token counts would add the same turns to the visitor's cost twice.
    if (table === "dm_messages") assert.doesNotMatch(url.searchParams.get("select")!, /tokens/);
    if (url.searchParams.get("select") === "before:scene->before") {
      assert.equal(url.searchParams.get("id"), "gt.5");
      assert.equal(url.searchParams.get("order"), "id.asc");
      // Three turns later: the second made Mira hostile, the third saw her hostile.
      return Response.json([{ before: before(9, {}) }, { before: before(4, { npcs: [mira("friendly")] }) }, { before: before(2, { npcs: [mira("hostile")] }) }]);
    }
    if (table === "dm_campaigns") return Response.json({ id: "src", title: "Keep", time_minutes: 1200, day_count: 6, weather: "snow", current_beat: 4 });
    if (table === "dm_characters") return Response.json([{ id: "c1", name: "Ash", class: "Rogue", hp: 1, max_hp: 15, inventory: [] }]);
    if (table === "dm_npcs") return Response.json([mira("dead")]);
    const one = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
    return Response.json(one ? { id: 5, created_at: AT } : []);
  });

  const { POST } = await import("../app/api/campaigns/[id]/fork-from/[msgId]/route");
  const res = await POST(new Request("http://app.test", { method: "POST" }), {
    params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111", msgId: "5" }),
  });
  assert.equal(res.status, 200);
  const campaign = sent.dm_campaigns as Record<string, unknown>;
  assert.deepEqual([campaign.time_minutes, campaign.day_count, campaign.weather, campaign.current_beat], [600, 1, "rain", 1]);
  const hero = sent.dm_characters as Record<string, unknown>;
  assert.deepEqual([hero.name, hero.hp, hero.max_hp, hero.inventory], ["Ash", 9, 10, [{ name: "Rope", qty: 1 }]]);
  const [npc] = sent.dm_npcs as Record<string, unknown>[];
  assert.deepEqual([npc.attitude, npc.campaign_id, "id" in npc], ["friendly", "new", false]);
  const statuses = sent.dm_statuses as Record<string, unknown>[];
  assert.deepEqual(statuses.map((s) => [s.name, s.character_id, "id" in s]), [["Blessed", "new", false]]);
});
