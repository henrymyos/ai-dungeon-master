import { test } from "node:test";
import assert from "node:assert/strict";
import { runCoalesced } from "../lib/portrait";

const tick = () => new Promise((r) => setTimeout(r, 0));

test("polls during a run share it and queue a single rerun", async () => {
  let calls = 0;
  let release!: () => void;
  const job = () => {
    calls += 1;
    return new Promise<void>((r) => (release = r));
  };
  runCoalesced("c1", job);
  runCoalesced("c1", job);
  runCoalesced("c1", job);
  assert.equal(calls, 1);
  release();
  await tick();
  assert.equal(calls, 2); // one rerun for the three overlapping requests
  release();
  await tick();
  assert.equal(calls, 2);
  runCoalesced("c1", job); // finished, so a later request runs again
  assert.equal(calls, 3);
  release();
  await tick();
});

test("keys run independently and a failing job frees its key", async () => {
  let calls = 0;
  const fail = async () => {
    calls += 1;
    throw new Error("boom");
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    runCoalesced("a", fail);
    runCoalesced("b", fail);
    assert.equal(calls, 2);
    await tick();
    runCoalesced("a", fail);
    assert.equal(calls, 3);
    await tick();
  } finally {
    console.warn = warn;
  }
});
