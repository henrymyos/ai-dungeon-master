import { test } from "node:test";
import assert from "node:assert/strict";
import { PICTURE_HOST, pictureUrl, storeImage } from "../lib/pictures";

const realFetch = globalThis.fetch;
const quiet = async (fn: () => Promise<void>) => {
  const warn = console.warn;
  console.warn = () => {};
  try { await fn(); } finally { console.warn = warn; globalThis.fetch = realFetch; }
};

test("the same prompt and seed source always give the same address, on the host the retry looks for", () => {
  const url = pictureUrl("a keep, 50% ruined?", 512, 640, "adventure-1");
  assert.equal(url, pictureUrl("a keep, 50% ruined?", 512, 640, "adventure-1"));
  assert.ok(url.startsWith(`${PICTURE_HOST}prompt/a%20keep%2C%2050%25%20ruined%3F?width=512&height=640&`));
  const seed = (u: string) => new URL(u).searchParams.get("seed");
  assert.equal(seed(pictureUrl("a keep with a shield", 512, 640, "adventure-1")), seed(url), "new gear, same seed");
  assert.notEqual(seed(pictureUrl("a keep", 512, 640, "adventure-2")), seed(url));
});

test("storeImage returns the public URL only when the upload worked", () =>
  quiet(async () => {
    const bucket = (error: { message: string } | null) => ({
      upload: async () => ({ error }),
      getPublicUrl: (p: string) => ({ data: { publicUrl: `https://s/${p}` } }),
    });
    globalThis.fetch = (async () => new Response(new Uint8Array([1]))) as typeof fetch;
    assert.equal(await storeImage(bucket(null), "c/a.jpg", "https://t/x", "T"), "https://s/c/a.jpg");
    assert.equal(await storeImage(bucket({ message: "nope" }), "c/a.jpg", "https://t/x", "T"), null);
    globalThis.fetch = (async () => new Response("{}", { status: 402 })) as typeof fetch;
    assert.equal(await storeImage(bucket(null), "c/a.jpg", "https://t/x", "T"), null);
  }));
