// Run by ../switching.test.ts in its own process: npm test loads React's server build, this needs the client one.
import assert from "node:assert/strict";
import { Window } from "happy-dom";

const page = new Window({ url: "http://localhost/" });
for (const key of ["window", "document", "sessionStorage", "localStorage", "matchMedia", "addEventListener", "removeEventListener", "requestAnimationFrame"]) {
  const value = key === "window" ? page : page[key as "document"];
  Object.defineProperty(globalThis, key, { value: typeof value === "function" ? (value as () => void).bind(page) : value, configurable: true });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// What is being read aloud right now. While not `allowed`, like an iPhone: silent until a speak() inside a tap.
let voice = "";
let inTap = false;
let allowed = true;
Object.defineProperty(page, "speechSynthesis", {
  value: {
    speaking: false, pending: false, paused: false,
    getVoices: () => [{ name: "Samantha", lang: "en-US" }],
    addEventListener() {}, resume() {},
    cancel: () => void (voice = ""),
    speak: (u: { text: string }) => {
      allowed ||= inTap;
      if (allowed) voice = u.text;
    },
  },
});
Object.assign(globalThis, { SpeechSynthesisUtterance: class { constructor(public text: string) {} } });

const sent: string[] = [];
let answerRewind = () => {};
let storyRead = Promise.resolve();
let storyDown = false;
let listDown = false;
let reply: string | ReadableStream = 'data: {"type":"token","text":"LEAKED"}\n\ndata: {"type":"done","id":9}\n\n';
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (url.endsWith("/messages")) {
    await storyRead;
    if (storyDown) return new Response("{}", { status: 500 });
    const id = url.split("/")[3];
    const turn = [["user", `${id} action`], ["assistant", `${id} reply`]];
    const rows = [...turn, ...turn]; // Two, so one is left to undo after the first undo.
    return Response.json({ messages: rows.map(([role, content], i) => ({ id: i + 1, role, content, scene: null })) });
  }
  if (url === "/api/campaigns" && !init?.method) {
    if (listDown) return new Response("{}", { status: 500 });
    return Response.json({ campaigns: [{ id: "a", title: "The old mill", updated_at: "2027-01-01T00:00:00Z" }] });
  }
  sent.push(`${url} ${init?.body}`);
  if (url.endsWith("/rewind")) {
    await new Promise<void>((go) => (answerRewind = go));
    return Response.json({ lastUserAction: "a action" });
  }
  return new Response(reply);
}) as typeof fetch;

async function main() {
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { DmChat } = await import("../../components/dm-chat");
  const { DRAWER } = await import("../../components/games-home");
  const { NewAdventureForm } = await import("../../components/new-adventure-form");
  const { ToastProvider } = await import("../../components/toast");
  const { readDraft, saveDraft } = await import("../../lib/draft");

  const pause = () => act(() => new Promise<void>((go) => setTimeout(go, 30)));
  const press = async (label: string) => {
    const button = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);
    assert.ok(button, `no "${label}" button`);
    await act(async () => {
      inTap = true;
      button.click();
      inTap = false;
    });
  };
  const type = async (label: string, text: string) => {
    const box = document.querySelector(`[aria-label="${label}"]`)!;
    // The prototype's setter: React ignores an input event whose value was set on the element itself.
    Object.getOwnPropertyDescriptor(page.HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    await act(async () => box.dispatchEvent(new page.Event("input", { bubbles: true }) as never));
  };
  const open = async (view: Parameters<typeof h>[0], props: object) => {
    document.body.innerHTML = "<div></div>";
    const root = createRoot(document.body.firstElementChild!);
    const show = (next: object) => act(async () => root.render(h(ToastProvider, null, h(view, next))));
    await show(props);
    await pause();
    return { show, close: () => act(async () => root.unmount()) };
  };
  const chat = (campaignId: string) => ({ campaignId, campaignTitle: campaignId, shareToken: null, world: null });

  localStorage.setItem("dm_display_mode", "chat");
  // Each step waits for the server to take a turn back; the player opens "b" meanwhile.
  const steps: Record<string, () => Promise<void>> = {
    send: async () => {
      await press("Undo last turn");
      await press("Send");
    },
    undo: async () => {
      await press("Undo last turn");
      await press("Undo last turn");
    },
    retry: () => press("Retry"),
  };
  for (const [name, step] of Object.entries(steps)) {
    sent.length = 0;
    sessionStorage.clear();
    saveDraft("a", name === "send" ? "I run" : "");
    const app = await open(DmChat as never, chat("a"));
    await step();
    await app.show(chat("b"));
    answerRewind();
    await pause();
    await pause();
    assert.deepEqual(sent.map((s) => s.split(" ")[0]), ["/api/campaigns/a/rewind"], `${name}: nothing else is sent`);
    const log = document.querySelector("main")!.textContent!;
    assert.match(log, /(b action.*b reply.*){2}/, `${name}: the open story is whole`);
    assert.doesNotMatch(log, /LEAKED|I run|a action/, `${name}: nothing of the story that was left`);
    assert.doesNotMatch(document.body.textContent!, /Put it back/, `${name}: nor a button that would bring it here`);
    // The action isn't lost: it waits in the box of its own adventure.
    if (name !== "undo") assert.equal(readDraft("a"), name === "send" ? "I run" : "a action", name);
    await app.close();
  }

  // A draft waits in the box while its story loads: sent now, its reply would go down when the story lands.
  sent.length = 0;
  sessionStorage.clear();
  saveDraft("a", "I run");
  let landStory = () => {};
  storyRead = new Promise((go) => (landStory = go));
  const early = await open(DmChat as never, chat("a"));
  await press("Send");
  const box = document.querySelector('[aria-label="What do you do?"]')!;
  await act(async () => box.dispatchEvent(new page.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }) as never));
  assert.equal(sent.length, 0, "not before the story is there");
  landStory();
  await pause();
  await press("Send");
  await pause();
  assert.equal(sent.length, 1);
  assert.match(document.querySelector("main")!.textContent!, /a reply.*I run.*LEAKED/, "the story, the action and its reply");
  await early.close();

  // A story that couldn't be read says so: it must not pass for an empty one, or take an action.
  sent.length = 0;
  sessionStorage.clear();
  saveDraft("a", "I run");
  storyDown = true;
  const down = await open(DmChat as never, chat("a"));
  assert.match(document.querySelector('[role="alert"]')!.textContent!, /couldn't be loaded/);
  await press("Send");
  assert.equal(sent.length, 0);
  storyDown = false;
  await press("Try again");
  await pause();
  assert.equal(document.querySelector('main [role="alert"]'), null);
  assert.match(document.querySelector("main")!.textContent!, /a reply/);
  assert.equal(readDraft("a"), "I run", "the unsent action is still there");
  await down.close();

  // Edit works in both views: the old turn goes, the new words are sent in its place.
  for (const [mode, take] of [["chat", "Undo last turn"], ["cinematic", "Undo"]]) {
    localStorage.setItem("dm_display_mode", mode);
    sessionStorage.clear();
    sent.length = 0;
    const app = await open(DmChat as never, chat("a"));
    await press("Edit");
    const box = document.querySelector<HTMLTextAreaElement>('[aria-label="Edit your action"]')!;
    assert.equal(box.value, "a action", `${mode}: starts from what was written`);
    await press("Cancel");
    assert.ok(!document.querySelector('[aria-label="Edit your action"]'), `${mode}: Cancel closes it`);
    await press("Edit");
    await type("Edit your action", "I hide instead");
    await press("Save & resend");
    assert.equal(document.querySelector('[aria-label="Edit your action"]'), null, `${mode}: closed once sent`);
    answerRewind();
    await pause();
    await pause();
    assert.deepEqual(sent.map((s) => s.split(" ")[0]), ["/api/campaigns/a/rewind", "/api/dm/stream"], mode);
    assert.match(sent[1], /I hide instead/, `${mode}: the new words are sent`);
    assert.doesNotMatch(sent[1], /a action/, `${mode}: not the old ones`);
    await press(take);
    await app.close();
  }

  // The last beat of a story ends an act too: its card says both what that gave and that the story goes on.
  localStorage.setItem("dm_display_mode", "chat");
  saveDraft("a", "I go home");
  const event = { kind: "advance_arc", new_beat: 3, beat_title: null, total_beats: 3, note: null, tougher: { hp: 25, max_hp: 25 } };
  const usage = { input_tokens: 1, output_tokens: 2, cache_read_tokens: 3, cache_creation_tokens: 4 };
  reply = `data: ${JSON.stringify({ type: "tool", event })}\n\ndata: ${JSON.stringify({ type: "usage", usage })}\n\n${reply}`;
  const used: unknown[] = [];
  const ending = await open(DmChat as never, { ...chat("a"), onStreamEnd: (u: unknown) => used.push(u) });
  await press("Send");
  await pause();
  assert.match(document.body.textContent!, /The end of this story.*max HP is now 25.*Play on: a new one grows from here/);
  assert.deepEqual(used, [usage], "the reply's own count is handed on");
  await press("Retry");
  answerRewind();
  await pause();
  await pause();
  assert.deepEqual(used, [usage, undefined], "a retry took a turn away too: count again");
  await ending.close();

  // A reply read aloud stops when it's undone, left behind or answered.
  reply = 'data: {"type":"token","text":"The wolf howls."}\n\ndata: {"type":"done","id":9}\n\n';
  localStorage.setItem("dm_tts_enabled", "1");
  for (const [name, step] of Object.entries({
    undo: () => press("Undo last turn"),
    retry: () => press("Retry"),
    leave: (show: (next: object) => Promise<void>) => show(chat("b")),
    answer: async () => {
      await type("What do you do?", "I run");
      reply = 'data: {"type":"error","message":"No."}\n\n';
      await press("Send");
    },
  })) {
    sessionStorage.clear();
    saveDraft("a", "I listen");
    const app = await open(DmChat as never, chat("a"));
    await press("Send");
    await pause();
    assert.equal(voice, "The wolf howls.", name);
    await step(app.show);
    assert.equal(voice, "", `${name}: the voice stops`);
    await app.close();
  }
  localStorage.setItem("dm_tts_enabled", "0");

  // Turning the voice on reads the reply on screen, but not one that is still being written.
  sessionStorage.clear();
  voice = "";
  const listen = await open(DmChat as never, chat("a"));
  await press("Unmute narration");
  assert.equal(voice, "a reply", "read at once");
  await press("Mute narration");
  assert.equal(voice, "", "and stopped");
  await type("What do you do?", "I run");
  let endReply = () => {};
  reply = new ReadableStream({
    start(c) {
      const send = (s: string) => c.enqueue(new TextEncoder().encode(s));
      send('data: {"type":"token","text":"Half a"}\n\n');
      endReply = () => {
        send(`data: ${JSON.stringify({ type: "tool", event })}\n\n`); // Its card splits the reply in two.
        send('data: {"type":"token","text":" reply."}\n\ndata: {"type":"done","id":9}\n\n');
        c.close();
      };
    },
  });
  await press("Send");
  await pause();
  allowed = false; // As if this were the page's first tap on the voice.
  await press("Unmute narration");
  assert.equal(voice, "", "not half a reply");
  endReply();
  await pause();
  assert.equal(voice, "Half a reply.");
  await press("Mute narration");
  await press("Unmute narration");
  assert.equal(voice, "Half a reply.", "both halves when asked again");
  // After a reload with the voice still on, sending is the only tap before the reply.
  allowed = false;
  reply = 'data: {"type":"token","text":"Next reply."}\n\ndata: {"type":"done","id":10}\n\n';
  await type("What do you do?", "I hide");
  await press("Send");
  await pause();
  assert.equal(voice, "Next reply.", "heard after a reload");
  await listen.close();
  localStorage.setItem("dm_tts_enabled", "0");

  // The background sound belongs to the open adventure: calm until its first scene, none without one.
  const { ambient } = await import("../../lib/ambient");
  const sounds: string[] = [];
  Object.assign(ambient, { setMood: (mood: string) => void sounds.push(mood), stop: () => void sounds.push("stop") });
  localStorage.setItem("dm_ambient_enabled", "1");
  sessionStorage.clear();
  const sound = await open(DmChat as never, chat("a"));
  assert.deepEqual(sounds, ["calm"]);
  await sound.show({ ...chat("a"), campaignId: null });
  assert.deepEqual(sounds, ["calm", "stop"]);
  await sound.close();

  // "Games" asks before it leaves an open story, and goes straight to the Game Drawer without one.
  const went: string[] = [];
  Object.defineProperty(page.location, "assign", { value: (to: string) => void went.push(to) });
  const games = async () => {
    const link = [...document.querySelectorAll("a")].find((a) => a.textContent === "Games")!;
    const click = new page.MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => link.dispatchEvent(click as never));
    return { href: link.href, asked: !!document.querySelector('[aria-label="Leave this game?"]'), stopped: click.defaultPrevented };
  };
  const leaving = await open(DmChat as never, chat("a"));
  assert.deepEqual(await games(), { href: `${DRAWER}/`, asked: true, stopped: true });
  await press("Stay");
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.deepEqual(went, []);
  await games();
  await press("Leave");
  assert.deepEqual(went, [DRAWER]);
  await leaving.show({ ...chat("a"), campaignId: null });
  assert.equal((await games()).asked, false);
  await leaving.close();

  // The landing form's adventure can still be on its way when the sidebar's form takes over.
  saveDraft("new-adventure", JSON.stringify({ scenario: "A lighthouse" }));
  const form = { onCreate: async () => true, onClose: () => {} };
  const app = await open(NewAdventureForm as never, { ...form, open: false });
  saveDraft("new-adventure", "");
  await app.show({ ...form, open: true });
  assert.equal(document.querySelector("textarea")!.value, "", "a used scenario is not offered again");

  // A class picked for a starter's story is the player's own choice: another starter must offer it back.
  const starter = async (title: string) => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent!.includes(title))!;
    await act(async () => button.click());
  };
  await starter("The midnight heist");
  await starter("The haunted lighthouse");
  assert.doesNotMatch(document.body.textContent!, /Replaced\. Undo/, "two untouched starters leave nothing to undo");
  const kept = () => JSON.parse(readDraft("new-adventure"));
  for (const next of ["The midnight heist", "The haunted lighthouse"]) {
    await starter("The midnight heist");
    await starter("Rogue"); // Opens the class list.
    await starter("Mage");
    const mine = kept();
    assert.equal(mine.cls, "Mage");
    await starter(next);
    assert.notEqual(kept().cls, "Mage");
    await press("Replaced. Undo");
    assert.deepEqual(kept(), mine, `${next}: Undo brings the class back`);
    await press("Clear");
  }
  await app.close();

  // An adventure list that never comes isn't an empty one: it says so, and a returning player stays one.
  const { default: Home } = await import("../../app/page");
  const { setTimeout: wait } = globalThis;
  Object.assign(globalThis, { setTimeout: (go: () => void, ms = 0) => wait(go, Math.min(ms, 5)) }); // The list is asked for three times, seconds apart.
  const known = "aidm:has-campaigns";
  const alert = () => document.querySelector('main [role="alert"]')?.textContent ?? "";
  for (const returning of [true, false]) {
    listDown = true;
    if (returning) localStorage.setItem(known, "1");
    else localStorage.removeItem(known);
    const home = await open(Home as never, {});
    await pause();
    await pause();
    assert.match(alert(), /couldn't be loaded.*Try again/, `returning ${returning}`);
    assert.equal(localStorage.getItem(known), returning ? "1" : null);
    assert.equal(/Begin your first adventure/.test(document.body.textContent!), !returning, "the newcomer's form is only for a newcomer");
    listDown = false;
    await press("Try again");
    await pause();
    await pause();
    assert.equal(alert(), "");
    assert.match(document.body.textContent!, /The old mill/, "the adventures are back");
    assert.equal(localStorage.getItem(known), "1");
    await home.close();
  }
  globalThis.setTimeout = wait;
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
