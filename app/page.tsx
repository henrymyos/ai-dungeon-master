"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DmChat } from "@/components/dm-chat";
import { GamesBar } from "@/components/games-home";
import { Sidebar } from "@/components/sidebar";
import { ToastProvider, useToast } from "@/components/toast";
import type { CampaignListItem, DmCharacter, DmWorld } from "@/lib/db";
import type { ToolEvent } from "@/lib/tools";
import { firstLoad } from "@/lib/first-load";
import { later } from "@/lib/later";
import { addTurn, type UsageSummary } from "@/lib/pricing";
import { sfx } from "@/lib/sfx";
import {
  NewAdventureForm,
  type NewAdventurePayload,
} from "@/components/new-adventure-form";

// null when the request fails, same as before; callers own the setState.
async function loadCharacter(campaignId: string): Promise<DmCharacter | null> {
  const res = await fetch(`/api/campaigns/${campaignId}/character`, {
    cache: "no-store",
  });
  if (!res.ok) return null;
  return ((await res.json()) as { character: DmCharacter }).character;
}

async function loadWorld(campaignId: string): Promise<DmWorld | null> {
  const res = await fetch(`/api/campaigns/${campaignId}/world`, {
    cache: "no-store",
  });
  if (!res.ok) return null;
  return ((await res.json()) as { world: DmWorld }).world;
}

// Remembers that this browser already has adventures, so a returning player sees the
// loading layout while /api/campaigns answers and a new visitor sees the form at once.
const RETURNING_KEY = "aidm:has-campaigns";
const noSubscribe = () => () => {};
function readReturning(): boolean {
  try {
    return localStorage.getItem(RETURNING_KEY) === "1";
  } catch {
    return false;
  }
}
function writeReturning(has: boolean) {
  try {
    if (has) localStorage.setItem(RETURNING_KEY, "1");
    else localStorage.removeItem(RETURNING_KEY);
  } catch {
    // Storage blocked: new-visitor behaviour, which is the safe default.
  }
}

// The adventure open last in this browser, so a reload comes back to it.
const LAST_KEY = "aidm:last-open";
function readLast(): string | null {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}
function writeLast(id: string) {
  try {
    localStorage.setItem(LAST_KEY, id);
  } catch {
    // Storage blocked: a reload opens the newest adventure.
  }
}

function PageInner() {
  const [campaigns, setCampaigns] = useState<CampaignListItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [listFailed, setListFailed] = useState(false);
  const [listTry, setListTry] = useState(0);
  const [creating, setCreating] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [character, setCharacter] = useState<DmCharacter | null>(null);
  const [world, setWorld] = useState<DmWorld | null>(null);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const toast = useToast();
  // false during SSR and hydration, so the server HTML (the landing form) always matches.
  const returning = useSyncExternalStore(noSubscribe, readReturning, () => false);

  // Abandoned adventures the server may still list: Undo is still on offer.
  const goneRef = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    const res = await fetch("/api/campaigns", { cache: "no-store" });
    if (!res.ok) return;
    const body = (await res.json()) as { campaigns: CampaignListItem[] };
    const campaigns = body.campaigns.filter((c) => !goneRef.current.has(c.id));
    setCampaigns(campaigns);
    setListFailed(false);
    return campaigns;
  }, []);

  const refreshUsage = useCallback(async () => {
    const res = await fetch("/api/usage", { cache: "no-store" });
    if (!res.ok) return;
    setUsage((await res.json()) as UsageSummary);
  }, []);

  // The landing form is usable before the first list arrives; creating waits
  // for it so the initial (empty) list can't overwrite the new adventure.
  const initialLoad = useRef<Promise<void> | null>(null);
  useEffect(() => {
    initialLoad.current = (async () => {
      setLoading(true);
      setListFailed(false);
      const list = await firstLoad(refresh, refreshUsage);
      if (!list) setListFailed(true);
      const last = readLast();
      if (list && list.length > 0) setActiveId((list.find((c) => c.id === last) ?? list[0]).id);
      setLoading(false);
    })();
  }, [refresh, refreshUsage, listTry]);

  useEffect(() => {
    // An empty list that failed to load says nothing about this player: keep what is known.
    if (!loading && (campaigns.length > 0 || !listFailed)) writeReturning(campaigns.length > 0);
  }, [loading, listFailed, campaigns.length]);

  // Clear the sheet when the adventure changes (adjusting state during render, per React docs): until
  // the new one loads, or if it can't, the last hero's HP and gear would pass for this one's.
  const [prevActiveId, setPrevActiveId] = useState(activeId);
  if (activeId !== prevActiveId) {
    setPrevActiveId(activeId);
    setCharacter(null);
    setWorld(null);
  }

  const shownRef = useRef(activeId);
  useEffect(() => {
    shownRef.current = activeId;
    if (!activeId) return;
    writeLast(activeId);
    // A slow reply for the adventure just left must not replace this one's sheet.
    let cancelled = false;
    // A dropped connection leaves the sheet out; the next turn loads it.
    loadCharacter(activeId).then((c) => {
      if (!cancelled) setCharacter(c);
    }, () => undefined);
    loadWorld(activeId).then((w) => {
      if (!cancelled) setWorld(w);
    }, () => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  // Portrait generation runs in the background after campaign creation
  // and after gear changes. Poll the character endpoint until a portrait
  // shows up (or we give up after ~45s). Depends on whether one is missing, not
  // on `character`: each poll replaces that object, which restarted the count.
  const needsPortrait = !!character && !character.portrait_url;
  useEffect(() => {
    if (!activeId || !needsPortrait) return;
    let cancelled = false;
    let attempts = 0;
    const id = setInterval(() => {
      if (cancelled || attempts >= 15) {
        clearInterval(id);
        return;
      }
      attempts += 1;
      loadCharacter(activeId).then((c) => {
        if (c && !cancelled) setCharacter(c);
      }, () => undefined);
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [activeId, needsPortrait]);

  /** True once the adventure exists; the form keeps what was typed otherwise. */
  async function newCampaign(payload?: NewAdventurePayload): Promise<boolean> {
    if (creating) return false;
    setCreating(true);
    try {
      await initialLoad.current;
      const res = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload ?? {}),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Couldn't start a new adventure.");
      }
      const { campaign } = (await res.json()) as { campaign: CampaignListItem };
      setCampaigns((c) => [campaign, ...c]);
      setActiveId(campaign.id);
      setSidebarOpen(false);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't start.");
      return false;
    } finally {
      setCreating(false);
    }
  }

  // Hidden at once, deleted for good when the Undo message goes away.
  function deleteCampaign(gone: CampaignListItem) {
    const wasActive = activeId === gone.id;
    goneRef.current.add(gone.id);
    setCampaigns((c) => c.filter((x) => x.id !== gone.id));
    if (wasActive) setActiveId(campaigns.find((x) => x.id !== gone.id)?.id ?? null);
    const putBack = () => {
      goneRef.current.delete(gone.id);
      setCampaigns((c) =>
        [...c.filter((x) => x.id !== gone.id), gone].sort((x, y) => y.updated_at.localeCompare(x.updated_at)),
      );
    };
    const removal = later(async () => {
      hide();
      const res = await fetch(`/api/campaigns/${gone.id}`, { method: "DELETE", keepalive: true }).catch(() => null);
      if (res?.ok) return;
      putBack();
      toast.error("Couldn't abandon adventure.");
    });
    const hide = toast.undoable(`Abandoned "${gone.title}".`, {
      label: "Undo",
      onClick: () => {
        if (!removal.cancel()) return;
        putBack();
        if (wasActive) setActiveId(gone.id);
      },
    });
  }

  async function renameCampaign(id: string, title: string) {
    const rename = (to: string) => setCampaigns((c) => c.map((x) => (x.id === id ? { ...x, title: to } : x)));
    const before = campaigns.find((x) => x.id === id)?.title ?? title;
    rename(title);
    const res = await fetch(`/api/campaigns/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }).catch(() => null);
    if (res?.ok) return;
    rename(before);
    toast.error("Couldn't rename the adventure.");
  }

  function onToolEvent(evt: ToolEvent) {
    // Procedural SFX layer — each tool event maps to a one-shot synth pop.
    if (evt.kind === "roll_dice") sfx.play("dice");
    else if (evt.kind === "update_hp")
      sfx.play(evt.delta < 0 ? "hit" : "heal");
    else if (evt.kind === "add_item") sfx.play("pickup");
    else if (evt.kind === "remove_item") sfx.play("drop");
    else if (evt.kind === "damage_enemy") sfx.play("hit");
    else if (evt.kind === "start_encounter") sfx.play("combat_start");
    else if (evt.kind === "defeat_enemy") sfx.play("enemy_down");
    else if (evt.kind === "record_quest" && evt.isNew) sfx.play("quest");
    else if (evt.kind === "advance_arc" || (evt.kind === "update_quest_status" && evt.skill))
      sfx.play("level_change");

    setCharacter((prev) => {
      if (!prev) return prev;
      if (evt.kind === "update_hp")
        return { ...prev, hp: evt.hp, max_hp: evt.max_hp };
      if (evt.kind === "advance_arc" && evt.tougher) return { ...prev, ...evt.tougher };
      if (evt.kind === "add_item") {
        const inv = [...prev.inventory];
        const idx = inv.findIndex(
          (i) => i.item.toLowerCase() === evt.item.toLowerCase(),
        );
        if (idx >= 0)
          inv[idx] = { ...inv[idx], quantity: inv[idx].quantity + evt.quantity };
        else inv.push({ item: evt.item, quantity: evt.quantity });
        return { ...prev, inventory: inv };
      }
      if (evt.kind === "remove_item") {
        const inv = prev.inventory
          .map((i) =>
            i.item.toLowerCase() === evt.item.toLowerCase()
              ? { ...i, quantity: i.quantity - evt.quantity }
              : i,
          )
          .filter((i) => i.quantity > 0);
        return { ...prev, inventory: inv };
      }
      if (evt.kind === "update_quest_status" && evt.skill) {
        const { skill } = evt;
        const known = prev.skills.some((s) => s.name === skill.name);
        return {
          ...prev,
          skills: known ? prev.skills.map((s) => (s.name === skill.name ? skill : s)) : [...prev.skills, skill],
        };
      }
      return prev;
    });

    // World tools optimistically mutate the cached world state so the
    // sidebar updates the moment the SSE event arrives.
    if (
      evt.kind === "advance_time" ||
      evt.kind === "record_npc" ||
      evt.kind === "record_location" ||
      evt.kind === "record_lore" ||
      evt.kind === "record_quest" ||
      evt.kind === "update_quest_status" ||
      evt.kind === "advance_arc"
    ) {
      setWorld((prev) => {
        if (!prev) return prev;
        if (evt.kind === "advance_time")
          return {
            ...prev,
            time_minutes: evt.time_minutes,
            day_count: evt.day_count,
            weather: evt.weather,
          };
        if (evt.kind === "record_npc") {
          const idx = prev.npcs.findIndex(
            (n) => n.name.toLowerCase() === (evt.was ?? evt.name).toLowerCase(),
          );
          const next = [...prev.npcs];
          const now = new Date().toISOString();
          if (idx >= 0) {
            next[idx] = {
              ...next[idx],
              name: evt.name,
              description: evt.description,
              attitude: evt.attitude,
              relationship: evt.relationship,
              last_seen_at: now,
            };
          } else {
            next.unshift({
              id: `tmp-${Date.now()}`,
              campaign_id: prev.npcs[0]?.campaign_id ?? "",
              name: evt.name,
              description: evt.description,
              attitude: evt.attitude,
              relationship: evt.relationship,
              notes: null,
              first_seen_at: now,
              last_seen_at: now,
            });
          }
          return { ...prev, npcs: next };
        }
        if (evt.kind === "record_location") {
          const idx = prev.locations.findIndex(
            (l) => l.name.toLowerCase() === evt.name.toLowerCase(),
          );
          const next = [...prev.locations];
          const now = new Date().toISOString();
          if (idx >= 0) {
            next[idx] = {
              ...next[idx],
              description: evt.description,
              last_visited_at: now,
            };
          } else {
            next.unshift({
              id: `tmp-${Date.now()}`,
              campaign_id: prev.locations[0]?.campaign_id ?? "",
              name: evt.name,
              description: evt.description,
              notes: null,
              first_visited_at: now,
              last_visited_at: now,
            });
          }
          return { ...prev, locations: next };
        }
        if (evt.kind === "record_lore") {
          // The server keeps a fact it already has only once.
          if (prev.lore.some((l) => l.fact.toLowerCase() === evt.fact.toLowerCase())) return prev;
          const now = new Date().toISOString();
          return {
            ...prev,
            lore: [
              {
                id: -Date.now(),
                campaign_id: prev.lore[0]?.campaign_id ?? "",
                fact: evt.fact,
                created_at: now,
              },
              ...prev.lore,
            ],
          };
        }
        if (evt.kind === "record_quest") {
          const now = new Date().toISOString();
          const existing = prev.quests.findIndex(
            (q) => q.name.toLowerCase() === evt.name.toLowerCase(),
          );
          const next = [...prev.quests];
          if (existing >= 0) {
            next[existing] = {
              ...next[existing],
              description: evt.description,
              status: "active", // a closed quest named again is back on
              notes: null,
              updated_at: now,
            };
          } else {
            next.unshift({
              id: `tmp-${Date.now()}`,
              campaign_id: prev.quests[0]?.campaign_id ?? "",
              name: evt.name,
              description: evt.description,
              status: "active",
              notes: null,
              created_at: now,
              updated_at: now,
            });
          }
          return { ...prev, quests: next };
        }
        if (evt.kind === "update_quest_status") {
          const next = prev.quests.map((q) =>
            q.name.toLowerCase() === evt.name.toLowerCase()
              ? { ...q, status: evt.status, notes: evt.status === "active" ? null : (evt.notes ?? q.notes), updated_at: new Date().toISOString() }
              : q,
          );
          return { ...prev, quests: next };
        }
        if (evt.kind === "advance_arc") {
          return { ...prev, current_beat: evt.new_beat };
        }
        return prev;
      });
    }
  }

  const active = campaigns.find((c) => c.id === activeId) ?? null;

  // First-time visitor: full-screen landing, shown while the list is still
  // loading too (a cold /api/campaigns takes ~3 s). Once they have any
  // campaign, we drop back into the normal sidebar + chat layout.
  if (campaigns.length === 0 && (!loading || !returning)) {
    return (
      <LandingPage
        onCreate={newCampaign}
        creating={creating}
        returning={returning}
        listFailed={listFailed}
        onRetry={() => setListTry((n) => n + 1)}
      />
    );
  }

  return (
    <div className="h-dvh flex">
      <Sidebar
        campaigns={campaigns}
        activeId={activeId}
        loading={loading}
        creating={creating}
        open={sidebarOpen}
        character={character}
        world={world}
        usage={usage}
        onSelect={(id) => {
          setActiveId(id);
          setSidebarOpen(false);
        }}
        onNew={newCampaign}
        onDelete={deleteCampaign}
        onRename={renameCampaign}
        onClose={() => setSidebarOpen(false)}
        onCharacterUpdate={(next) => setCharacter(next)}
      />
      <DmChat
        campaignId={activeId}
        campaignTitle={active?.title ?? "AI Dungeon Master"}
        shareToken={active?.share_token ?? null}
        world={world}
        onOpenSidebar={() => setSidebarOpen(true)}
        onCampaignChanged={refresh}
        onToolEvent={onToolEvent}
        onStreamEnd={async (used) => {
          // A reply says what it cost: counting every past turn again is only for an undo, a retry or a lost reply.
          if (used && usage) setUsage((u) => u && addTurn(u, used));
          else void refreshUsage().catch(() => undefined);
          if (activeId) {
            // A failed refresh keeps the sheet the turn's events already updated.
            const [c, w] = await Promise.all([
              loadCharacter(activeId).catch(() => null),
              loadWorld(activeId).catch(() => null),
            ]);
            // By now the player may be in another adventure.
            if (shownRef.current === activeId) {
              if (c) setCharacter(c);
              if (w) setWorld(w);
            }
          }
        }}
        onShareTokenChanged={refresh}
        onForked={async (newId) => {
          await refresh();
          setActiveId(newId);
          setSidebarOpen(false);
        }}
      />
    </div>
  );
}

function LandingPage({
  onCreate,
  creating,
  returning,
  listFailed,
  onRetry,
}: {
  onCreate: (payload?: NewAdventurePayload) => Promise<boolean>;
  creating: boolean;
  returning: boolean;
  listFailed: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="min-h-dvh flex flex-col">
      <GamesBar />
      <main className="flex-1 flex flex-col items-center justify-center px-4 py-6 sm:py-10 relative overflow-clip">
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[var(--accent)]/[0.06] to-transparent" />
        <div className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[520px] h-[520px] bg-[var(--accent)]/[0.08] rounded-full blur-3xl" />
        <div className="relative z-10 text-center mb-5 sm:mb-8 max-w-2xl">
          <div
            aria-hidden="true"
            className="mx-auto relative w-11 h-11 sm:w-14 sm:h-14 rounded-(--r-md) sm:rounded-2xl bg-[var(--accent)]/15 border border-[var(--accent)]/30
                       flex items-center justify-center mb-3 sm:mb-5
                       shadow-[0_0_45px_-5px_rgba(245,158,11,0.6)] text-[var(--accent)] text-2xl"
          >
            ✦
          </div>
          <h1 className="text-[length:var(--fs-32)] sm:text-[length:var(--fs-44)] leading-(--lh-head) font-semibold tracking-tight">
            AI Dungeon Master
          </h1>
          <p className="mt-2 sm:mt-3 text-sm sm:text-base text-[var(--muted)] leading-normal sm:leading-relaxed">
            A text adventure where Claude is the dungeon master. Describe what you
            do; the world streams back vivid second-person prose, illustrated
            scenes, and a living world that remembers your choices.
          </p>
        </div>
        {listFailed && (
          <div role="alert" className="relative z-10 mb-5 text-center">
            <p className="text-sm">Your adventures couldn&apos;t be loaded. Nothing is lost.</p>
            <button
              onClick={onRetry}
              disabled={creating}
              className="mt-3 min-h-(--tap) px-4 rounded-(--r-md) bg-[var(--accent)] text-zinc-950 text-sm font-medium hover:brightness-110 disabled:opacity-50 transition-all"
            >
              Try again
            </button>
          </div>
        )}
        {/* Someone with adventures isn't offered a "first" one; a new visitor's form, and what they typed, stays. */}
        {!(listFailed && returning) && (
          <div className="relative z-10 w-full">
            <NewAdventureForm
              inline
              onCreate={onCreate}
              ctaLabel={creating ? "Starting…" : "Begin adventure"}
              title="Begin your first adventure"
              subtitle="Tap a story or write your own world. Leave it blank and the DM picks."
            />
          </div>
        )}
        <p className="relative z-10 mt-6 text-xs text-[var(--muted)]">
          No login. Your progress is tied to this browser.
        </p>
      </main>
    </div>
  );
}

export default function Home() {
  return (
    <ToastProvider>
      <PageInner />
    </ToastProvider>
  );
}
