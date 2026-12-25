import { test } from "node:test";
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub";
process.env.DEFAULT_USER_ID = "22222222-2222-4222-8222-222222222222";
const id = "11111111-1111-4111-8111-111111111111";
const params = { params: Promise.resolve({ id }) };
const body = (method: string, b: unknown) => new Request("http://app.test", { method, body: JSON.stringify(b) });

test("a rename is trimmed, checked and only touches the player's own adventure", async (t) => {
  const writes: { url: URL; body: unknown }[] = [];
  let found = [{ id }];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    writes.push({ url: new URL(String(input instanceof Request ? input.url : input)), body: JSON.parse(String(init?.body)) });
    return Response.json(found);
  });
  const { PATCH } = await import("../app/api/campaigns/[id]/route");
  for (const bad of [{}, { title: "  " }, { title: "x".repeat(121) }])
    assert.equal((await PATCH(body("PATCH", bad), params)).status, 400);
  assert.equal(writes.length, 0);
  assert.equal((await PATCH(body("PATCH", { title: "  The Bell  " }), params)).status, 200);
  assert.deepEqual(writes[0].body, { title: "The Bell" });
  assert.equal(writes[0].url.searchParams.get("user_id"), `eq.${process.env.DEFAULT_USER_ID}`);
  found = [];
  assert.equal((await PATCH(body("PATCH", { title: "Not mine" }), params)).status, 404);
});

test("undoing the first action drops the name it gave, never one the player chose", async (t) => {
  let title = "Open the door";
  let rows = [{ id: 3, role: "assistant", content: "It creaks." }, { id: 2, role: "user", content: "Open the door" }, { id: 1, role: "assistant", content: "Fog." }];
  let saved: Record<string, unknown> = {};
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const table = new URL(String(input instanceof Request ? input.url : input)).pathname.split("/").pop();
    if (init?.method === "PATCH") saved = JSON.parse(String(init.body));
    if (table === "dm_campaigns") return Response.json({ id, title, summary_through_message_id: null });
    return Response.json(rows);
  });
  const { POST } = await import("../app/api/campaigns/[id]/rewind/route");
  const undo = async () => {
    saved = {};
    assert.equal((await POST(body("POST", { expected: "Open the door" }), params)).status, 200);
    return saved.title;
  };
  assert.equal(await undo(), "A new adventure");
  title = "The Bell";
  assert.equal(await undo(), undefined);
  title = "Open the door";
  rows = [...rows.slice(0, 2), { id: 1, role: "user", content: "Open the door" }]; // not the first turn
  assert.equal(await undo(), undefined);
});
