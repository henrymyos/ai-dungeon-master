"use client";

import { lazy, memo, Suspense, useEffect, useRef, useState } from "react";
import {
  ChatBubbleIcon,
  DiceIcon,
  FlameIcon,
  ImageIcon,
  MenuIcon,
  SendIcon,
  SpeakerIcon,
} from "@/components/icons";
import { GamesHome } from "@/components/games-home";
import { SceneCard } from "@/components/scene-card";
import { useToast } from "@/components/toast";
import type { DmCharacter, DmMessageRow, DmScene, DmWorld } from "@/lib/db";
import type { ToolEvent } from "@/lib/tools";
import {
  cancelSpeech,
  isTtsAvailable,
  isTtsEnabled,
  setTtsEnabled,
  speak,
  unlockSpeech,
} from "@/lib/speech";
import { ATTRIBUTE_LABEL, signed } from "@/lib/attributes";
import { ambient } from "@/lib/ambient";
import { actionIdeas } from "@/lib/ideas";
import { readDraft, saveDraft } from "@/lib/draft";
import { later, type Later } from "@/lib/later";
import { sfx } from "@/lib/sfx";
import type { Usage } from "@/lib/pricing";
import { fetchStory, lateReply, storyFileName, storyText } from "@/lib/story";
import { drawStoryCard, sharePicture, storyCard } from "@/lib/story-card";
import { useDialog } from "@/lib/use-dialog";
import { useIsClient } from "@/lib/use-is-client";

type Props = {
  campaignId: string | null;
  campaignTitle: string;
  shareToken: string | null;
  world: DmWorld | null;
  onOpenSidebar: () => void;
  onCampaignChanged?: () => void;
  onToolEvent?: (evt: ToolEvent) => void;
  /** `used`: what the turn added to the visitor's usage; without it, count again. */
  onStreamEnd?: (used?: Usage) => void;
  onShareTokenChanged?: () => void;
  onForked?: (newCampaignId: string) => void;
};

type Message =
  | {
      id: string;
      kind: "msg";
      role: "user" | "assistant";
      content: string;
      scene?: DmScene | null;
    }
  | { id: string; kind: "tool"; event: ToolEvent }
  | { id: string; kind: "scene"; scene: DmScene };

// react-markdown + remark-gfm is ~62 KB gzip, a quarter of the home page's JS.
// Loaded after hydration instead of blocking it; until it lands the text
// shows unformatted, so nothing the DM wrote is ever hidden.
const loadMarkdown = () => import("@/components/markdown-answer");
const LazyMarkdown = lazy(() => loadMarkdown().then((m) => ({ default: m.MarkdownAnswer })));

// memo: every streamed frame re-renders the whole log, and re-parsing each past
// message with it cost seconds on a long adventure.
const MarkdownAnswer = memo(function MarkdownAnswer({ text }: { text: string }) {
  return (
    <Suspense
      fallback={<div className="text-zinc-100 narration text-sm leading-relaxed my-2 whitespace-pre-wrap">{text}</div>}
    >
      <LazyMarkdown text={text} />
    </Suspense>
  );
});

// Expands any persisted scene into its own card directly before the
// assistant message that produced it.
function toLog(rows: DmMessageRow[]): Message[] {
  return rows.flatMap((r): Message[] => {
    const msg: Message = { id: String(r.id), kind: "msg", role: r.role, content: r.content, scene: r.scene };
    return r.scene && r.role === "assistant" ? [{ id: `s-${r.id}`, kind: "scene", scene: r.scene }, msg] : [msg];
  });
}

// Sync the ambient bed to whatever the last scene was; calm before the first one,
// or the sound of the adventure left before it goes on.
function syncMood(rows: DmMessageRow[]) {
  const last = rows.findLast((r) => r.scene && r.role === "assistant");
  if (ambient.isEnabled()) ambient.setMood(last?.scene?.mood ?? "calm");
}

export function DmChat({
  campaignId,
  campaignTitle,
  shareToken,
  world,
  onOpenSidebar,
  onCampaignChanged,
  onToolEvent,
  onStreamEnd,
  onShareTokenChanged,
  onForked,
}: Props) {
  const [shareOpen, setShareOpen] = useState(false);
  const [ttsOn, setTtsOn] = useState(false);
  const [ambientOn, setAmbientOn] = useState(false);
  const [sfxOn, setSfxOn] = useState(true);
  const [displayMode, setDisplayMode] = useState<"cinematic" | "chat">(
    "cinematic",
  );
  const ttsAvailable = isTtsAvailable();

  // Browser-only prefs (localStorage, speech API) are read on the first client
  // render after hydration, so the SSR markup still matches; state is adjusted
  // during render (per the React docs) instead of in a mount effect.
  const isClient = useIsClient();
  const [prefsRead, setPrefsRead] = useState(false);
  if (isClient && !prefsRead) {
    setPrefsRead(true);
    setTtsOn(isTtsEnabled());
    setAmbientOn(ambient.isEnabled());
    setSfxOn(sfx.isEnabled());
    const stored = window.localStorage.getItem("dm_display_mode");
    if (stored === "chat" || stored === "cinematic") setDisplayMode(stored);
  }

  function toggleSfx() {
    const next = !sfxOn;
    setSfxOn(next);
    sfx.setEnabled(next);
  }

  function toggleDisplayMode() {
    const next = displayMode === "cinematic" ? "chat" : "cinematic";
    setDisplayMode(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("dm_display_mode", next);
    }
  }

  function toggleTts() {
    const next = !ttsOn;
    setTtsOn(next);
    setTtsEnabled(next);
    if (!next) cancelSpeech();
    else if (busy) unlockSpeech(); // A reply still being written is read once it's whole.
    else speak(lastReply(messages));
  }

  function toggleAmbient() {
    const next = !ambientOn;
    setAmbientOn(next);
    ambient.setEnabled(next);
    if (next) {
      // Pick the mood from the most recent scene if any, default calm.
      const lastScene = [...messages]
        .reverse()
        .find((m) => m.kind === "scene");
      const mood = lastScene && lastScene.kind === "scene" ? lastScene.scene.mood : "calm";
      ambient.setMood(mood);
    } else {
      ambient.stop();
    }
  }
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadTry, setLoadTry] = useState(0);
  // Not "": the save below would drop the draft of an adventure that is already picked on mount.
  const [input, setInput] = useState(() => readDraft(campaignId));
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  // An undo or a branch on its way to the server. A second tap would act on the turn
  // before (the first tap already took the last one off the screen) or branch twice.
  const pendingRef = useRef(false);
  // An undone turn that can still be put back; the server hears of it a few seconds later.
  const undoneRef = useRef<Later<boolean> | null>(null);
  // Undone turns of an adventure just left, still being saved.
  const savingRef = useRef<Promise<unknown> | null>(null);
  // Goes up when an adventure is left: what still waits for the server then must not go on in the next one.
  const visitRef = useRef(0);
  const toast = useToast();

  // Each adventure has its own history and unsent action (adjusting state during render, per
  // React docs). Cleared here, or a history that fails to load leaves the last story on screen.
  const [prevCampaignId, setPrevCampaignId] = useState(campaignId);
  if (campaignId !== prevCampaignId) {
    setPrevCampaignId(campaignId);
    setMessages([]);
    setInput(readDraft(campaignId));
  }
  useEffect(() => {
    if (campaignId) saveDraft(campaignId, input);
  }, [campaignId, input]);

  // Fetch the markdown chunk now, in parallel with the history request below.
  useEffect(() => {
    void loadMarkdown();
  }, []);

  // Load this campaign's history whenever the active id changes.
  useEffect(() => {
    let cancelled = false;
    if (!campaignId) return ambient.stop();
    (async () => {
      setLoading(true);
      setLoadFailed(false);
      try {
        await savingRef.current; // Or an adventure left and reopened shows its undone turn.
        if (cancelled) return;
        const rows = await fetchStory(campaignId);
        if (cancelled) return;
        setMessages(toLog(rows));
        syncMood(rows);
      } catch {
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      visitRef.current += 1;
      // Leaving mid-reply: stop listening, or this adventure's events land in the
      // next one. The server still finishes and saves the turn.
      abortRef.current?.abort();
      cancelSpeech(); // Nor should the voice read this story over the next one.
      const undone = undoneRef.current;
      undoneRef.current = null;
      if (undone) savingRef.current = undone.now();
    };
  }, [campaignId, loadTry]);

  // Follow the reply as it's written, unless the player scrolled up to read.
  const followRef = useRef(true);
  const lastTopRef = useRef(0);
  function onScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    // Our own scrolls only go down, or stay at the end when the content shrinks.
    if (gap > 2 && el.scrollTop < lastTopRef.current) followRef.current = false;
    else if (gap < 40) followRef.current = true;
    lastTopRef.current = el.scrollTop;
  }
  useEffect(() => {
    // Not when the reply ends: that would pull a reader back down.
    if (busy || loading) followRef.current = true;
  }, [busy, loading]);
  useEffect(() => {
    if (!followRef.current) return;
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      // An animation restarted by every word would override the player's own scroll.
      behavior: busy ? "instant" : "smooth",
    });
  }, [messages, busy, loading]);

  async function send(forcedAction?: string) {
    const action = (forcedAction ?? input).trim();
    // Not without the story: when it lands it replaces the log, new reply and all.
    if (!action || busy || loading || loadFailed || pendingRef.current || !campaignId) return;

    sfx.wake();
    cancelSpeech(); // The last reply has been answered.
    unlockSpeech(); // After a reload with the voice on, this is the only tap before the next one.
    if (undoneRef.current && !(await settleUndo())) return;

    const userId = `u-${Date.now()}`;
    const dmId = `a-${Date.now()}`;
    setMessages((m) => [
      ...m,
      { id: userId, kind: "msg", role: "user", content: action },
      { id: dmId, kind: "msg", role: "assistant", content: "" },
    ]);
    if (forcedAction === undefined) setInput("");
    // On a phone the open keyboard would cover the reply.
    if (matchMedia("(pointer: coarse)").matches) composerRef.current?.blur();
    setBusy(true);
    let started = false;
    // The reply is in and saved; only its picture may still be on the way.
    let settled = false;
    let flush = () => {};
    const handBack = () => {
      setMessages((m) => m.filter((x) => x.id !== userId));
      setInput((cur) => (cur ? `${action}\n\n${cur}` : action));
    };

    // The last reply's picture, if it's still being drawn, no longer matters.
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch("/api/dm/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId, action }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        handBack(); // Refused (e.g. the hourly limit), so not saved.
        throw new Error(body.error ?? `DM call failed (${res.status})`);
      }

      started = true;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamErr: string | null = null;

      let pending = "";
      let scheduled = false;
      // Track which assistant message we're appending to, the last one that
      // got text, and the whole reply so we can speak it later without
      // reaching back into React state.
      let currentDmId = dmId;
      let lastTextId = dmId;
      let savedId: number | undefined;
      let used: Usage | undefined;
      let replyText = "";
      flush = () => {
        if (!pending) {
          scheduled = false;
          return;
        }
        const t = pending;
        pending = "";
        scheduled = false;
        const targetId = currentDmId;
        lastTextId = targetId;
        replyText += t;
        setMessages((m) =>
          m.map((msg) =>
            msg.id === targetId && msg.kind === "msg"
              ? { ...msg, content: msg.content + t }
              : msg,
          ),
        );
      };
      const schedule = () => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(flush);
      };

      const settle = () => {
        flush();
        if (savedId) currentDmId = String(savedId);
        // Clean up any trailing empty assistant card, and give the reply its
        // saved id so it can be branched from right away.
        setMessages((m) =>
          m
            .filter(
              (x) => !(x.kind === "msg" && x.role === "assistant" && x.content.length === 0),
            )
            .map((x) => (savedId && x.id === lastTextId ? { ...x, id: String(savedId) } : x)),
        );

        if (streamErr) throw new Error(streamErr);
        settled = true;
        setBusy(false);

        // Speak the whole reply. Read state via localStorage rather than the
        // captured `ttsOn` closure so toggling the speaker on/off during
        // streaming takes effect.
        if (isTtsEnabled() && replyText.trim().length > 0) {
          speak(replyText);
        }

        onCampaignChanged?.();
        // A Retry or Edit also took a turn away, so its cost can't just be added on.
        onStreamEnd?.(forcedAction === undefined ? used : undefined);
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const evt of events) {
          const line = evt.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          let parsed: {
            type: string;
            text?: string;
            message?: string;
            event?: ToolEvent;
            id?: number;
            usage?: Usage;
          };
          try {
            parsed = JSON.parse(line.slice(6));
          } catch {
            continue;
          }
          if (parsed.type === "token" && parsed.text) {
            pending += parsed.text;
            schedule();
          } else if (parsed.type === "tool" && parsed.event) {
            flush();
            const toolEvt = parsed.event;
            const isScene = toolEvt.kind === "set_scene";
            const dmIdNow = currentDmId;
            // A picture lands whenever it's drawn, often mid-sentence, so it goes
            // above the text being written instead of splitting it.
            const nextDmId = isScene
              ? dmIdNow
              : `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            setMessages((m) => {
              const out = [...m];
              const lastIdx = out.findIndex((x) => x.id === dmIdNow);
              if (isScene) {
                if (settled && lastIdx < 0) return m; // Undone since.
                out.splice(lastIdx < 0 ? out.length : lastIdx, 0, {
                  id: `sc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                  kind: "scene",
                  scene: {
                    location: toolEvt.location,
                    mood: toolEvt.mood,
                    image_prompt: toolEvt.image_prompt,
                    image_url: toolEvt.image_url,
                  },
                });
                return out;
              }
              if (
                lastIdx >= 0 &&
                out[lastIdx].kind === "msg" &&
                out[lastIdx].content.length === 0
              ) {
                out.splice(lastIdx, 1);
              }
              out.push({
                id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                kind: "tool",
                event: toolEvt,
              });
              out.push({
                id: nextDmId,
                kind: "msg",
                role: "assistant",
                content: "",
              });
              return out;
            });
            currentDmId = nextDmId;
            if (toolEvt.kind === "set_scene" && ambient.isEnabled()) {
              ambient.setMood(toolEvt.mood);
            }
            onToolEvent?.(toolEvt);
          } else if (parsed.type === "error") {
            streamErr = parsed.message ?? "DM call failed.";
          } else if (parsed.type === "usage") {
            used = parsed.usage;
          } else if (parsed.type === "done") {
            savedId = parsed.id;
            settle();
          }
        }
      }
      if (!settled) settle();
    } catch (e) {
      // Only the picture was lost, and the next turn may already be on screen.
      if (settled) return;
      // Text still waiting for a frame (none run while a phone is locked) would
      // go down with its empty card below.
      flush();
      setMessages((m) =>
        m.filter(
          (msg) =>
            !(
              msg.kind === "msg" &&
              msg.role === "assistant" &&
              msg.content.length === 0
            ),
        ),
      );
      if (started && e instanceof TypeError) {
        // The connection dropped mid-reply (a locked phone does it); the server finishes
        // and saves the turn, so fetch it. Still busy meanwhile: Stop gives up.
        toast.info("Connection lost. Fetching the DM's reply…");
        const rows = await lateReply(campaignId, ctrl.signal);
        if (ctrl.signal.aborted) return;
        if (rows) {
          setMessages(toLog(rows));
          syncMood(rows);
          if (isTtsEnabled()) speak(rows.at(-1)!.content);
          onCampaignChanged?.();
          onStreamEnd?.();
        } else toast.error("Still no reply. Reload in a moment to see if it came through.");
      } else if (e instanceof TypeError) {
        // Never got an answer (offline). Left in the story it couldn't be retried: it isn't saved.
        handBack();
        toast.error("Couldn't reach the DM. Your action is back in the box.");
      } else if (e instanceof Error && e.name !== "AbortError") {
        toast.error(e.message);
      }
    } finally {
      // A later turn may have taken over while this one's picture was drawn.
      if (abortRef.current === ctrl) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  }

  function stop() {
    abortRef.current?.abort();
    cancelSpeech();
  }

  async function rewindOnServer(id: string, expected: string): Promise<string> {
    const res = await fetch(`/api/campaigns/${id}/rewind`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected }),
      keepalive: true, // It may be sent as the page closes.
    });
    if (!res.ok) throw new Error("Rewind failed.");
    const { lastUserAction } = (await res.json()) as {
      lastUserAction: string | null;
    };
    return lastUserAction ?? expected;
  }

  /** An undone turn the server hasn't heard of yet must be gone before the next step.
   *  False when it isn't, or when the player left the adventure meanwhile. */
  async function settleUndo(): Promise<boolean> {
    if (!undoneRef.current) return true;
    const visit = visitRef.current;
    pendingRef.current = true;
    try {
      return (await undoneRef.current.now()) && visit === visitRef.current;
    } finally {
      pendingRef.current = false;
    }
  }

  /** Strip the last user + last assistant from the local message list,
   *  hit the server rewind endpoint, and return the deleted user action
   *  text so callers can replay it, or `replay` instead. Null when there is nothing to send now. */
  async function rewindLastTurn(replay?: string): Promise<string | null> {
    if (!campaignId || busy || pendingRef.current) return null;
    if (!(await settleUndo())) return null;
    // Optimistic: peel everything since the last user message off the local
    // list, and put it back if the server refuses.
    const before = messages;
    const last = before.findLastIndex((x) => x.kind === "msg" && x.role === "user");
    const item = before[last];
    if (item?.kind !== "msg") return null;
    const visit = visitRef.current;
    pendingRef.current = true;
    abortRef.current?.abort(); // The undone reply's picture.
    cancelSpeech();
    setMessages(before.slice(0, last));
    try {
      const undone = await rewindOnServer(campaignId, item.content);
      const action = replay ?? undone;
      if (visit === visitRef.current) return action;
      // The turn is gone from the server, so its action waits in this adventure's box.
      if (!readDraft(campaignId)) saveDraft(campaignId, action);
      return null;
    } catch (e) {
      if (visit === visitRef.current) setMessages(before);
      toast.error(e instanceof Error ? e.message : "Rewind failed.");
      return null;
    } finally {
      pendingRef.current = false;
    }
  }

  // Off the screen at once, and off the server when "Put it back" goes away.
  async function undo() {
    if (!campaignId || busy || pendingRef.current) return;
    if (!(await settleUndo())) return;
    const before = messages;
    const last = before.findLastIndex((x) => x.kind === "msg" && x.role === "user");
    const item = before[last];
    if (item?.kind !== "msg") return;
    abortRef.current?.abort(); // The undone reply's picture.
    cancelSpeech();
    setMessages(before.slice(0, last));
    const undone = later(async () => {
      hide();
      try {
        await rewindOnServer(campaignId, item.content);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Rewind failed.");
        if (undoneRef.current === undone) {
          undoneRef.current = null;
          setMessages(before);
        }
        return false;
      }
      if (undoneRef.current === undone) {
        undoneRef.current = null;
        onStreamEnd?.();
      }
      onCampaignChanged?.();
      return true;
    });
    const hide = toast.undoable("Turn undone.", {
      label: "Put it back",
      onClick: () => {
        if (!undone.cancel()) return;
        undoneRef.current = null;
        setMessages(before);
      },
    });
    undoneRef.current = undone;
  }

  async function retry() {
    const action = await rewindLastTurn();
    if (action) await send(action);
  }

  async function editAndResend(newText: string) {
    const trimmed = newText.trim();
    if (!trimmed) return;
    // Not undone: sending now would stack the edit on top of the old turn.
    if ((await rewindLastTurn(trimmed)) === null) return;
    await send(trimmed);
  }

  async function fork(messageId: string) {
    if (!campaignId || pendingRef.current) return;
    pendingRef.current = true;
    try {
      const res = await fetch(
        `/api/campaigns/${campaignId}/fork-from/${messageId}`,
        { method: "POST" },
      );
      if (!res.ok) {
        // Surface the server's reason (e.g. the hourly branch limit).
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Fork failed");
      }
      const { campaign } = (await res.json()) as {
        campaign: { id: string };
      };
      toast.success("Branched. Switching to the new adventure…");
      onForked?.(campaign.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Fork failed.");
    } finally {
      pendingRef.current = false;
    }
  }

  return (
    <main className="flex-1 flex flex-col min-w-0">
      <header className="px-3 sm:px-4 md:px-6 py-2 sm:py-4 short:py-1 border-b border-[var(--border)] flex max-sm:flex-wrap items-center gap-x-2 gap-y-1 sm:gap-3">
        <GamesHome ask={!!campaignId} />
        <button
          onClick={onOpenSidebar}
          className="md:hidden -ml-2 w-(--tap) h-(--tap) shrink-0 flex items-center justify-center text-[var(--muted)] hover:text-zinc-100 rounded-(--r-md)"
          aria-label="Open sidebar"
        >
          <MenuIcon className="w-5 h-5" />
        </button>
        {/* On a phone the title gets the first line to itself; the day and the buttons share the next (basis-28 is what pushes the day down there). */}
        <div className="max-sm:contents min-w-0 flex-1">
          <h1 className="max-sm:flex-1 max-sm:basis-[calc(100%-9rem)] min-w-0 text-sm font-medium break-words">
            {campaignId ? campaignTitle : "AI Dungeon Master"}
          </h1>
          {campaignId && world ? (
            <WorldChip world={world} />
          ) : (
            <p className="max-sm:flex-1 max-sm:basis-28 text-xs text-[var(--muted)]">
              {campaignId ? (
                "A foggy forest at dusk"
              ) : (
                <>
                  <span className="md:hidden">Open ☰ to pick an adventure, or start a new one</span>
                  <span className="hidden md:inline">Pick an adventure on the left, or start a new one</span>
                </>
              )}
            </p>
          )}
        </div>
        {campaignId && (
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              onClick={toggleDisplayMode}
              title={
                displayMode === "cinematic"
                  ? "Switch to chat view"
                  : "Switch to cinematic view"
              }
              aria-label="Toggle display mode"
              className="tap-hit flex items-center justify-center w-8 h-8 rounded-md border border-[var(--border)] text-[var(--muted)] hover:text-zinc-100 transition-colors"
            >
              {displayMode === "cinematic" ? (
                <ChatBubbleIcon className="w-4 h-4" />
              ) : (
                <ImageIcon className="w-4 h-4" />
              )}
            </button>
            <button
              onClick={toggleAmbient}
              title={ambientOn ? "Mute ambient" : "Play ambient soundscape"}
              aria-label={ambientOn ? "Mute ambient" : "Unmute ambient"}
              className={`tap-hit flex items-center justify-center w-8 h-8 rounded-md border transition-colors ${
                ambientOn
                  ? "border-[var(--accent)]/40 text-[var(--accent)] bg-[var(--accent)]/[0.06]"
                  : "border-[var(--border)] text-[var(--muted)] hover:text-zinc-100"
              }`}
            >
              <FlameIcon className="w-4 h-4" muted={!ambientOn} />
            </button>
            <button
              onClick={toggleSfx}
              title={sfxOn ? "Mute sound effects" : "Play sound effects"}
              aria-label={sfxOn ? "Mute sound effects" : "Unmute sound effects"}
              className={`tap-hit flex items-center justify-center w-8 h-8 rounded-md border transition-colors ${
                sfxOn
                  ? "border-[var(--accent)]/40 text-[var(--accent)] bg-[var(--accent)]/[0.06]"
                  : "border-[var(--border)] text-[var(--muted)] hover:text-zinc-100"
              }`}
            >
              <DiceIcon className="w-4 h-4" muted={!sfxOn} />
            </button>
            {ttsAvailable && (
              <button
                onClick={toggleTts}
                title={ttsOn ? "Mute narration" : "Read narration aloud"}
                aria-label={ttsOn ? "Mute narration" : "Unmute narration"}
                className={`tap-hit flex items-center justify-center w-8 h-8 rounded-md border transition-colors ${
                  ttsOn
                    ? "border-[var(--accent)]/40 text-[var(--accent)] bg-[var(--accent)]/[0.06]"
                    : "border-[var(--border)] text-[var(--muted)] hover:text-zinc-100"
                }`}
              >
                <SpeakerIcon muted={!ttsOn} className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => setShareOpen(true)}
              className="tap-hit text-xs text-[var(--muted)] hover:text-[var(--accent)] border border-[var(--border)] hover:border-[var(--accent)]/40 px-2 sm:px-2.5 py-1.5 rounded-md transition-colors"
            >
              Share
            </button>
          </div>
        )}
      </header>
      {campaignId && (
        <ShareModal
          open={shareOpen}
          campaignId={campaignId}
          campaignTitle={campaignTitle}
          shareToken={shareToken}
          writing={busy}
          onClose={() => setShareOpen(false)}
          onChange={onShareTokenChanged ?? (() => {})}
        />
      )}

      <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-4 md:px-6 py-6">
        {!campaignId ? (
          <EmptyState />
        ) : loading ? (
          <SkeletonChat />
        ) : loadFailed ? (
          <div role="alert" className="h-full flex flex-col items-center justify-center text-center">
            <p className="text-sm">This adventure couldn&apos;t be loaded. Nothing is lost.</p>
            <button
              onClick={() => setLoadTry((n) => n + 1)}
              className="mt-3 min-h-(--tap) px-4 rounded-(--r-md) bg-[var(--accent)] text-zinc-950 text-sm font-medium hover:brightness-110 transition-all"
            >
              Try again
            </button>
          </div>
        ) : displayMode === "cinematic" ? (
          <CinematicView
            messages={messages}
            busy={busy}
            onFork={fork}
            onRetry={retry}
            onUndo={undo}
            onEdit={editAndResend}
          />
        ) : (
          <ul className="max-w-3xl mx-auto space-y-4">
            {messages.map((m) => {
              if (m.kind === "tool")
                return (
                  <li key={m.id}>
                    <ToolEffectCard event={m.event} />
                  </li>
                );
              if (m.kind === "scene")
                return (
                  <li key={m.id}>
                    <SceneCard scene={m.scene} />
                  </li>
                );
              if (m.role === "user")
                return (
                  <li key={m.id} className="flex justify-end">
                    <div
                      className="max-w-[80%] rounded-2xl rounded-br-md
                                 bg-gradient-to-br from-[var(--accent)]/20 to-amber-600/10
                                 border border-[var(--accent)]/30 text-zinc-50 px-4 py-2.5 text-sm
                                 shadow-[0_4px_22px_-10px_rgba(245,158,11,0.55)]"
                    >
                      {m.content}
                    </div>
                  </li>
                );
              // Assistant message — apply streaming caret if it's the
              // last one and we're still busy.
              const isLastAssistant =
                busy &&
                messages
                  .filter((x) => x.kind === "msg" && x.role === "assistant")
                  .at(-1)?.id === m.id;
              // Persisted messages have plain-numeric ids (from dm_messages
              // bigserial); transient mid-stream ones look like "a-12345".
              const persistedId = /^\d+$/.test(m.id) ? m.id : null;
              return (
                <li key={m.id}>
                  <NarrationCard
                    content={m.content}
                    streaming={isLastAssistant}
                    onFork={persistedId ? () => fork(persistedId) : undefined}
                  />
                </li>
              );
            })}
            {!busy && (
              <LastTurn messages={messages} onUndo={undo} onRetry={retry} onEdit={editAndResend} />
            )}
          </ul>
        )}
      </div>

      {campaignId && (
        <div className="border-t border-[var(--border)] px-3 sm:px-4 pt-3 short:pt-1 safe-bottom short:flex short:items-center short:gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
            className="max-w-3xl mx-auto short:flex-1 short:min-w-0 flex items-end gap-2 bg-[#1a1410]/50 border border-[var(--border)] rounded-2xl
                       focus-within:border-[var(--accent)]/50 focus-within:shadow-[0_0_0_3px_rgba(245,158,11,0.12)]
                       transition-all px-3 py-1"
          >
            <textarea aria-label="What do you do?" ref={composerRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={2000}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="What do you do?"
              // Not disabled: that drops the focus, so every turn needed a click before typing.
              readOnly={busy}
              className="flex-1 resize-none field-sizing-content max-h-40 bg-transparent outline-none text-base py-2.5
                         placeholder:text-zinc-400 read-only:opacity-50"
            />
            {busy ? (
              <button
                type="button"
                onClick={stop}
                className="shrink-0 flex items-center justify-center w-(--tap) h-(--tap) rounded-(--r-md)
                           bg-zinc-800 text-zinc-100 border border-zinc-700
                           hover:bg-zinc-700 transition-all"
                aria-label="Stop"
                title="Stop generating"
              >
                <span className="w-2.5 h-2.5 bg-zinc-100 rounded-sm" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={loading || loadFailed || !input.trim()}
                className="shrink-0 flex items-center justify-center w-(--tap) h-(--tap) rounded-(--r-md)
                           bg-[var(--accent)] text-zinc-950
                           disabled:bg-[#2a1f15] disabled:text-zinc-600
                           hover:brightness-110 transition-all"
                aria-label="Send"
              >
                <SendIcon className="w-4 h-4" />
              </button>
            )}
          </form>
          {/* Always there, so the story doesn't jump when typing starts or a reply comes in. */}
          <div role="group" aria-label="Ideas" className="max-w-3xl mx-auto mt-1 short:m-0 short:max-w-[45%] min-h-(--tap) flex gap-2 overflow-x-auto sm:justify-center-safe">
            {(world ? actionIdeas(world, lastReply(messages)) : []).map((idea) => (
              <button
                key={idea}
                type="button"
                disabled={busy || loading || loadFailed || !!input.trim()}
                onClick={() => {
                  setInput(idea);
                  // On a phone the keyboard would cover the story; Send is right there.
                  if (matchMedia("(pointer: fine)").matches) composerRef.current?.focus();
                }}
                className="group shrink-0 min-h-(--tap) flex items-center disabled:opacity-40"
              >
                <span className="max-w-72 truncate rounded-full border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--muted)] group-enabled:group-hover:text-zinc-100">
                  {idea}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}

/** The newest reply in full: a dice roll or another tool card splits it into several messages. */
function lastReply(messages: Message[]): string {
  let reply = "";
  let answered = true;
  for (const m of messages) {
    if (m.kind !== "msg") continue;
    if (m.role === "assistant") reply = answered ? m.content : reply + m.content;
    answered = m.role === "user";
  }
  return reply;
}

function EmptyState() {
  return (
    <div className="max-w-2xl mx-auto h-full flex flex-col items-center justify-center text-center pb-12">
      <div
        className="relative w-14 h-14 rounded-2xl bg-[var(--accent)]/15 border border-[var(--accent)]/30
                   flex items-center justify-center mb-4
                   shadow-[0_0_40px_-5px_rgba(245,158,11,0.55)] text-[var(--accent)] text-2xl"
      >
        ✦
      </div>
      <h3 className="text-lg font-medium">A campfire awaits a story.</h3>
      <p className="mt-1.5 text-sm text-[var(--muted)] max-w-md">
        Start a new adventure from the <span className="md:hidden">☰ menu</span>
        <span className="hidden md:inline">sidebar</span>, or revisit one you&apos;ve
        already begun. Every action you take is saved, so you can close the
        tab and return whenever the night feels right.
      </p>
    </div>
  );
}

function SkeletonChat() {
  return (
    <div className="max-w-3xl mx-auto space-y-6 animate-pulse">
      <div className="rounded-2xl border border-[var(--border)] bg-[#1a1410]/40 px-5 py-4">
        <div className="h-3 bg-[#2a1f15] rounded w-5/6 mb-2" />
        <div className="h-3 bg-[#2a1f15] rounded w-4/6 mb-2" />
        <div className="h-3 bg-[#2a1f15] rounded w-3/6" />
      </div>
    </div>
  );
}

const WEATHER_GLYPH: Record<string, string> = {
  clear: "☀",
  cloudy: "☁",
  fog: "🌫",
  rain: "🌧",
  storm: "⛈",
  snow: "❄",
  wind: "🌬",
};

function formatTime(mins: number) {
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function WorldChip({ world }: { world: DmWorld }) {
  const glyph = WEATHER_GLYPH[world.weather] ?? "·";
  const totalBeats = world.arc
    ? world.arc.acts.reduce((a, act) => a + act.beats.length, 0)
    : 0;
  const beatNum = Math.min(world.current_beat + 1, Math.max(totalBeats, 1));
  return (
    <div className="max-sm:flex-1 max-sm:basis-28 min-w-0 mt-0.5 text-xs text-[var(--muted)] flex items-center gap-x-1.5 flex-wrap">
      <span className="text-[var(--accent)]">Day {world.day_count}</span>
      <span aria-hidden>·</span>
      <span className="font-mono tabular-nums">{formatTime(world.time_minutes)}</span>
      <span aria-hidden>·</span>
      <span title={world.weather}>
        {glyph} {world.weather}
      </span>
      {totalBeats > 0 && (
        <>
          <span aria-hidden>·</span>
          <span
            title="Hidden story arc progress"
            className="font-mono uppercase tracking-wider text-xs"
          >
            beat {beatNum}/{totalBeats}
          </span>
        </>
      )}
    </div>
  );
}

/** The last action, open for rewording: used by both views. */
function ActionEditor({
  action,
  onSave,
  onCancel,
}: {
  action: string;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(action);
  return (
    <div className="space-y-2">
      <textarea aria-label="Edit your action"
        maxLength={2000} // The server's limit. Refused after the old turn is gone, the edit would lose it.
        autoFocus
        onFocus={(e) => {
          e.target.setSelectionRange(action.length, action.length); // The end, ready to add to.
          e.target.parentElement?.scrollIntoView({ block: "nearest" }); // With its buttons.
        }}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) onSave(text);
        }}
        rows={2}
        className="w-full resize-none field-sizing-content min-h-14 max-h-60 bg-zinc-900/50 border border-[var(--border)]
                   rounded-md px-2.5 py-1.5 text-sm max-sm:text-base text-zinc-100 outline-none
                   focus:border-[var(--accent)]/50"
      />
      <div className="flex items-center justify-end gap-2 text-xs">
        <button
          onClick={onCancel}
          className="min-h-(--tap) px-3 text-[var(--muted)] hover:text-zinc-200"
        >
          Cancel
        </button>
        <button
          onClick={() => onSave(text)}
          disabled={!text.trim()}
          className="min-h-(--tap) px-3 rounded-md bg-[var(--accent)] text-zinc-950 font-medium
                     hover:brightness-110 disabled:opacity-50"
        >
          Save & resend
        </button>
      </div>
    </div>
  );
}

/** The chat view's way back from the last turn, under the story. */
function LastTurn({
  messages,
  onUndo,
  onRetry,
  onEdit,
}: {
  messages: Message[];
  onUndo: () => void;
  onRetry: () => void;
  onEdit: (newText: string) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const action = messages.findLast((m) => m.kind === "msg" && m.role === "user");
  if (action?.kind !== "msg") return null;
  // Here, not in the bubble: a long reply would put that off the screen.
  if (action.id === editingId)
    return (
      <li>
        <ActionEditor action={action.content} onCancel={() => setEditingId(null)} onSave={onEdit} />
      </li>
    );
  return (
    <li className="flex justify-end gap-2 text-sm text-[var(--muted)]">
      <button
        onClick={() => setEditingId(action.id)}
        title="Edit & resend"
        className="min-h-(--tap) rounded-full border border-[var(--border)] px-4 hover:text-[var(--accent)]"
      >
        Edit
      </button>
      <button
        onClick={onUndo}
        className="min-h-(--tap) rounded-full border border-[var(--border)] px-4 hover:text-zinc-100"
      >
        Undo last turn
      </button>
      <button
        onClick={onRetry}
        title="Reroll the DM's response with the same action"
        className="min-h-(--tap) rounded-full border border-[var(--border)] px-4 hover:text-[var(--accent)]"
      >
        Retry
      </button>
    </li>
  );
}

function CinematicView({
  messages,
  busy,
  onFork,
  onRetry,
  onUndo,
  onEdit,
}: {
  messages: Message[];
  busy: boolean;
  onFork: (msgId: string) => void;
  onRetry: () => void;
  onUndo: () => void;
  onEdit: (newText: string) => void;
}) {
  // By id: sending something else meanwhile closes the editor instead of moving it to the new turn.
  const [editingId, setEditingId] = useState<string | null>(null);
  // The "current turn" is everything since the LAST user message (inclusive).
  // If there are no user messages yet, the current turn is just the opening
  // narration.
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.kind === "msg" && m.role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  const currentTurn = lastUserIdx >= 0 ? messages.slice(lastUserIdx) : messages;

  // Latest scene anywhere in the campaign — it represents the current
  // setting even if Claude hasn't fired set_scene in a few turns.
  let latestScene: DmScene | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.kind === "scene") {
      latestScene = m.scene;
      break;
    }
    if (m.kind === "msg" && m.role === "assistant" && m.scene) {
      latestScene = m.scene;
      break;
    }
  }

  type UserMsg = { id: string; kind: "msg"; role: "user"; content: string };
  type AsstMsg = {
    id: string;
    kind: "msg";
    role: "assistant";
    content: string;
    scene?: DmScene | null;
  };
  type ToolItem = { id: string; kind: "tool"; event: ToolEvent };
  const isUser = (m: Message): m is UserMsg =>
    m.kind === "msg" && m.role === "user";
  const isAssistant = (m: Message): m is AsstMsg =>
    m.kind === "msg" && m.role === "assistant";
  const isTool = (m: Message): m is ToolItem => m.kind === "tool";

  const userAction = currentTurn.find(isUser);
  const editing = !busy && !!userAction && userAction.id === editingId;
  const toolEvents = currentTurn.filter(isTool);
  const assistant = [...currentTurn].reverse().find(isAssistant);
  const assistantPersistedId =
    assistant && /^\d+$/.test(assistant.id) ? assistant.id : null;
  // A tool event starts a new message; the reply is all of them, as it's saved.
  const reply = currentTurn.filter(isAssistant).map((m) => m.content).join("");

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {latestScene ? (
        // key: a new scene remounts the card, so its load state starts fresh.
        <SceneCard key={latestScene.image_url} scene={latestScene} />
      ) : (
        <ScenePlaceholder />
      )}

      {userAction && (
        <div className="group relative rounded-2xl bg-gradient-to-br from-[var(--accent)]/15 to-amber-600/[0.06]
                        border border-[var(--accent)]/25 text-zinc-100 px-4 py-2.5 text-sm
                        shadow-[0_4px_22px_-12px_rgba(245,158,11,0.45)]">
          <p className="text-xs uppercase tracking-wider text-[var(--accent)] mb-0.5">
            You
          </p>
          {editing ? (
            <ActionEditor
              action={userAction.content}
              onCancel={() => setEditingId(null)}
              onSave={(text) => {
                setEditingId(null);
                onEdit(text);
              }}
            />
          ) : (
            <>
              {userAction.content}
              {!busy && (
                <div className="absolute top-1.5 right-1.5 flex items-center gap-1
                                opacity-100 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                  <button
                    onClick={() => setEditingId(userAction.id)}
                    title="Edit & resend"
                    className="tap-hit text-xs uppercase tracking-wider px-1.5 py-0.5 rounded
                               text-[var(--muted)] hover:text-[var(--accent)]
                               border border-[var(--border)] hover:border-[var(--accent)]/40
                               bg-[#100c08]/80 backdrop-blur-sm"
                  >
                    Edit
                  </button>
                  <button
                    onClick={onUndo}
                    title="Undo this turn"
                    className="tap-hit text-xs uppercase tracking-wider px-1.5 py-0.5 rounded
                               text-[var(--muted)] hover:text-zinc-100
                               border border-[var(--border)] hover:border-zinc-500
                               bg-[#100c08]/80 backdrop-blur-sm"
                  >
                    Undo
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {toolEvents.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {toolEvents.map((t) => (
            <ToolEffectCard key={t.id} event={t.event} />
          ))}
        </div>
      )}

      {assistant ? (
        <div className="group relative rounded-2xl border border-[var(--border)] bg-[#1a1410]/40 px-5 py-5 overflow-hidden">
          <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--accent)]/60 to-transparent" />
          {reply.length === 0 ? (
            <div className="flex items-center gap-3 text-sm text-[var(--muted)] py-1">
              <span className="flex gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] pulse-dot" style={{ animationDelay: "0ms" }} />
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] pulse-dot" style={{ animationDelay: "200ms" }} />
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] pulse-dot" style={{ animationDelay: "400ms" }} />
              </span>
              The DM considers your action…
            </div>
          ) : (
            <div className={busy ? "narration-streaming" : undefined}>
              <MarkdownAnswer text={reply} />
            </div>
          )}
          {!busy && (
            <div
              className="absolute top-2 right-2 flex items-center gap-1
                         opacity-100 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
            >
              {userAction && (
                <button
                  onClick={onRetry}
                  title="Reroll the DM's response with the same action"
                  className="tap-hit text-xs uppercase tracking-wider px-1.5 py-0.5 rounded
                             text-[var(--muted)] hover:text-[var(--accent)]
                             border border-[var(--border)] hover:border-[var(--accent)]/40
                             bg-[#100c08]/80 backdrop-blur-sm"
                >
                  Retry
                </button>
              )}
              {assistantPersistedId && (
                <button
                  onClick={() => onFork(assistantPersistedId)}
                  title="Branch a new adventure from this moment"
                  className="tap-hit text-xs uppercase tracking-wider px-1.5 py-0.5 rounded
                             text-[var(--muted)] hover:text-[var(--accent)]
                             border border-[var(--border)] hover:border-[var(--accent)]/40
                             bg-[#100c08]/80 backdrop-blur-sm"
                >
                  Branch
                </button>
              )}
            </div>
          )}
        </div>
      ) : userAction && !busy && !editing ? (
        // An error, Stop or a closed tab before the first word: Retry lives on the reply, and there is none.
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[#1a1410]/40 px-5 py-3 text-sm text-[var(--muted)]">
          No reply from the DM yet.
          <button
            onClick={onRetry}
            className="min-h-(--tap) shrink-0 rounded-full border border-[var(--accent)]/40 px-4 font-medium text-[var(--accent)] hover:bg-[var(--accent)]/10"
          >
            Retry
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ScenePlaceholder() {
  return (
    <div className="relative rounded-2xl overflow-hidden border border-[var(--border)] bg-[#1a1410]/40 aspect-[16/9]">
      <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--accent)]/60 to-transparent" />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[var(--muted)] text-sm">
        <div
          className="relative w-12 h-12 rounded-2xl bg-[var(--accent)]/15 border border-[var(--accent)]/30
                     flex items-center justify-center text-[var(--accent)] text-xl
                     shadow-[0_0_32px_-5px_rgba(245,158,11,0.55)]"
        >
          ✦
        </div>
        <p>The scene will appear once the DM sets one.</p>
      </div>
    </div>
  );
}

function ShareModal({
  open,
  campaignId,
  campaignTitle,
  shareToken,
  writing,
  onClose,
  onChange,
}: {
  open: boolean;
  campaignId: string;
  campaignTitle: string;
  shareToken: string | null;
  /** The DM is mid-reply. */
  writing: boolean;
  onClose: () => void;
  onChange: () => void;
}) {
  const [token, setToken] = useState<string | null>(shareToken);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  // Follow the prop when the parent's token changes (adjusting state during render, per React docs).
  const [prevShareToken, setPrevShareToken] = useState(shareToken);
  if (shareToken !== prevShareToken) {
    setPrevShareToken(shareToken);
    setToken(shareToken);
  }
  const dialogRef = useDialog(open, onClose);

  if (!open) return null;

  const url = token
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/share/${token}`
    : null;

  async function generate() {
    setBusy(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/share`, {
        method: "POST",
      });
      const body = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !body.token) throw new Error(body.error ?? "failed");
      setToken(body.token);
      onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create link.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    setBusy(true);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/share`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("revoke failed");
      setToken(null);
      onChange();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't revoke link.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Couldn't copy.");
    }
  }

  async function save(type: "txt" | "png") {
    setBusy(true);
    try {
      // The server's copy, not the screen's: a reply still being written is left out whole.
      const [rows, state] = await Promise.all([
        fetchStory(campaignId),
        type === "png"
          ? Promise.all(["character", "world"].map((part) => fetch(`/api/campaigns/${campaignId}/${part}`, { cache: "no-store" })))
          : null,
      ]);
      let file = new Blob([storyText(campaignTitle, rows)], { type: "text/plain;charset=utf-8" });
      if (state) {
        if (state.some((res) => !res.ok)) throw new Error("No sheet or world");
        const [{ character }, { world }] = (await Promise.all(state.map((res) => res.json()))) as [
          { character: DmCharacter },
          { world: DmWorld },
        ];
        file = await drawStoryCard(storyCard(campaignTitle, rows, character, world));
      }
      const name = storyFileName(campaignTitle, type);
      if (type === "png" && (await sharePicture(new File([file], name, { type: "image/png" })))) return;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000); // Safari reads it after the click.
    } catch {
      toast.error("Couldn't save the story. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Share this adventure"
      className="fixed inset-0 z-50 flex items-center justify-center"
    >
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        className="relative w-[min(440px,calc(100vw-2rem))] rounded-2xl border border-[var(--border)]
                   bg-[#100c08]/95 shadow-[0_20px_60px_-10px_rgba(0,0,0,0.7)] overflow-hidden outline-none"
        onClick={(e) => e.stopPropagation()}
        // No close button to land on, and Generate would create a public link: focus the box itself.
        tabIndex={-1}
        data-autofocus
      >
        <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--accent)]/60 to-transparent" />
        <div className="px-5 py-4 border-b border-[var(--border)]">
          <h2 className="text-sm font-semibold">Share this adventure</h2>
          <p className="mt-1 text-xs text-[var(--muted)] leading-relaxed">
            Anyone with the link can read the transcript and character sheet.
            They can&apos;t add to your story or see your other campaigns.
          </p>
        </div>
        <div className="px-5 py-4 space-y-3">
          {url ? (
            <>
              <div className="flex items-stretch gap-2">
                <input aria-label="Share link"
                  readOnly
                  value={url}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 min-w-0 min-h-(--tap) bg-zinc-900/60 border border-[var(--border)] rounded-md px-3 py-2 text-xs max-sm:text-base font-mono text-zinc-100 outline-none"
                />
                <button
                  onClick={copy}
                  className="min-h-(--tap) px-3 py-2 text-xs rounded-md font-medium bg-[var(--accent)] text-zinc-950 hover:brightness-110 transition-all"
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <button
                disabled={busy}
                onClick={revoke}
                className="min-h-(--tap) text-xs text-red-400/80 hover:text-red-300 transition-colors"
              >
                Revoke link
              </button>
            </>
          ) : (
            <button
              disabled={busy}
              onClick={generate}
              className="w-full min-h-(--tap) px-3 py-2 text-sm rounded-md font-medium bg-[var(--accent)] text-zinc-950 hover:brightness-110 disabled:opacity-50 transition-all"
            >
              {busy ? "Creating…" : "Create share link"}
            </button>
          )}
          {([["png", "Save a story card (picture)"], ["txt", "Save the story as a text file"]] as const).map(([type, label]) => (
            <button
              key={type}
              // Mid-reply the saved day and quests can already be ahead of the saved story.
              disabled={busy || (writing && type === "png")}
              onClick={() => save(type)}
              className="w-full min-h-(--tap) px-3 py-2 text-sm rounded-md border border-[var(--border)] text-zinc-200 hover:border-[var(--accent)] disabled:opacity-50 transition-colors"
            >
              {writing && type === "png" ? "Story card: ready after this reply" : label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function ToolEffectCard({ event }: { event: ToolEvent }) {
  let glyph = "•";
  let title = "";
  let detail = "";
  let tone = "default";

  if (event.kind === "roll_dice") {
    glyph = "🎲";
    const advLabel =
      event.advantage === "advantage"
        ? " · ADV"
        : event.advantage === "disadvantage"
          ? " · DIS"
          : "";
    const skillLabel = event.skill_name
      ? ` · ${event.skill_name}${event.skill_bonus ? ` +${event.skill_bonus}` : ""}`
      : "";
    const attributeLabel =
      event.attribute && event.attribute_bonus
        ? ` · ${ATTRIBUTE_LABEL[event.attribute]} ${signed(event.attribute_bonus)}`
        : "";
    title = `${event.count}d${event.sides} — ${event.reason}${advLabel}${skillLabel}${attributeLabel}`;
    if (
      (event.advantage !== "normal" && event.rolls.length === 2) ||
      (event.rolls.length === 1 && event.rolls[0] !== event.total)
    ) {
      detail = `[${event.rolls.join(", ")}] → ${event.total}`;
    } else if (event.rolls.length > 1) {
      detail = `${event.rolls.join(" + ")} = ${event.total}`;
    } else {
      detail = `${event.total}`;
    }
  } else if (event.kind === "update_hp") {
    const dmg = event.delta < 0;
    glyph = dmg ? "💢" : "✚";
    tone = dmg ? "bad" : "good";
    title = `${dmg ? "" : "+"}${event.delta} HP · ${event.reason}`;
    detail = `${event.hp} / ${event.max_hp}`;
  } else if (event.kind === "add_item") {
    glyph = "🎒";
    tone = "good";
    title = `Picked up ${event.item}${event.quantity > 1 ? ` ×${event.quantity}` : ""}`;
  } else if (event.kind === "remove_item") {
    glyph = "🪤";
    title = `Lost ${event.item}${event.quantity > 1 ? ` ×${event.quantity}` : ""}`;
  } else if (event.kind === "apply_status_effect") {
    const buff = event.effect_kind === "buff";
    glyph = buff ? "🌟" : event.effect_kind === "injury" ? "🩹" : "🌀";
    tone = buff ? "good" : "bad";
    title = `${event.effect_kind.toUpperCase()} · ${event.name}`;
    detail = event.duration_minutes
      ? `${event.duration_minutes} min`
      : "until cleared";
  } else if (event.kind === "clear_status_effect") {
    glyph = "✨";
    tone = "good";
    title = `Cleared ${event.name}`;
  } else if (event.kind === "start_encounter") {
    glyph = "⚔️";
    tone = "bad";
    title = event.joined ? `More foes join — ${event.encounter}` : `Encounter — ${event.encounter}`;
    detail = `${event.enemies.length} foe${event.enemies.length === 1 ? "" : "s"}`;
  } else if (event.kind === "damage_enemy") {
    glyph = event.defeated ? "💀" : "🗡️";
    tone = "bad";
    title = `${event.name} ${event.defeated ? "defeated" : `took ${event.amount}`} · ${event.reason}`;
    if (!event.defeated) detail = `${event.hp}/${event.max_hp}`;
  } else if (event.kind === "defeat_enemy") {
    glyph = "💀";
    tone = "bad";
    title = `${event.name} defeated`;
  } else if (event.kind === "end_encounter") {
    glyph = "🏁";
    tone = "good";
    title = `Encounter ends — ${event.outcome}`;
  } else if (event.kind === "record_quest") {
    glyph = "📜";
    tone = "good";
    title = `${event.isNew ? "New quest" : "Quest updated"} — ${event.name}`;
  } else if (event.kind === "update_quest_status") {
    glyph =
      event.status === "completed"
        ? "✅"
        : event.status === "failed"
          ? "❌"
          : "📜";
    tone = event.status === "completed" ? "good" : event.status === "failed" ? "bad" : "default";
    title = `${event.name} — ${event.status}`;
    if (event.skill) detail = `${event.skill.name} is now +${event.skill.level}`;
  } else if (event.kind === "advance_arc") {
    glyph = "🎭";
    // new_beat counts the beats played, so the one starting now is the next number, as at the top.
    title = event.beat_title
      ? `Story beat ${event.new_beat + 1}/${event.total_beats} — ${event.beat_title}`
      : "The end of this story";
    // The last beat of the story also ends an act, so both can be true.
    if (event.tougher) detail = `Act finished: max HP is now ${event.tougher.max_hp}. `;
    if (!event.beat_title) detail += "Play on: a new one grows from here.";
  }

  const ring =
    tone === "bad"
      ? "border-red-500/40 bg-red-500/[0.06]"
      : tone === "good"
        ? "border-emerald-500/40 bg-emerald-500/[0.06]"
        : "border-[var(--accent)]/40 bg-[var(--accent)]/[0.06]";

  return (
    <div
      className={`inline-flex items-center gap-2.5 rounded-lg border ${ring} px-3 py-1.5 text-xs`}
    >
      <span aria-hidden className="text-base leading-none">
        {glyph}
      </span>
      <span className="text-zinc-200">{title}</span>
      {detail && (
        <span className="font-mono text-xs text-[var(--accent)]">
          {detail}
        </span>
      )}
    </div>
  );
}

function NarrationCard({
  content,
  streaming = false,
  onFork,
}: {
  content: string;
  streaming?: boolean;
  onFork?: () => void;
}) {
  const isEmpty = content.length === 0;
  return (
    <div className="group relative rounded-2xl border border-[var(--border)] bg-[#1a1410]/40 px-5 py-4 overflow-hidden">
      <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--accent)]/60 to-transparent" />
      {isEmpty ? (
        <div className="flex items-center gap-3 text-sm text-[var(--muted)] py-1">
          <span className="flex gap-1">
            <span
              className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] pulse-dot"
              style={{ animationDelay: "0ms" }}
            />
            <span
              className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] pulse-dot"
              style={{ animationDelay: "200ms" }}
            />
            <span
              className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] pulse-dot"
              style={{ animationDelay: "400ms" }}
            />
          </span>
          The DM considers your action…
        </div>
      ) : (
        <div className={streaming ? "narration-streaming" : undefined}>
          <MarkdownAnswer text={content} />
        </div>
      )}
      {onFork && (
        <button
          onClick={onFork}
          title="Branch a new adventure from this moment"
          className="absolute top-2 right-2 text-xs uppercase tracking-wider
                     text-[var(--muted)] hover:text-[var(--accent)] border border-[var(--border)] hover:border-[var(--accent)]/40
                     bg-[#100c08]/80 backdrop-blur-sm px-2 py-0.5 rounded
                     opacity-100 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
        >
          Branch
        </button>
      )}
    </div>
  );
}
