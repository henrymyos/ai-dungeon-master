import { test } from "node:test";
import assert from "node:assert/strict";
import { sseStream } from "../lib/sse";

test("streams events and closes when the work is done", async () => {
  const { body, finished } = sseStream(async (send) => {
    send({ type: "token", text: "hi" });
    send({ type: "done" });
  });
  assert.equal(
    await new Response(body).text(),
    'data: {"type":"token","text":"hi"}\n\ndata: {"type":"done"}\n\n',
  );
  await finished;
});

test("work finishes after the reader disconnects", async () => {
  let release!: () => void;
  const claude = new Promise<void>((r) => (release = r));
  let saved = false;
  const { body, finished } = sseStream(async (send, gone) => {
    await claude;
    send({ type: "token", text: "hi" });
    assert.equal(gone(), true);
    saved = true;
  });
  await body.cancel();
  release();
  await finished;
  assert.equal(saved, true);
});
