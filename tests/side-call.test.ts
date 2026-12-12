import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { SIDE_CALL } from "@/lib/dm";

// Every lib/ Claude call is a side call (the main DM turn streams from the route):
// without SIDE_CALL a stall runs past the route limit and can lose the turn.
test("every messages.create in lib/ passes SIDE_CALL", () => {
  for (const f of readdirSync("lib").filter((n) => n.endsWith(".ts"))) {
    const src = readFileSync(`lib/${f}`, "utf8");
    const calls = src.split("messages.create(").slice(1);
    for (const call of calls) {
      // The call ends at its first line that closes the params object: "});" or "}, opts);".
      const close = /^\s*}.*\);.*$/m.exec(call);
      assert.ok(close, `${f}: can't find the end of messages.create`);
      assert.match(close[0], /SIDE_CALL/, `${f}: messages.create without SIDE_CALL`);
    }
  }
});

// The SDK retries timed-out requests, so any retry turns the 15 s cap into 30 s + backoff
// (60 s for the arc's 30 s override), which can run the 60 s stream route out of time.
test("SIDE_CALL never retries, so its timeout is the whole wait", () => {
  assert.equal(SIDE_CALL.maxRetries, 0);
});
