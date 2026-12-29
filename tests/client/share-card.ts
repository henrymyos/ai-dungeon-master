// Run by ../share-card.test.ts in its own process: npm test loads React's server build, this needs the client one.
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const page = new Window({ url: "http://localhost/" });
for (const key of ["window", "document", "sessionStorage", "localStorage", "matchMedia", "getComputedStyle", "addEventListener", "removeEventListener", "requestAnimationFrame"]) {
  const value = key === "window" ? page : page[key as "document"];
  Object.defineProperty(globalThis, key, { value: typeof value === "function" ? (value as () => void).bind(page) : value, configurable: true });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// A canvas that only remembers the words written on it.
const written: string[] = [];
const ctx = new Proxy({} as Record<string, unknown>, {
  get: (kept, key: string) =>
    key in kept
      ? kept[key]
      : key === "measureText"
        ? (text: string) => ({ width: text.length * 10 })
        : key === "fillText"
          ? (text: string) => void written.push(text)
          : () => ({ addColorStop() {} }),
});
Object.assign(page.HTMLCanvasElement.prototype, { getContext: () => ctx, toBlob: (done: (b: Blob) => void) => done(new Blob(["png"])) });
let downloads = 0;
Object.assign(page.HTMLAnchorElement.prototype, { click: () => void downloads++ });

// A phone's share sheet that answers `refuse`, or takes the picture.
let phone = false;
let refuse: string | null = null;
const shared: string[] = [];
const wide = globalThis.matchMedia;
Object.defineProperty(globalThis, "matchMedia", {
  value: (q: string) => (q === "(pointer: coarse)" ? { matches: phone } : wide(q)),
});
Object.assign(navigator, {
  canShare: () => true,
  share: async ({ files }: { files: File[] }) => {
    if (refuse) throw new DOMException("no", refuse);
    shared.push(`${files[0].name} ${files[0].type}`);
  },
});

const world = (day_count: number, quest: string) => ({
  time_minutes: 480, day_count, weather: "clear", npcs: [], locations: [], lore: [], encounter: null, arc: null, current_beat: 0, statuses: [],
  quests: [{ id: "q", name: quest, status: "active", description: "", updated_at: "2026-12-01" }],
});
let endReply = () => {};
globalThis.fetch = (async (url: string) => {
  if (url.endsWith("/messages"))
    return Response.json({ messages: [["user", "I sleep"], ["assistant", "Dawn breaks."]].map(([role, content], id) => ({ id, role, content, scene: null })) });
  if (url.endsWith("/character")) return Response.json({ character: { name: "Wren", class: "Rogue", portrait_url: null } });
  if (url.endsWith("/world")) return Response.json({ world: world(2, "Saved quest") });
  return new Response(
    new ReadableStream({
      start: (c) => void (endReply = () => {
        c.enqueue(new TextEncoder().encode('data: {"type":"token","text":"Rain."}\n\ndata: {"type":"done","id":9}\n\n'));
        c.close();
      }),
    }),
  );
}) as typeof fetch;

async function main() {
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { DmChat } = await import("../../components/dm-chat");
  const { ToastProvider } = await import("../../components/toast");
  const { saveDraft } = await import("../../lib/draft");

  const pause = () => act(() => new Promise<void>((go) => setTimeout(go, 30)));
  const button = (label: RegExp) => {
    const found = [...document.querySelectorAll("button")].find((b) => label.test(b.getAttribute("aria-label") ?? b.textContent!));
    assert.ok(found, `no ${label} button`);
    return found;
  };
  const press = (label: RegExp) => act(async () => button(label).click());

  localStorage.setItem("dm_display_mode", "chat");
  saveDraft("a", "I wait");
  document.body.innerHTML = "<div></div>";
  // The screen's world is behind the saved one, as after a reply that finished in another tab.
  const chat = h(DmChat, { campaignId: "a", campaignTitle: "A", shareToken: null, world: world(1, "Screen quest") } as never);
  await act(async () => createRoot(document.body.firstElementChild!).render(h(ToastProvider, null, chat)));
  await pause();

  await press(/^Share$/);
  await press(/story card/);
  await pause();
  const card = written.join("\n");
  assert.match(card, /1 turn · Day 2/, "the day the saved story ends on");
  assert.match(card, /Saved quest/);
  assert.doesNotMatch(card, /Screen quest/);
  assert.match(card, /Dawn breaks\./);
  assert.deepEqual([downloads, shared.length], [1, 0], "a computer downloads it");

  phone = true;
  const saveAgain = async (answer: string | null) => {
    refuse = answer;
    await press(/story card/);
    await pause();
    return [downloads, shared.length];
  };
  assert.deepEqual(await saveAgain(null), [1, 1], "a phone gets the share sheet");
  assert.match(shared[0], /\.png image\/png$/);
  assert.deepEqual(await saveAgain("AbortError"), [1, 1], "closing the sheet saves nothing");
  assert.deepEqual(await saveAgain("NotAllowedError"), [2, 1], "a sheet that can't open falls back to the download");
  await press(/text file/);
  await pause();
  assert.deepEqual([downloads, shared.length], [3, 1], "the text file is always a download");
  phone = false;

  await press(/^Send$/);
  assert.ok(button(/^Story card: ready after this reply$/).disabled, "no card while the DM is changing the world");
  assert.ok(!button(/text file/).disabled, "the text only needs the story");
  endReply();
  await pause();
  assert.ok(!button(/^Save a story card/).disabled, "back once the reply is saved");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
