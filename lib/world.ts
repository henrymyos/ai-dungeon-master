import "server-only";
import {
  db,
  type DmEncounter,
  type DmEnemy,
  type DmLocation,
  type DmLore,
  type DmNpc,
  type DmQuest,
  type DmStatus,
  type DmWorld,
  type StoryArc,
} from "@/lib/db";
import { minutesLeft, timeLeft } from "@/lib/status";

// The DM gets the newest facts and older ones the player brings up, to keep the prompt small; the World panel lists them all.
const RECENT_LORE_LIMIT = 12;
const RECALLED_LORE_LIMIT = 6;
const CLOSED_QUEST_LIMIT = 8;

/** Throws when a read fails: a world with gaps would make the DM forget people, a fight or a wound. */
export async function loadWorld(campaignId: string): Promise<DmWorld | null> {
  const admin = db();

  const reads = await Promise.all([
    admin
      .from("dm_campaigns")
      .select("time_minutes, day_count, weather, story_arc, current_beat, summary")
      .eq("id", campaignId)
      .single(),
    admin
      .from("dm_npcs")
      .select(
        "id, campaign_id, name, description, attitude, relationship, notes, first_seen_at, last_seen_at",
      )
      .eq("campaign_id", campaignId)
      .order("last_seen_at", { ascending: false }),
    admin
      .from("dm_locations")
      .select(
        "id, campaign_id, name, description, notes, first_visited_at, last_visited_at",
      )
      .eq("campaign_id", campaignId)
      .order("last_visited_at", { ascending: false }),
    admin
      .from("dm_lore")
      .select("id, campaign_id, fact, created_at")
      .eq("campaign_id", campaignId)
      .order("created_at", { ascending: false }),
    admin
      .from("dm_characters")
      .select("id")
      .eq("campaign_id", campaignId)
      .single(),
    admin
      .from("dm_encounters")
      .select("id, campaign_id, name, description, status, outcome, started_at, ended_at")
      .eq("campaign_id", campaignId)
      .eq("status", "active")
      .maybeSingle(),
    admin
      .from("dm_quests")
      .select("id, campaign_id, name, description, status, notes, created_at, updated_at")
      .eq("campaign_id", campaignId)
      .order("updated_at", { ascending: false }),
  ]);
  // PGRST116 is a single row that isn't there, not a failed read.
  const failed = reads.find((r) => r.error && r.error.code !== "PGRST116");
  if (failed) throw failed.error;
  const [
    { data: campaign },
    { data: npcs },
    { data: locations },
    { data: lore },
    { data: character },
    { data: encounter },
    { data: quests },
  ] = reads;
  if (!campaign) return null;

  // Statuses and enemies only depend on the batch above, not on each other:
  // one round trip instead of two on turns with an active encounter.
  const [statusRows, enemyRows] = await Promise.all([
    character
      ? admin
          .from("dm_statuses")
          .select(
            "id, character_id, name, kind, description, expires_at_minutes, created_at",
          )
          .eq("character_id", character.id)
          .order("created_at", { ascending: true })
          .throwOnError()
          .then((r) => r.data)
      : null,
    encounter
      ? admin
          .from("dm_enemies")
          .select(
            "id, encounter_id, name, description, hp, max_hp, is_active, created_at",
          )
          .eq("encounter_id", encounter.id)
          .order("created_at", { ascending: true })
          .order("name") // One insert gives them all the same time.
          .throwOnError()
          .then((r) => r.data)
      : null,
  ]);
  let statuses = (statusRows ?? []) as DmStatus[];

  // Auto-expire statuses whose duration has passed.
  if (statuses.length > 0) {
    const now = { day_count: campaign.day_count ?? 1, time_minutes: campaign.time_minutes ?? 0 };
    const expired = statuses.filter((s) => (minutesLeft(s, now) ?? 1) <= 0);
    if (expired.length > 0) {
      await admin
        .from("dm_statuses")
        .delete()
        .in(
          "id",
          expired.map((s) => s.id),
        );
      statuses = statuses.filter((s) => !expired.includes(s));
    }
  }

  let activeEncounter: DmEncounter | null = null;
  if (encounter) {
    activeEncounter = {
      ...(encounter as Omit<DmEncounter, "enemies">),
      enemies: (enemyRows ?? []) as DmEnemy[],
    };
  }

  return {
    time_minutes: campaign.time_minutes ?? 1080,
    day_count: campaign.day_count ?? 1,
    weather: campaign.weather ?? "clear",
    npcs: (npcs ?? []) as DmNpc[],
    locations: (locations ?? []) as DmLocation[],
    lore: (lore ?? []) as DmLore[],
    statuses,
    encounter: activeEncounter,
    quests: (quests ?? []) as DmQuest[],
    arc: (campaign.story_arc ?? null) as StoryArc | null,
    current_beat: campaign.current_beat ?? 0,
    summary: campaign.summary ?? null,
  };
}

export function formatTime(minutes: number): string {
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function describeTimeOfDay(minutes: number): string {
  const h = Math.floor((minutes % 1440) / 60);
  if (h < 5) return "deep night";
  if (h < 7) return "predawn";
  if (h < 9) return "early morning";
  if (h < 12) return "midmorning";
  if (h < 14) return "midday";
  if (h < 17) return "afternoon";
  if (h < 19) return "evening";
  if (h < 22) return "night";
  return "late night";
}

/** What the DM wrote down about someone or somewhere. Without it, a secret it
 *  planned was gone as soon as the turn left the recent messages. */
const dmNotes = (notes: string | null) =>
  notes?.trim() ? ` [DM notes: ${notes.trim()}]` : "";

const KNOWN_LIMIT = 12;

/** Lowercase words of `min` letters or more, plurals and singulars alike: "smugglers" also finds a smuggler. */
const wordsOf = (s: string, min: number) =>
  (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= min).map((w) => w.replace(/(?<=\p{L}{3})s$/u, ""));

/** The most recent people or places, plus older ones the player just named
 *  ("back to Mira" for Mira Thornwood): the DM would reinvent those otherwise. */
export function inPlay<T extends { name: string }>(rows: T[], action: string): T[] {
  const words = (s: string) => wordsOf(s, 3);
  const said = new Set(words(action).filter((w) => w !== "the" && w !== "and"));
  const named = rows.slice(KNOWN_LIMIT).filter((r) => words(r.name).some((w) => said.has(w)));
  return [...rows.slice(0, KNOWN_LIMIT), ...named.slice(0, KNOWN_LIMIT)];
}

/** Older facts the player's words touch on, best match first: ask about the baron's
 *  brother forty turns on and the DM would make one up. A word many facts share
 *  ("with", "from") counts for little. */
export function recalledLore(facts: string[], action: string): string[] {
  const words = (s: string) => new Set(wordsOf(s, 4));
  const said = words(action);
  const known = facts.map((fact) => ({ fact, hits: [...words(fact)].filter((w) => said.has(w)) }));
  const shared = (w: string) => known.filter((k) => k.hits.includes(w)).length;
  return known
    .filter((k) => k.hits.length)
    .map((k) => ({ ...k, score: k.hits.reduce((n, w) => n + 1 / shared(w), 0) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, RECALLED_LORE_LIMIT)
    .map((k) => k.fact);
}

export function worldStateForPrompt(world: DmWorld, action = ""): string {
  const lines: string[] = ["## Current world state"];
  lines.push(
    `Time: Day ${world.day_count}, ${formatTime(world.time_minutes)} (${describeTimeOfDay(world.time_minutes)})`,
  );
  lines.push(`Weather: ${world.weather}`);

  // Hidden story arc — the DM sees the current and next beat goals.
  if (world.arc && world.arc.acts.length > 0) {
    const flat = world.arc.acts.flatMap((a) =>
      a.beats.map((b) => ({ act: a.name, ...b })),
    );
    const currentIdx = Math.min(world.current_beat, Math.max(flat.length - 1, 0));
    const cur = flat[currentIdx];
    const next = flat[currentIdx + 1];
    lines.push("");
    lines.push(
      `[HIDDEN DM NOTES — do not narrate verbatim, just nudge toward]`,
    );
    if (cur && world.current_beat >= flat.length)
      lines.push(
        `The planned story is over (it ended with "${cur.title}"). Don't replay it: let the player enjoy what they won, and let new trouble grow from what they did.`,
      );
    else if (cur) lines.push(`Current beat (${cur.act}): ${cur.title} — ${cur.goal}`);
    if (next)
      lines.push(`Next beat (${next.act}): ${next.title} — ${next.goal}`);
    if (world.current_beat === flat.length - 1)
      lines.push(
        `This is the last beat planned. When its goal is reached, give it a real ending and call advance_arc; the player can play on after it.`,
      );
  }

  if (world.quests.filter((q) => q.status === "active").length > 0) {
    lines.push("");
    lines.push("Active quests:");
    for (const q of world.quests.filter((q) => q.status === "active")) {
      lines.push(`- ${q.name}: ${q.description}`);
    }
  }

  // Unlisted, a finished job left the DM's memory with the recap and was handed out again.
  const closed = world.quests.filter((q) => q.status !== "active").slice(0, CLOSED_QUEST_LIMIT);
  if (closed.length > 0) {
    lines.push("");
    lines.push("Closed quests (over; don't offer them again, though people may remember them):");
    for (const q of closed) lines.push(`- ${q.name} (${q.status})${q.notes?.trim() ? `: ${q.notes.trim()}` : ""}`);
  }

  if (world.statuses.length > 0) {
    lines.push("");
    lines.push("Active player statuses (reference these in narration):");
    for (const s of world.statuses) {
      // Without its clock the DM kept describing a blessing the app had already ended.
      const left = timeLeft(minutesLeft(s, world));
      lines.push(`- ${s.name} [${s.kind}${left && `, ${left}`}]: ${s.description}`);
    }
  }

  if (world.encounter && world.encounter.enemies.length > 0) {
    lines.push("");
    lines.push(
      `Active encounter: ${world.encounter.name}${world.encounter.description ? ` — ${world.encounter.description}` : ""}`,
    );
    for (const e of world.encounter.enemies) {
      const stat = e.is_active ? `${e.hp}/${e.max_hp} HP` : "defeated";
      lines.push(`  · ${e.name} (${stat})${e.description ? ` — ${e.description}` : ""}`);
    }
    if (!world.encounter.enemies.some((e) => e.is_active))
      lines.push("Everyone is down: close the fight with end_encounter.");
  }

  const people = inPlay(world.npcs, action);
  const places = inPlay(world.locations, action);
  if ([...people, ...places].some((x) => dmNotes(x.notes))) {
    lines.push("");
    lines.push(
      "[DM notes] below are yours alone: act on them, and reveal one only when the player uncovers it.",
    );
  }

  if (people.length > 0) {
    lines.push("");
    lines.push("Known NPCs (refer to them by name when they reappear):");
    for (const n of people) {
      lines.push(
        `- ${n.name} (${n.attitude}, relationship ${n.relationship}): ${n.description}${dmNotes(n.notes)}`,
      );
    }
  }

  if (places.length > 0) {
    lines.push("");
    lines.push("Known locations:");
    for (const l of places) {
      lines.push(`- ${l.name}: ${l.description}${dmNotes(l.notes)}`);
    }
  }

  if (world.lore.length > 0) {
    lines.push("");
    lines.push("Established lore (don't contradict):");
    const facts = world.lore.map((f) => f.fact);
    for (const fact of [
      ...facts.slice(0, RECENT_LORE_LIMIT),
      ...recalledLore(facts.slice(RECENT_LORE_LIMIT), action),
    ]) {
      lines.push(`- ${fact}`);
    }
  }

  return lines.join("\n");
}
