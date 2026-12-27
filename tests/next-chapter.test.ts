import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub";
process.env.ANTHROPIC_API_KEY = "stub";
process.env.DEFAULT_USER_ID = "22222222-2222-4222-8222-222222222222";

const oldArc = { acts: [{ name: "Act I", beats: [{ title: "Arrival", goal: "a" }, { title: "Finale", goal: "b" }] }] };
const newArc = { acts: [{ name: "Act I", beats: [{ title: "The heir returns", goal: "c" }] }] };

const sse = (events: { type: string; [k: string]: unknown }[]) =>
  new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  });
const start = { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } };
const reply = (block: object, delta: object, stop_reason: string) =>
  sse([
    start,
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  ]);

/** One turn that starts on `beat`; the DM ends that beat, unless it is already past the last. */
async function play(t: TestContext, beat: number, arc: typeof oldArc | null = oldArc, turnsBefore = 1) {
  let later: (() => Promise<unknown>) | undefined;
  t.mock.method(createRequire(import.meta.url)("next/server"), "after", (f: () => Promise<unknown>) => { later = f; });
  let current = beat;
  let turns = 0;
  const asked: string[] = [];
  const arcs: { url: string; story_arc: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const sent = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.includes("/v1/messages")) {
      if (!sent.stream) {
        asked.push(JSON.stringify(sent.messages));
        return Response.json({ id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(newArc) }], usage: { input_tokens: 1, output_tokens: 1 } });
      }
      return ++turns === 1 && beat < 2
        ? reply({ type: "tool_use", id: "t1", name: "advance_arc", input: {} }, { type: "input_json_delta", partial_json: "{}" }, "tool_use")
        : reply({ type: "text", text: "" }, { type: "text_delta", text: "The gate closes." }, "end_turn");
    }
    if (url.includes("dm_campaigns") && init?.method === "PATCH") {
      if ("current_beat" in sent) current = sent.current_beat;
      if (sent.story_arc) arcs.push({ url, story_arc: sent.story_arc });
      return new Response(null, { status: 204 });
    }
    const one = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
    if (init?.method === "HEAD") return new Response(null, { headers: { "content-range": `*/${turnsBefore}` } });
    if (url.includes("dm_campaigns")) return Response.json({ id: 1, title: "Keep", scenario: "A keep", story_arc: arc, current_beat: current });
    if (url.includes("dm_messages") && url.includes("limit=10")) return Response.json([{ role: "assistant", content: "The gate closes." }, { role: "user", content: "Go in" }]);
    if (url.includes("dm_messages") && init?.method === "PATCH") return Response.json(one ? { id: 1 } : [{ id: 1 }]);
    return Response.json(one ? (url.includes("dm_messages") ? { id: 1 } : null) : []);
  });
  const { POST } = await import("../app/api/dm/stream/route");
  const res = await POST(new Request("http://app.test/api/dm/stream", {
    method: "POST",
    body: JSON.stringify({ campaignId: "11111111-1111-4111-8111-111111111111", action: "Go in" }),
  }));
  await res.text();
  await later!();
  return { asked: asked.filter((q) => q.includes("hidden arc")), arcs };
}

test("the turn that plays the last beat gets the next acts written behind it", async (t) => {
  const { asked, arcs } = await play(t, 1);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /PLAYER: Go in\\nDM: The gate closes/);
  assert.match(asked[0], /Arrival; Finale/);
  assert.deepEqual(arcs[0].story_arc, { acts: [...oldArc.acts, ...newArc.acts] });
  assert.match(arcs[0].url, /current_beat=eq\.2/); // an undone turn keeps the old arc
  // Two turns can write at once: the later one finds the act slot taken and changes nothing.
  assert.equal(new URL(arcs[0].url).searchParams.get("story_arc->acts->1"), "is.null");
});

test("a story already past its last beat gets them too; one still running doesn't", async (t) => {
  assert.equal((await play(t, 2)).arcs.length, 1);
  t.mock.restoreAll();
  const running = await play(t, 0);
  assert.deepEqual([running.asked.length, running.arcs.length], [0, 0]);
});

test("a story whose first arc couldn't be written gets one after a later turn", async (t) => {
  const { asked, arcs } = await play(t, 0, null);
  assert.equal(asked.length, 1);
  assert.deepEqual(arcs[0].story_arc, newArc);
  // Not over an arc that landed meanwhile.
  assert.equal(new URL(arcs[0].url).searchParams.get("story_arc->acts->0"), "is.null");
  t.mock.restoreAll();
  // On the first turn the one asked for at the start may still be on its way.
  assert.equal((await play(t, 0, null, 0)).asked.length, 0);
});
