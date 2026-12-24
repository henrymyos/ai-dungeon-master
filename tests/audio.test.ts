import { test } from "node:test";
import assert from "node:assert/strict";

const v = (name: string, lang: string) => ({ name, lang, localService: true });
const store = new Map([["dm_tts_enabled", "1"]]);
let voices: ReturnType<typeof v>[] = [];
const spoken: string[] = [];
let onVoices: (() => void)[] = [];
const synth = {
  speaking: false,
  pending: false,
  paused: false,
  getVoices: () => voices,
  addEventListener: (_: string, f: () => void) => void onVoices.push(f),
  removeEventListener: (_: string, f: () => void) => void (onVoices = onVoices.filter((x) => x !== f)),
  resume() {},
  cancel() {},
  speak: (u: { text: string }) => void spoken.push(u.text),
};
Object.assign(globalThis, {
  window: { speechSynthesis: synth, localStorage: { getItem: (k: string) => store.get(k) ?? null } },
  SpeechSynthesisUtterance: class {
    constructor(public text: string) {}
  },
});
const load = import("../lib/speech");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a narration that waits for the voice list is read once, and not after Stop", async () => {
  const { speak, cancelSpeech } = await load;
  speak("The door opens.");
  voices = [v("Samantha", "en-US")];
  onVoices.forEach((f) => f());
  await wait(300);
  assert.deepEqual(spoken, ["The door opens."]);

  synth.speaking = true; // stuck engine: the next line is deferred
  speak("A wolf howls.");
  cancelSpeech();
  await wait(150);
  assert.equal(spoken.length, 1);
});

test("the narrator is an English voice, never a novelty one", async () => {
  const { pickVoice } = await load;
  voices = [v("Albert", "en-US"), v("Reed (German)", "de-DE"), v("Thomas (Enhanced)", "fr-FR"), v("Daniel", "en-GB")];
  onVoices.forEach((f) => f());
  assert.equal(pickVoice()?.name, "Daniel");
});

test("a fade starts from the level playing now", async () => {
  const { fadeTo } = await import("../lib/ambient");
  const calls: unknown[][] = [];
  const param = {
    value: 0.8,
    cancelScheduledValues: (...a: unknown[]) => calls.push(["cancel", ...a]),
    setValueAtTime: (...a: unknown[]) => calls.push(["set", ...a]),
    linearRampToValueAtTime: (...a: unknown[]) => calls.push(["ramp", ...a]),
  };
  fadeTo(param as unknown as AudioParam, 0, 100, 2.5);
  assert.deepEqual(calls, [["cancel", 100], ["set", 0.8, 100], ["ramp", 0, 102.5]]);
});

test("sound wakes on a tap or on coming back, sleeps while the page is hidden", async () => {
  const { followPage } = await import("../lib/audio-wake");
  const on = new Map<string, () => void>();
  const page = { hidden: false, addEventListener: (k: string, f: () => void) => void on.set(k, f) };
  Object.assign(globalThis, { document: page });
  Object.assign(window, { addEventListener: page.addEventListener });
  const ctx = { state: "suspended", resume: async () => void (ctx.state = "running"), suspend: async () => void (ctx.state = "suspended") };
  let wanted = false;
  followPage(ctx as unknown as AudioContext, () => wanted);
  on.get("click")!();
  assert.equal(ctx.state, "suspended"); // nothing to play: stay asleep
  wanted = true;
  on.get("click")!();
  assert.equal(ctx.state, "running");
  page.hidden = true;
  on.get("visibilitychange")!();
  assert.equal(ctx.state, "suspended");
  page.hidden = false;
  on.get("visibilitychange")!();
  assert.equal(ctx.state, "running");
});
