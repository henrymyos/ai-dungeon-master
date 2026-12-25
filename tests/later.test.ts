import test from "node:test";
import assert from "node:assert/strict";
import { later } from "../lib/later";

const page = new EventTarget();
Object.assign(globalThis, {
  addEventListener: page.addEventListener.bind(page),
  removeEventListener: page.removeEventListener.bind(page),
});

test("an undoable step runs once after its wait, at once when the page closes, and never after Undo", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let runs = 0;
  const step = () => later(async () => ++runs);

  const a = step();
  t.mock.timers.tick(4999);
  assert.equal(runs, 0);
  t.mock.timers.tick(1);
  assert.equal(runs, 1);
  assert.equal(await a.now(), 1); // the same run, not a second one
  assert.equal(a.cancel(), false);

  const b = step();
  assert.equal(b.cancel(), true);
  t.mock.timers.tick(9999);
  page.dispatchEvent(new Event("pagehide"));
  assert.equal(runs, 1);

  step();
  page.dispatchEvent(new Event("pagehide"));
  t.mock.timers.tick(9999);
  assert.equal(runs, 2);
});
