import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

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
