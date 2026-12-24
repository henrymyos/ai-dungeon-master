import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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

// The first list of adventures can mount the chat with one already picked. An empty box there
// would be saved over the draft. Rendered in a child process: this one runs React's server build.
test("a chat that mounts on an adventure starts with its draft", () => {
  const html = execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=commonjs",
      "-e",
      `globalThis.sessionStorage = { getItem: (k) => (k === "aidm:draft:a" ? "I open the door" : null) };
       const { createElement: h } = require("react");
       const { DmChat } = require("./components/dm-chat.tsx");
       const { ToastProvider } = require("./components/toast.tsx");
       const chat = h(DmChat, { campaignId: "a", campaignTitle: "A", shareToken: null, world: null });
       console.log(require("react-dom/server").renderToString(h(ToastProvider, null, chat)));`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(html.match(/<textarea[^>]*>(.*?)<\/textarea>/)?.[1], "I open the door");
});
