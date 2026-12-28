import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub";
process.env.ANTHROPIC_API_KEY = "stub";
process.env.DEFAULT_USER_ID = "22222222-2222-4222-8222-222222222222";

const sse = (events: { type: string }[]) =>
  new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
    headers: { "Content-Type": "text/event-stream" },
  });
const scene = { location: "Keep", mood: "tense", image_prompt: "a keep" };
const sceneCall = [
  { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "x", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "set_scene", input: {} } },
  { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: JSON.stringify(scene) } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
];

test("a picture still being drawn when the DM call fails reaches the player", async (t) => {
  // after() throws outside a live request.
  t.mock.method(createRequire(import.meta.url)("next/server"), "after", () => {});
  let claudeCalls = 0;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/v1/messages")) {
      if (++claudeCalls === 1) return sse(sceneCall);
      return Response.json({ type: "error", error: { type: "invalid_request_error", message: "nope" } }, { status: 400 });
    }
    // The picture is slower than the failing call.
    if (url.includes("/storage/")) {
      await new Promise((r) => setTimeout(r, 100));
      return Response.json([]);
    }
    const one = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
    return Response.json(one ? (url.includes("dm_characters") ? null : { id: 1 }) : []);
  });

  const { POST } = await import("../app/api/dm/stream/route");
  const res = await POST(
    new Request("http://app.test/api/dm/stream", {
      method: "POST",
      body: JSON.stringify({ campaignId: "11111111-1111-4111-8111-111111111111", action: "Go in" }),
    }),
  );
  const events = (await res.text())
    .split("\n\n")
    .filter(Boolean)
    .map((e) => JSON.parse(e.slice("data: ".length)));
  assert.equal(claudeCalls, 2);
  assert.deepEqual(
    events.filter((e) => e.type !== "title").map((e) => e.event?.kind ?? e.type),
    ["set_scene", "error"],
  );
  const shown = events.find((e) => e.type === "error").message;
  assert.match(shown, /tap Retry/);
  assert.doesNotMatch(shown, /nope|400/);
});

test("a turn the DM declines without a word is an error, not silence", async (t) => {
  t.mock.method(createRequire(import.meta.url)("next/server"), "after", () => {});
  const saved: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/v1/messages"))
      return sse([
        sceneCall[0],
        { type: "message_delta", delta: { stop_reason: "refusal" }, usage: { output_tokens: 1 } } as { type: string },
        { type: "message_stop" },
      ]);
    if (init?.method === "POST" && url.includes("dm_messages")) saved.push(String(init.body));
    const one = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
    return Response.json(one ? (url.includes("dm_characters") ? null : { id: 1 }) : []);
  });
  const { POST } = await import("../app/api/dm/stream/route");
  const res = await POST(
    new Request("http://app.test/api/dm/stream", {
      method: "POST",
      body: JSON.stringify({ campaignId: "11111111-1111-4111-8111-111111111111", action: "Go in" }),
    }),
  );
  const body = await res.text();
  assert.match(body, /"type":"error","message":"The DM had no answer/);
  assert.doesNotMatch(body, /"type":"done"/);
  assert.equal(saved.length, 1, "only the player's turn is saved");
});

test("a turn whose tools ran but came back without a word is narrated, not failed", async (t) => {
  t.mock.method(createRequire(import.meta.url)("next/server"), "after", () => {});
  const asked: { tool_choice?: { type: string }; messages: { role: string }[] }[] = [];
  const saved: string[] = [];
  const wordless = [
    sceneCall[0],
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } } as { type: string },
    { type: "message_stop" },
  ];
  const words = [
    sceneCall[0],
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "The gate groans open." } },
    { type: "content_block_stop", index: 0 },
    ...wordless.slice(1),
  ] as { type: string }[];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/v1/messages")) {
      asked.push(JSON.parse(String(init?.body)));
      return sse([sceneCall, wordless, words][asked.length - 1]);
    }
    if (init?.method === "POST" && url.includes("dm_messages")) saved.push(String(init.body));
    const one = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
    return Response.json(one ? (url.includes("dm_characters") ? null : { id: 1 }) : []);
  });
  const { POST } = await import("../app/api/dm/stream/route");
  const res = await POST(
    new Request("http://app.test/api/dm/stream", {
      method: "POST",
      body: JSON.stringify({ campaignId: "11111111-1111-4111-8111-111111111111", action: "Go in" }),
    }),
  );
  const body = await res.text();
  assert.doesNotMatch(body, /"type":"error"/);
  assert.match(body, /"type":"done"/);
  assert.equal(asked.length, 3);
  assert.equal(asked[2].tool_choice?.type, "none", "the extra round can't change anything else");
  assert.equal(saved.length, 2);
  assert.match(saved[1], /The gate groans open/);
});

const text = (words: string) => [
  sceneCall[0],
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: words } },
] as { type: string }[];
const loreCall = sceneCall.map((e) =>
  e.type === "content_block_start"
    ? { ...e, content_block: { type: "tool_use", id: "t1", name: "record_lore", input: {} } }
    : e.type === "content_block_delta"
      ? { ...e, delta: { type: "input_json_delta", partial_json: '{"fact":"The gate is cursed."}' } }
      : e,
);
const overloaded = { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } as { type: string };
const end = [
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
] as { type: string }[];

/** Plays one turn with Claude answering `replies` in order. */
async function play(t: TestContext, replies: { type: string }[][]) {
  t.mock.method(createRequire(import.meta.url)("next/server"), "after", () => {});
  const asked: { tool_choice?: { type: string }; messages: { role: string; content: unknown }[] }[] = [];
  const saved: string[] = [];
  let lore = 0;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/v1/messages")) {
      asked.push(JSON.parse(String(init?.body)));
      return sse(replies[asked.length - 1]);
    }
    if (init?.method === "POST" && url.includes("dm_lore")) lore++;
    if (init?.method === "POST" && url.includes("dm_messages")) saved.push(JSON.parse(String(init.body)).content);
    // The turn's row is still there: nobody undid it.
    if (init?.method === "PATCH" && url.includes("dm_messages")) return Response.json([{ id: 1 }]);
    const one = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
    return Response.json(one ? (url.includes("dm_characters") ? null : { id: 1 }) : []);
  });
  const { POST } = await import("../app/api/dm/stream/route");
  const res = await POST(
    new Request("http://app.test/api/dm/stream", {
      method: "POST",
      body: JSON.stringify({ campaignId: "11111111-1111-4111-8111-111111111111", action: "Go in" }),
    }),
  );
  return { body: await res.text(), asked, saved, lore };
}

test("a call that breaks after a tool ran is asked again, so Retry can't apply the tool twice", async (t) => {
  const { body, asked, saved, lore } = await play(t, [
    loreCall,
    [...text("The gate groans"), overloaded],
    [...text("open."), ...end],
  ]);
  assert.doesNotMatch(body, /"type":"error"/);
  assert.match(body, /"type":"done"/);
  assert.equal(lore, 1);
  assert.deepEqual(asked[2].messages.at(-2), { role: "assistant", content: "The gate groans" });
  assert.equal(saved[1], "The gate groans open.", "the sentence goes on, not a new paragraph");
});

test("a turn that changed something ends without an error even when no words ever come", async (t) => {
  const { body, asked, saved, lore } = await play(t, [loreCall, [sceneCall[0], overloaded], [sceneCall[0], overloaded]]);
  assert.equal(asked.length, 3);
  assert.equal(lore, 1);
  assert.doesNotMatch(body, /"type":"error"/, "an error invites a Retry, which repeats the tools");
  assert.match(body, /"type":"done"/);
  assert.equal(saved.length, 2);
  assert.ok(body.includes(JSON.stringify(saved[1])), "the player sees the line that is saved");
});

test("a call that breaks on the last round is still asked again", async (t) => {
  const { body, asked, saved } = await play(t, [
    ...Array(5).fill(loreCall),
    [...text("The gate"), overloaded],
    [...text(" opens."), ...end],
  ]);
  assert.deepEqual(asked[6].messages.at(-2), { role: "assistant", content: "The gate" });
  assert.equal(asked[6].tool_choice?.type, "none", "the extra round can't change anything else");
  assert.match(body, /"type":"done"/);
  assert.match(saved[1], /The gate +opens\./);
});

test("the reply is handed over before its picture is drawn, and the picture is saved to it", async (t) => {
  t.mock.method(createRequire(import.meta.url)("next/server"), "after", () => {});
  let calls = 0;
  let drawing = () => {};
  const drawn = new Promise<void>((r) => (drawing = r));
  const patched: { url: string; body: string }[] = [];
  let recapLooked = false;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/v1/messages")) {
      if (calls++ === 0) return sse([...text("The gate opens."), ...end]);
      return Response.json({ id: "m", type: "message", role: "assistant", content: [{ type: "text", text: JSON.stringify(scene) }], usage: {} });
    }
    if (/dm_campaigns\?select=id(,|%2C)summary/.test(url)) recapLooked = true;
    if (url.includes("/storage/")) {
      await drawn;
      return Response.json([]);
    }
    if (init?.method === "PATCH" && url.includes("dm_messages")) patched.push({ url, body: String(init.body) });
    const one = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
    return Response.json(one ? (url.includes("dm_characters") ? null : { id: 7 }) : []);
  });
  const { POST } = await import("../app/api/dm/stream/route");
  const res = await POST(
    new Request("http://app.test/api/dm/stream", {
      method: "POST",
      body: JSON.stringify({ campaignId: "11111111-1111-4111-8111-111111111111", action: "Go in" }),
    }),
  );
  const reader = res.body!.getReader();
  let body = "";
  // Would hang here if the reply still waited for the picture.
  while (!body.includes('"type":"done"')) body += new TextDecoder().decode((await reader.read()).value);
  assert.doesNotMatch(body, /set_scene/);
  // A quick next turn reads the place and mood from the row, so they can't wait for the picture.
  for (let i = 0; i < 100 && !patched.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(patched.length, 1, "the scene is saved while its picture is drawn");
  assert.ok(recapLooked, "the recap doesn't wait for the picture");
  drawing();
  for (let r = await reader.read(); !r.done; r = await reader.read()) body += new TextDecoder().decode(r.value);
  assert.match(body, /set_scene/);
  assert.equal(patched.length, 2, "then once more with the stored picture");
  for (const p of patched) {
    assert.match(p.url, /id=eq\.7/);
    assert.equal(JSON.parse(p.body).scene.location, "Keep");
  }
  assert.match(JSON.parse(patched[0].body).scene.image_url, /pollinations/);
  assert.match(JSON.parse(patched[1].body).scene.image_url, /\/storage\/.+\/scenes\//);
});

test("a reply saved while its set_scene picture is drawn already has the place and mood", async (t) => {
  t.mock.method(createRequire(import.meta.url)("next/server"), "after", () => {});
  let calls = 0;
  let drawing = () => {};
  const drawn = new Promise<void>((r) => (drawing = r));
  const saved: { role: string; scene?: typeof scene & { image_url: string } }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/v1/messages")) return sse(calls++ === 0 ? sceneCall : [...text("The gate opens."), ...end]);
    if (url.includes("/storage/")) {
      await drawn;
      return Response.json([]);
    }
    if (init?.method === "POST" && url.includes("dm_messages")) {
      saved.push(JSON.parse(String(init.body)));
      if (saved.length === 2) drawing();
    }
    const one = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
    return Response.json(one ? (url.includes("dm_characters") ? null : { id: 7 }) : []);
  });
  const { POST } = await import("../app/api/dm/stream/route");
  const res = await POST(
    new Request("http://app.test/api/dm/stream", {
      method: "POST",
      body: JSON.stringify({ campaignId: "11111111-1111-4111-8111-111111111111", action: "Go in" }),
    }),
  );
  await res.text();
  assert.equal(calls, 2, "the scene isn't described a second time");
  assert.equal(saved[1].scene?.location, "Keep");
  assert.equal(saved[1].scene?.mood, "tense");
  assert.match(saved[1].scene?.image_url ?? "", /^https:/, "a reload meanwhile has a picture to show");
});

for (const table of ["dm_characters", "dm_npcs", "dm_encounters", "dm_statuses"]) {
  test(`a failed ${table} read stops the turn before Claude and leaves nothing behind`, async (t) => {
    t.mock.method(createRequire(import.meta.url)("next/server"), "after", () => {});
    const calls: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes(`/${table}`)) return Response.json({ message: "nope", code: "57014" }, { status: 400 });
      const one = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
      return Response.json(one ? { id: 1 } : []);
    });
    const { POST } = await import("../app/api/dm/stream/route");
    const res = await POST(
      new Request("http://app.test/api/dm/stream", {
        method: "POST",
        body: JSON.stringify({ campaignId: "11111111-1111-4111-8111-111111111111", action: "Go in" }),
      }),
    );
    assert.equal(res.status, 500);
    assert.match((await res.json()).error, /Couldn't read the story so far/);
    assert.ok(!calls.some((c) => c.includes("/v1/messages")), "Claude isn't asked");
    const turns = (m: string) => calls.filter((c) => c.startsWith(m) && c.includes("/dm_messages")).length;
    assert.equal(turns("POST"), turns("DELETE"), "the saved turn is taken back");
  });
}
