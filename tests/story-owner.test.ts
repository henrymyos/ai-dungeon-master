import { test } from "node:test";
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub";
process.env.DEFAULT_USER_ID = "22222222-2222-4222-8222-222222222222";

test("someone else's story is never handed over, though it is read alongside the owner check", async (t) => {
  let mine = false;
  t.mock.method(globalThis, "fetch", async (url: unknown) => {
    if (String(url).includes("dm_messages"))
      return Response.json([{ id: 1, role: "assistant", content: "secret", scene: null }]);
    assert.match(String(url), /user_id=eq\.22222222/);
    return mine
      ? Response.json({ id: "c" })
      : Response.json({ code: "PGRST116", message: "no rows", details: null, hint: null }, { status: 406 });
  });
  const { GET } = await import("../app/api/campaigns/[id]/messages/route");
  const get = () => GET(new Request("http://app.test"), { params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }) });
  const res = await get();
  assert.equal(res.status, 404);
  assert.doesNotMatch(await res.text(), /secret/);
  mine = true;
  assert.match(await (await get()).text(), /secret/);
});
