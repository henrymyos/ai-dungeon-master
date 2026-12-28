import { test } from "node:test";
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub";
process.env.DEFAULT_USER_ID = "22222222-2222-4222-8222-222222222222";
const id = "11111111-1111-4111-8111-111111111111";

test("a new name or class drops the old portrait; saving with no change keeps it", async (t) => {
  const saved: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    if (init?.method === "PATCH") saved.push(JSON.parse(String(init.body)));
    return Response.json({ id, name: "Wren", class: "Rogue" });
  });
  const { PATCH } = await import("../app/api/campaigns/[id]/character/route");
  // The redraw a change starts needs a live request, so only what was saved is checked.
  const save = (b: object) =>
    PATCH(new Request("http://app.test", { method: "PATCH", body: JSON.stringify(b) }), { params: Promise.resolve({ id }) }).catch(() => null);
  assert.equal((await save({ name: "Wren", class: "Rogue" }))?.status, 200);
  assert.ok(!("portrait_url" in saved[0]) && !("name" in saved[0]) && !("hp" in saved[0]));
  await save({ name: "Ash", class: "Rogue" });
  assert.equal(saved[1].name, "Ash");
  assert.equal(saved[1].portrait_url, null);
  assert.ok(!("hp" in saved[1]));
  await save({ name: "Wren", class: "Mage" });
  assert.equal(saved[2].class, "Mage");
  assert.equal(saved[2].portrait_url, null);
});
