import { test } from "node:test";
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub";
process.env.DEFAULT_USER_ID = "22222222-2222-4222-8222-222222222222";

test("usage counts every turn, past the 1000 rows one request returns", async (t) => {
  let turns = 0;
  const offsets: number[] = [];
  t.mock.method(globalThis, "fetch", async (input: unknown) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("dm_campaigns")) return Response.json([{ id: "c" }]);
    const from = Number(url.searchParams.get("offset") ?? 0);
    offsets.push(from);
    const n = Math.max(0, Math.min(1000, turns - from));
    return Response.json(Array.from({ length: n }, () => ({ input_tokens: 2, output_tokens: 1, cache_read_tokens: null, cache_creation_tokens: 0 })));
  });
  const { GET } = await import("../app/api/usage/route");
  for (const [n, want] of [[2500, [0, 1000, 2000]], [1000, [0, 1000]], [3, [0]]] as const) {
    turns = n; offsets.length = 0;
    const body = await (await GET()).json();
    assert.equal(body.turns, n);
    assert.equal(body.tokens.input_tokens, n * 2);
    assert.deepEqual(offsets, want);
  }
});
