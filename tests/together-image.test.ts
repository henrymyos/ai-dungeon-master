import { test } from "node:test";
import assert from "node:assert/strict";
import { storeImage, togetherImage } from "../lib/together-image";

const realFetch = globalThis.fetch;
const quiet = async (fn: () => Promise<void>) => {
  const warn = console.warn;
  console.warn = () => {};
  try { await fn(); } finally { console.warn = warn; globalThis.fetch = realFetch; }
};

test("togetherImage returns the temp URL, or null on non-OK / empty / throw", () =>
  quiet(async () => {
    globalThis.fetch = (async () => Response.json({ data: [{ url: "https://t/x.jpg" }] })) as typeof fetch;
    assert.equal(await togetherImage("k", "p", 1, 1, "T"), "https://t/x.jpg");
    globalThis.fetch = (async () => new Response("no", { status: 500 })) as typeof fetch;
    assert.equal(await togetherImage("k", "p", 1, 1, "T"), null);
    globalThis.fetch = (async () => Response.json({ data: [] })) as typeof fetch;
    assert.equal(await togetherImage("k", "p", 1, 1, "T"), null);
    globalThis.fetch = (async () => { throw new Error("stall"); }) as typeof fetch;
    assert.equal(await togetherImage("k", "p", 1, 1, "T"), null);
  }));

test("storeImage returns the public URL only when the upload worked", () =>
  quiet(async () => {
    const bucket = (error: { message: string } | null) => ({
      upload: async () => ({ error }),
      getPublicUrl: (p: string) => ({ data: { publicUrl: `https://s/${p}` } }),
    });
    globalThis.fetch = (async () => new Response(new Uint8Array([1]))) as typeof fetch;
    assert.equal(await storeImage(bucket(null), "c/a.jpg", "https://t/x", "T"), "https://s/c/a.jpg");
    assert.equal(await storeImage(bucket({ message: "nope" }), "c/a.jpg", "https://t/x", "T"), null);
    globalThis.fetch = (async () => new Response("", { status: 404 })) as typeof fetch;
    assert.equal(await storeImage(bucket(null), "c/a.jpg", "https://t/x", "T"), null);
  }));
