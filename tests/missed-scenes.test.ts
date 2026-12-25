import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pictureUrl } from "../lib/pictures";

process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "stub";
process.env.DEFAULT_USER_ID = "22222222-2222-4222-8222-222222222222";

const ID = "11111111-1111-4111-8111-111111111111";
const scene = (image_prompt: string, image_url = pictureUrl(image_prompt, 1, 1, "a")) =>
  ({ location: "Keep", mood: "tense", image_prompt, image_url });

test("opening a story stores the scenes that were refused when they were drawn", async (t) => {
  const jobs: (() => Promise<void>)[] = [];
  t.mock.method(createRequire(import.meta.url)("next/server"), "after", (job: () => Promise<void>) => jobs.push(job));
  t.mock.method(console, "warn", () => {});
  const drawn: string[] = [];
  const patched: { url: string; scene: ReturnType<typeof scene> }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://image.pollinations.ai/")) {
      drawn.push(decodeURIComponent(url));
      // Still refused, so it has to stay as it is and not hold up the older one.
      return url.includes("harbour") ? new Response("{}", { status: 402 }) : new Response(new Uint8Array([1]));
    }
    if (url.includes("/storage/")) return Response.json(url.includes("/list/") ? [] : { Key: "k" });
    if (init?.method === "PATCH") {
      patched.push({ url, scene: JSON.parse(String(init.body)).scene });
      return Response.json([]);
    }
    if (url.includes("dm_campaigns")) return Response.json({ id: ID });
    // Newest first, as the route asks for them.
    return Response.json([
      { id: 5, role: "assistant", content: "e", scene: scene("harbour") },
      { id: 4, role: "assistant", content: "d", scene: null },
      { id: 3, role: "assistant", content: "c", scene: scene("tower", "http://stub.test/stored.jpg") },
      { id: 2, role: "user", content: "b", scene: { before: { hp: 3 } } },
      { id: 1, role: "assistant", content: "a", scene: scene("keep") },
    ]);
  });

  const { GET } = await import("../app/api/campaigns/[id]/messages/route");
  const open = () => GET(new Request("http://app.test"), { params: Promise.resolve({ id: ID }) });
  assert.equal((await open()).status, 200);
  assert.equal(drawn.length, 0, "the story isn't kept waiting for its pictures");
  assert.equal(jobs.length, 1);
  await jobs[0]();
  assert.deepEqual(drawn.map((u) => u.match(/prompt\/(\w+)/)?.[1]), ["harbour", "keep"], "newest first, only the missed ones");
  assert.equal(patched.length, 1);
  assert.match(patched[0].url, /id=eq\.1$/);
  assert.match(patched[0].scene.image_url, /\/storage\/.+\/scenes\//);
  assert.equal(patched[0].scene.location, "Keep", "the rest of the scene is kept");

  await open();
  assert.equal(jobs.length, 1, "a page that polls doesn't ask for them again each time");
});
