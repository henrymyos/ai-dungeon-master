import test from "node:test";
import assert from "node:assert/strict";
import { lateReply } from "../lib/story";

const turn = { role: "user", content: "I open the door" };
const reply = { role: "assistant", content: "It creaks." };
// Each entry answers one request; "offline" is what fetch does with no connection.
function serve(...answers: (object[] | "offline" | "500")[]) {
  let asked = 0;
  globalThis.fetch = (async () => {
    const a = answers[Math.min(asked++, answers.length - 1)];
    if (a === "offline") throw new TypeError("Failed to fetch");
    return a === "500" ? new Response("{}", { status: 500 }) : Response.json({ messages: a });
  }) as typeof fetch;
  return () => asked;
}

test("a reply that lands after the connection dropped is picked up once it's saved", async () => {
  const asked = serve("offline", "500", [turn], [turn, reply]);
  const rows = await lateReply("a", new AbortController().signal, [0, 0, 0, 0, 0]);
  assert.deepEqual(rows, [turn, reply]);
  assert.equal(asked(), 4);
});

test("it gives up when no reply is ever saved, and stops asking once aborted", async () => {
  serve([turn]);
  assert.equal(await lateReply("a", new AbortController().signal, [0, 0]), null);
  const asked = serve([turn, reply]);
  const ctrl = new AbortController();
  const late = lateReply("a", ctrl.signal, [60_000]);
  ctrl.abort();
  assert.equal(await late, null);
  assert.equal(asked(), 0);
});
