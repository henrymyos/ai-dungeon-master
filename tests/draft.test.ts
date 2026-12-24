import test from "node:test";
import assert from "node:assert/strict";
import { readDraft, saveDraft } from "../lib/draft";

test("an unsent action stays with its own adventure until it is sent", () => {
  const kept = new Map<string, string>();
  Object.assign(globalThis, {
    sessionStorage: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    },
  });
  saveDraft("a", "I open the door");
  assert.equal(readDraft("a"), "I open the door");
  assert.equal(readDraft("b"), "");
  assert.equal(readDraft(null), "");
  saveDraft("a", "");
  assert.equal(kept.size, 0);
});
