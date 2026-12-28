import "server-only";
import {
  db,
  type InventoryItem,
  type NpcAttitude,
  type QuestStatus,
  type Skill,
  type StatusKind,
} from "@/lib/db";
import { refreshPortraitInBackground } from "@/lib/portrait";
import { ATTRIBUTE_LABEL, modifier, type Attribute } from "@/lib/attributes";
import { nameKey } from "@/lib/name-key";

/** Result of a single tool invocation. The shape is what we send back to
 *  Claude as the tool_result content AND what we emit to the client as a
 *  UI event. */
export type SceneMood = "calm" | "tense" | "combat" | "mysterious" | "festive";

export type ToolEvent =
  | {
      kind: "roll_dice";
      reason: string;
      sides: number;
      count: number;
      rolls: number[];
      total: number;
      advantage: "normal" | "advantage" | "disadvantage";
      skill_name?: string;
      skill_bonus?: number;
      attribute?: Attribute;
      attribute_bonus?: number;
    }
  | {
      kind: "update_hp";
      reason: string;
      delta: number;
      hp: number;
      max_hp: number;
    }
  | { kind: "add_item"; item: string; quantity: number }
  | { kind: "remove_item"; item: string; quantity: number; remaining: number }
  | {
      kind: "set_scene";
      location: string;
      mood: SceneMood;
      image_prompt: string;
      image_url: string;
    }
  | {
      kind: "record_npc";
      name: string;
      description: string;
      attitude: NpcAttitude;
      relationship: number;
      isNew: boolean;
      /** The name on record until now, when this call changed it. */
      was?: string;
    }
  | {
      kind: "record_location";
      name: string;
      description: string;
      isNew: boolean;
    }
  | {
      kind: "advance_time";
      minutes: number;
      time_minutes: number;
      day_count: number;
      weather: string;
    }
  | { kind: "record_lore"; fact: string }
  | {
      kind: "apply_status_effect";
      name: string;
      effect_kind: StatusKind;
      description: string;
      duration_minutes: number | null;
    }
  | { kind: "clear_status_effect"; name: string }
  | {
      kind: "start_encounter";
      encounter: string;
      description: string;
      enemies: { name: string; hp: number; max_hp: number; description: string | null }[];
      /** They came into a fight already under way. */
      joined?: true;
    }
  | {
      kind: "damage_enemy";
      name: string;
      amount: number;
      reason: string;
      hp: number;
      max_hp: number;
      defeated: boolean;
    }
  | { kind: "defeat_enemy"; name: string; reason: string }
  | { kind: "end_encounter"; outcome: string; remaining: number }
  | {
      kind: "record_quest";
      name: string;
      description: string;
      isNew: boolean;
    }
  | {
      kind: "update_quest_status";
      name: string;
      status: QuestStatus;
      /** How it ended. */
      notes?: string;
      /** The skill a finished quest raised, at its new level. */
      skill?: Skill;
    }
  | {
      kind: "advance_arc";
      new_beat: number;
      beat_title: string | null;
      total_beats: number;
      note: string | null;
      /** The HP after a finished act raised it. */
      tougher?: { hp: number; max_hp: number };
    };

/** Escape LIKE wildcards for `.ilike(…)`: a model-chosen name like
 *  "100%" or "Old_Tom" must not match other rows. PostgREST turns every "*"
 *  into "%" and has no escape for it, so "*" becomes "_" (still matches the
 *  literal "*") and pickByName() makes the result exact. */
export function likeExact(s: string) {
  return s.replace(/[\\%_]/g, "\\$&").replace(/\*/g, "_");
}

/** The ilike pattern for every row pickByName() may take: the name, with any "the" before it. */
const likeName = (name: string) => `%${likeExact(nameKey(name))}`;

/** The row called `name` whatever its capitals; failing that, the same name with or without "the". */
export function pickByName<T extends { name: string }>(
  rows: T[] | null,
  name: string,
): T | null {
  const want = name.toLowerCase();
  return (
    rows?.find((r) => r.name.toLowerCase() === want) ??
    rows?.find((r) => nameKey(r.name) === nameKey(name)) ??
    null
  );
}

/** Whether two words are the same but for number. They are compared as a pair: cutting
 *  the ending off each one made "Cape" a "Cap" and kept "Pie" from "Pies". */
function sameWord(a: string, b: string) {
  const [one, many] = a.length < b.length ? [a, b] : [b, a];
  return (
    many === one ||
    (many === `${one}s` && !one.endsWith("s")) ||
    (many === `${one}es` && /([osxz]|[cs]h)$/.test(one)) ||
    many === one.replace(/(?<=[^aeiou])y$/, "ies") ||
    many === one.replace(/fe?$/, "ves") // knife, leaf
  );
}

/** The stack the DM means: exact name first, then singular or plural ("Arrows" for the
 *  Ranger's "Arrow"), or a found arrow starts a second pile that can't be shot. */
export function findItem(inv: InventoryItem[], name: string): InventoryItem | undefined {
  const want = nameKey(name).split(/\b/);
  return (
    inv.find((i) => nameKey(i.item) === nameKey(name)) ??
    inv.find((i) => {
      const words = nameKey(i.item).split(/\b/);
      return words.length === want.length && words.every((w, n) => sameWord(w, want[n]));
    })
  );
}

/** Reported as done, a near-miss name ("Lost Sword" for "Find the Lost Sword")
 *  leaves the row as it was for good; with the real names the DM can retry. */
function notFound(what: string, name: string, rows: { name: string }[] | null) {
  return new Error(`There is no ${what} "${name}". Existing: ${rows?.map((r) => r.name).join(", ") || "none"}.`);
}

const MAX_SKILL = 5;
const ACT_HP = 5;

/** The skills after one goes up a level, or a new one starts at 1; null when it can't rise. */
export function trainSkill(skills: Skill[], name: string): { skills: Skill[]; skill: Skill } | null {
  const known = pickByName(skills, name);
  if (known && known.level >= MAX_SKILL) return null;
  const skill = { name: known?.name ?? name, level: (known?.level ?? 0) + 1 };
  return { skill, skills: known ? skills.map((s) => (s === known ? skill : s)) : [...skills, skill] };
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

/** Enemies that share a name get a number ("Goblin 1", "Goblin 2"), or each hit
 *  could land on a different one and the DM couldn't say which it meant.
 *  `taken`: names already in the fight, which keep theirs. */
export function numberTwins<T extends { name: string }>(enemies: T[], taken: string[] = []): T[] {
  const key = (name: string) => name.toLowerCase();
  const used = new Set(taken.map(key));
  return enemies.map((e) => {
    const base = key(e.name);
    if (enemies.filter((o) => key(o.name) === base).length < 2 && !used.has(base) && !used.has(`${base} 1`)) return e;
    let n = used.has(base) ? 2 : 1;
    while (used.has(`${base} ${n}`)) n++;
    used.add(`${base} ${n}`);
    return { ...e, name: `${e.name} ${n}` };
  });
}

/** The active enemy the DM means: exact name first, then whole words of it ("Orc" is the Orc
 *  Raider, not the Cult Sorcerer), then a substring either way, so "Goblin" never lands on "Goblin Archer" while a plain Goblin is up. The name of a
 *  fallen one is nobody: a second blow to "Goblin 1" must not hit "Goblin 10". */
export function pickEnemy<T extends { name: string; is_active: boolean }>(
  enemies: T[] | null,
  target: string,
): T | undefined {
  const t = target.toLowerCase();
  const up = (enemies ?? []).filter((e) => e.is_active);
  const named = enemies?.filter((e) => e.name.toLowerCase() === t);
  if (named?.length) return named.find((e) => e.is_active);
  const within = (pad: string) =>
    up.find((e) => {
      const name = pad + e.name.toLowerCase() + pad, want = pad + t + pad;
      return name.includes(want) || want.includes(name);
    });
  return within(" ") ?? within("");
}

// Every query below ends in throwOnError(): a failed read used to look like an
// empty inventory (and the write then wiped it), and a failed write was still
// reported to the DM and the player as done.
export async function executeTool(
  name: string,
  input: unknown,
  campaignId: string,
): Promise<ToolEvent> {
  const args = (input ?? {}) as Record<string, unknown>;
  switch (name) {
    case "roll_dice": {
      const sides = clamp(Number(args.sides ?? 20) | 0, 2, 100);
      const count = clamp(Number(args.count ?? 1) | 0, 1, 10);
      const reason = String(args.reason ?? "");
      const advantageRaw = String(args.advantage ?? "normal");
      const advantage: "normal" | "advantage" | "disadvantage" =
        advantageRaw === "advantage" || advantageRaw === "disadvantage"
          ? advantageRaw
          : "normal";
      const skillName =
        typeof args.skill_name === "string" && args.skill_name.trim()
          ? args.skill_name.trim()
          : undefined;

      // Advantage/disadvantage only applies to a single d20.
      const useAdv = advantage !== "normal" && sides === 20 && count === 1;
      const rolls = useAdv
        ? [
            1 + Math.floor(Math.random() * sides),
            1 + Math.floor(Math.random() * sides),
          ]
        : Array.from(
            { length: count },
            () => 1 + Math.floor(Math.random() * sides),
          );

      let baseTotal: number;
      let displayRolls: number[];
      if (useAdv) {
        baseTotal =
          advantage === "advantage"
            ? Math.max(rolls[0], rolls[1])
            : Math.min(rolls[0], rolls[1]);
        displayRolls = rolls; // show both
      } else {
        baseTotal = rolls.reduce((a, b) => a + b, 0);
        displayRolls = rolls;
      }

      // Checks only: on a damage die a weak attribute could take the total below zero.
      const attribute =
        sides === 20 && count === 1 && Object.hasOwn(ATTRIBUTE_LABEL, String(args.attribute))
          ? (args.attribute as Attribute)
          : undefined;

      // Look up the trained skill level and the attribute on the character.
      let skillBonus = 0;
      let attributeBonus = 0;
      if (skillName || attribute) {
        const { data: ch } = await db()
          .from("dm_characters")
          .select("skills, attributes")
          .eq("campaign_id", campaignId)
          .maybeSingle()
          .throwOnError();
        if (attribute) attributeBonus = modifier(ch?.attributes?.[attribute] ?? 10);
        if (skillName && ch?.skills) {
          const match = (ch.skills as { name: string; level: number }[]).find(
            (s) => s.name.toLowerCase() === skillName.toLowerCase(),
          );
          if (match) skillBonus = match.level;
        }
      }

      return {
        kind: "roll_dice",
        reason,
        sides,
        count: useAdv ? 1 : count,
        rolls: displayRolls,
        total: baseTotal + skillBonus + attributeBonus,
        advantage,
        skill_name: skillName,
        skill_bonus: skillBonus,
        attribute,
        attribute_bonus: attributeBonus,
      };
    }
    case "update_hp": {
      const delta = Number(args.delta ?? 0) | 0;
      const reason = String(args.reason ?? "");
      const admin = db();
      const { data: ch } = await admin
        .from("dm_characters")
        .select("hp, max_hp")
        .eq("campaign_id", campaignId)
        .single()
        .throwOnError();
      if (!ch) throw new Error("Character not found");
      const next = clamp(ch.hp + delta, 0, ch.max_hp);
      await admin
        .from("dm_characters")
        .update({ hp: next, updated_at: new Date().toISOString() })
        .eq("campaign_id", campaignId)
        .throwOnError();
      return {
        kind: "update_hp",
        delta,
        reason,
        hp: next,
        max_hp: ch.max_hp,
      };
    }
    case "add_item": {
      const item = String(args.item ?? "").trim();
      // High enough for a dragon's hoard: a 1,500 coin reward used to pay 999.
      const quantity = clamp(Number(args.quantity ?? 1) | 0, 1, 1_000_000);
      if (!item) throw new Error("Empty item name");
      const admin = db();
      const { data: ch } = await admin
        .from("dm_characters")
        .select("inventory")
        .eq("campaign_id", campaignId)
        .single()
        .throwOnError();
      const inv: InventoryItem[] = (ch.inventory as InventoryItem[]) ?? [];
      const held = findItem(inv, item);
      if (held) held.quantity += quantity;
      else inv.push({ item, quantity });
      await admin
        .from("dm_characters")
        .update({ inventory: inv, updated_at: new Date().toISOString() })
        .eq("campaign_id", campaignId)
        .throwOnError();
      refreshPortraitInBackground(campaignId);
      // The name in the pack, so the open sheet adds to the same stack.
      return { kind: "add_item", item: held?.item ?? item, quantity };
    }
    case "set_scene": {
      const location = String(args.location ?? "").trim();
      const mood = String(args.mood ?? "calm").trim() as SceneMood;
      const validMoods: SceneMood[] = [
        "calm",
        "tense",
        "combat",
        "mysterious",
        "festive",
      ];
      const safeMood: SceneMood = validMoods.includes(mood) ? mood : "calm";
      const prompt = String(args.image_prompt ?? "").trim();
      return {
        kind: "set_scene",
        location,
        mood: safeMood,
        image_prompt: prompt,
        // The stream route draws it while the DM keeps writing.
        image_url: "",
      };
    }
    case "remove_item": {
      const item = String(args.item ?? "").trim();
      // No upper cap: the purse check below is the limit, and it has to see the real price.
      const quantity = Math.max(1, Math.trunc(Number(args.quantity ?? 1)) || 1);
      const admin = db();
      const { data: ch } = await admin
        .from("dm_characters")
        .select("inventory")
        .eq("campaign_id", campaignId)
        .single()
        .throwOnError();
      const inv: InventoryItem[] = (ch.inventory as InventoryItem[]) ?? [];
      const held = findItem(inv, item);
      // Reported as done, a near-miss name ("Torch" for "Pine torch") left the item in the pack for good.
      if (!held)
        throw new Error(
          `The player has no "${item}". Inventory: ${inv.map((i) => i.item).join(", ") || "empty"}.`,
        );
      // Taken as "all of it", 50 coins bought something with 12 in the purse and the DM never knew.
      if (held.quantity < quantity)
        throw new Error(
          `The player has only ${held.quantity} "${held.item}", not ${quantity}. Nothing was removed.`,
        );
      held.quantity -= quantity;
      const remaining = held.quantity;
      if (!remaining) inv.splice(inv.indexOf(held), 1);
      await admin
        .from("dm_characters")
        .update({ inventory: inv, updated_at: new Date().toISOString() })
        .eq("campaign_id", campaignId)
        .throwOnError();
      refreshPortraitInBackground(campaignId);
      return { kind: "remove_item", item: held.item, quantity, remaining };
    }
    case "record_npc": {
      const npcName = String(args.name ?? "").trim();
      const description = String(args.description ?? "").trim();
      const attitudeRaw = String(args.attitude ?? "neutral");
      const validAttitudes: NpcAttitude[] = [
        "friendly",
        "hostile",
        "neutral",
        "suspicious",
        "allied",
        "fearful",
      ];
      const attitude: NpcAttitude = validAttitudes.includes(
        attitudeRaw as NpcAttitude,
      )
        ? (attitudeRaw as NpcAttitude)
        : "neutral";
      const relationship = clamp(Number(args.relationship ?? 0) | 0, -100, 100);
      const notes =
        typeof args.notes === "string" ? args.notes.trim() : null;
      if (!npcName) throw new Error("NPC name required");

      const admin = db();
      const recorded = async (name: string) => {
        const { data } = await admin
          .from("dm_npcs")
          .select("id, relationship, name")
          .eq("campaign_id", campaignId)
          .ilike("name", likeName(name))
          .throwOnError();
        return pickByName(data, name);
      };
      const byName = await recorded(npcName);
      const knownAs = String(args.known_as ?? "").trim();
      const renamed = !byName && knownAs ? await recorded(knownAs) : null;
      const existing = byName ?? renamed;

      if (existing) {
        const name = renamed ? npcName : existing.name;
        await admin
          .from("dm_npcs")
          .update({
            name,
            description,
            attitude,
            relationship:
              args.relationship === undefined
                ? existing.relationship
                : relationship,
            notes: notes ?? undefined,
            last_seen_at: new Date().toISOString(),
          })
          .eq("id", existing.id)
          .throwOnError();
        return {
          kind: "record_npc",
          name,
          description,
          attitude,
          relationship:
            args.relationship === undefined
              ? existing.relationship
              : relationship,
          isNew: false,
          ...(renamed && { was: renamed.name }),
        };
      }

      await admin.from("dm_npcs").insert({
        campaign_id: campaignId,
        name: npcName,
        description,
        attitude,
        relationship,
        notes,
      })
        .throwOnError();
      return {
        kind: "record_npc",
        name: npcName,
        description,
        attitude,
        relationship,
        isNew: true,
      };
    }
    case "record_location": {
      const locName = String(args.name ?? "").trim();
      const description = String(args.description ?? "").trim();
      const notes =
        typeof args.notes === "string" ? args.notes.trim() : null;
      if (!locName) throw new Error("Location name required");

      const admin = db();
      const { data: matches } = await admin
        .from("dm_locations")
        .select("id, name")
        .eq("campaign_id", campaignId)
        .ilike("name", likeName(locName))
        .throwOnError();
      const existing = pickByName(matches, locName);

      if (existing) {
        await admin
          .from("dm_locations")
          .update({
            description,
            notes: notes ?? undefined,
            last_visited_at: new Date().toISOString(),
          })
          .eq("id", existing.id)
          .throwOnError();
        return {
          kind: "record_location",
          name: existing.name,
          description,
          isNew: false,
        };
      }

      await admin.from("dm_locations").insert({
        campaign_id: campaignId,
        name: locName,
        description,
        notes,
      })
        .throwOnError();
      return {
        kind: "record_location",
        name: locName,
        description,
        isNew: true,
      };
    }
    case "advance_time": {
      const mins = Math.max(1, Math.min(60 * 24 * 30, Number(args.minutes ?? 0) | 0));
      const newWeather =
        typeof args.weather === "string"
          ? String(args.weather).trim().toLowerCase()
          : null;

      const admin = db();
      const { data: cam } = await admin
        .from("dm_campaigns")
        .select("time_minutes, day_count, weather")
        .eq("id", campaignId)
        .single()
        .throwOnError();
      if (!cam) throw new Error("Campaign missing");

      const totalMins = (cam.time_minutes ?? 0) + mins;
      const daysAdvanced = Math.floor(totalMins / 1440);
      const time_minutes = totalMins % 1440;
      const day_count = (cam.day_count ?? 1) + daysAdvanced;
      const weather = newWeather ?? cam.weather ?? "clear";

      await admin
        .from("dm_campaigns")
        .update({
          time_minutes,
          day_count,
          weather,
          updated_at: new Date().toISOString(),
        })
        .eq("id", campaignId)
        .throwOnError();

      return {
        kind: "advance_time",
        minutes: mins,
        time_minutes,
        day_count,
        weather,
      };
    }
    case "record_lore": {
      const fact = String(args.fact ?? "").trim();
      if (!fact) throw new Error("Lore fact required");
      const admin = db();
      // The DM only gets the newest facts: one told twice pushed another out for good.
      const { data: known } = await admin
        .from("dm_lore")
        .select("id")
        .eq("campaign_id", campaignId)
        .ilike("fact", likeExact(fact))
        .limit(1)
        .throwOnError();
      if (known?.length) return { kind: "record_lore", fact };
      await admin
        .from("dm_lore")
        .insert({ campaign_id: campaignId, fact })
        .throwOnError();
      return { kind: "record_lore", fact };
    }
    case "apply_status_effect": {
      const statusName = String(args.name ?? "").trim();
      const kindRaw = String(args.kind ?? "condition");
      const validKinds: StatusKind[] = ["debuff", "buff", "condition", "injury"];
      const effectKind: StatusKind = validKinds.includes(kindRaw as StatusKind)
        ? (kindRaw as StatusKind)
        : "condition";
      const description = String(args.description ?? "").trim();
      const duration =
        typeof args.duration_minutes === "number" && args.duration_minutes > 0
          ? (args.duration_minutes as number) | 0
          : null;
      if (!statusName || !description)
        throw new Error("Status name + description required");

      const admin = db();
      const { data: ch } = await admin
        .from("dm_characters")
        .select("id")
        .eq("campaign_id", campaignId)
        .single()
        .throwOnError();
      if (!ch) throw new Error("Character not found");

      let expires_at_minutes: number | null = null;
      if (duration != null) {
        const { data: cam } = await admin
          .from("dm_campaigns")
          .select("time_minutes, day_count")
          .eq("id", campaignId)
          .single()
          .throwOnError();
        const dayMins = ((cam?.day_count ?? 1) - 1) * 1440 + (cam?.time_minutes ?? 0);
        expires_at_minutes = dayMins + duration;
      }

      // Upsert by case-insensitive name.
      const { data: matches } = await admin
        .from("dm_statuses")
        .select("id, name")
        .eq("character_id", ch.id)
        .ilike("name", likeName(statusName))
        .throwOnError();
      const existing = pickByName(matches, statusName);

      if (existing) {
        await admin
          .from("dm_statuses")
          .update({ kind: effectKind, description, expires_at_minutes })
          .eq("id", existing.id)
          .throwOnError();
      } else {
        await admin.from("dm_statuses").insert({
          character_id: ch.id,
          name: statusName,
          kind: effectKind,
          description,
          expires_at_minutes,
        })
          .throwOnError();
      }
      // Injuries / buffs can colour the portrait — refresh in background.
      if (effectKind === "injury" || effectKind === "buff")
        refreshPortraitInBackground(campaignId);
      return {
        kind: "apply_status_effect",
        name: existing?.name ?? statusName,
        effect_kind: effectKind,
        description,
        duration_minutes: duration,
      };
    }
    case "clear_status_effect": {
      const statusName = String(args.name ?? "").trim();
      const admin = db();
      const { data: ch } = await admin
        .from("dm_characters")
        .select("id")
        .eq("campaign_id", campaignId)
        .single()
        .throwOnError();
      if (!ch) throw new Error("Character not found");
      const { data: matches } = await admin
        .from("dm_statuses")
        .select("id, name")
        .eq("character_id", ch.id)
        .throwOnError();
      const existing = pickByName(matches, statusName);
      if (!existing) throw notFound("active status", statusName, matches);
      await admin.from("dm_statuses").delete().eq("id", existing.id).throwOnError();
      refreshPortraitInBackground(campaignId);
      return { kind: "clear_status_effect", name: existing.name };
    }
    case "start_encounter": {
      const encName = String(args.name ?? "").trim();
      const description = String(args.description ?? "").trim();
      const enemiesIn = Array.isArray(args.enemies) ? args.enemies : [];
      if (!encName) throw new Error("Encounter name required");
      if (enemiesIn.length === 0) throw new Error("At least one enemy required");

      const admin = db();
      const { data: current } = args.joins_current === true
        ? await admin
            .from("dm_encounters")
            .select("id, name, dm_enemies(name)")
            .eq("campaign_id", campaignId)
            .eq("status", "active")
            .maybeSingle()
            .throwOnError()
        : { data: null };
      let enc: { id: string } | null = current;
      if (!enc) {
        // Resolve any prior active encounter — only one can be active at a time.
        await admin
          .from("dm_encounters")
          .update({ status: "resolved", ended_at: new Date().toISOString() })
          .eq("campaign_id", campaignId)
          .eq("status", "active")
          .throwOnError();

        const { data, error } = await admin
          .from("dm_encounters")
          .insert({
            campaign_id: campaignId,
            name: encName,
            description: description || null,
            status: "active",
          })
          .select()
          .single();
        if (error || !data) throw new Error("Couldn't start encounter");
        enc = data as { id: string };
      }
      const encounterId = enc.id;

      const enemyRows = numberTwins(enemiesIn
        .filter((e): e is Record<string, unknown> => typeof e === "object" && e !== null)
        .map((e) => ({
          encounter_id: encounterId,
          name: String(e.name ?? "").trim() || "Enemy",
          hp: clamp(Number(e.hp ?? 10) | 0, 1, 999),
          max_hp: clamp(Number(e.hp ?? 10) | 0, 1, 999),
          description:
            typeof e.description === "string" ? e.description : null,
        })), current?.dm_enemies.map((e) => e.name));
      if (enemyRows.length > 0) {
        await admin.from("dm_enemies").insert(enemyRows).throwOnError();
      }

      return {
        kind: "start_encounter",
        encounter: current?.name ?? encName,
        description,
        ...(current && { joined: true as const }),
        enemies: enemyRows.map((e) => ({
          name: e.name,
          hp: e.hp,
          max_hp: e.max_hp,
          description: e.description,
        })),
      };
    }
    case "damage_enemy": {
      const targetName = String(args.name ?? "").trim();
      const amount = Math.max(0, Number(args.amount ?? 0) | 0);
      const reason = String(args.reason ?? "");
      if (!targetName) throw new Error("Enemy name required");

      const admin = db();
      const { data: enc } = await admin
        .from("dm_encounters")
        .select("id")
        .eq("campaign_id", campaignId)
        .eq("status", "active")
        .maybeSingle()
        .throwOnError();
      if (!enc) throw new Error("No active encounter");

      // Fuzzy match: case-insensitive substring.
      const { data: enemies } = await admin
        .from("dm_enemies")
        .select("id, name, hp, max_hp, is_active")
        .eq("encounter_id", enc.id)
        .order("name") // So a plain "Goblin" keeps meaning the same one.
        .throwOnError();
      const enemy = pickEnemy(enemies, targetName);
      if (!enemy)
        throw notFound("enemy still standing called", targetName, enemies?.filter((e) => e.is_active) ?? null);

      const nextHp = Math.max(0, enemy.hp - amount);
      const defeated = nextHp === 0;
      await admin
        .from("dm_enemies")
        .update({
          hp: nextHp,
          is_active: !defeated,
        })
        .eq("id", enemy.id)
        .throwOnError();

      return {
        kind: "damage_enemy",
        name: enemy.name,
        amount,
        reason,
        hp: nextHp,
        max_hp: enemy.max_hp,
        defeated,
      };
    }
    case "defeat_enemy": {
      const targetName = String(args.name ?? "").trim();
      const reason = String(args.reason ?? "");
      if (!targetName) throw new Error("Enemy name required");

      const admin = db();
      const { data: enc } = await admin
        .from("dm_encounters")
        .select("id")
        .eq("campaign_id", campaignId)
        .eq("status", "active")
        .maybeSingle()
        .throwOnError();
      if (!enc) throw new Error("No active encounter");
      const { data: enemies } = await admin
        .from("dm_enemies")
        .select("id, name, is_active")
        .eq("encounter_id", enc.id)
        .order("name")
        .throwOnError();
      const enemy = pickEnemy(enemies, targetName);
      if (!enemy)
        throw notFound("enemy still standing called", targetName, enemies?.filter((e) => e.is_active) ?? null);
      await admin
        .from("dm_enemies")
        .update({ is_active: false, hp: 0 })
        .eq("id", enemy.id)
        .throwOnError();
      return { kind: "defeat_enemy", name: enemy.name, reason };
    }
    case "record_quest": {
      const qName = String(args.name ?? "").trim();
      const description = String(args.description ?? "").trim();
      if (!qName || !description) throw new Error("Quest needs name + description");
      const admin = db();
      const { data: matches } = await admin
        .from("dm_quests")
        .select("id, name")
        .eq("campaign_id", campaignId)
        .ilike("name", likeName(qName))
        .throwOnError();
      const existing = pickByName(matches, qName);
      if (existing) {
        await admin
          .from("dm_quests")
          // Naming a closed quest means it's back on.
          .update({ description, status: "active", notes: null, updated_at: new Date().toISOString() })
          .eq("id", existing.id)
          .throwOnError();
        return { kind: "record_quest", name: existing.name, description, isNew: false };
      }
      await admin
        .from("dm_quests")
        .insert({ campaign_id: campaignId, name: qName, description })
        .throwOnError();
      return { kind: "record_quest", name: qName, description, isNew: true };
    }
    case "update_quest_status": {
      const qName = String(args.name ?? "").trim();
      const statusRaw = String(args.status ?? "active");
      const valid: QuestStatus[] = ["active", "completed", "failed", "abandoned"];
      const status: QuestStatus = valid.includes(statusRaw as QuestStatus)
        ? (statusRaw as QuestStatus)
        : "active";
      // Notes say how it ended, so an open quest has none.
      const notes = status !== "active" && typeof args.notes === "string" ? args.notes.trim() : "";
      const admin = db();
      const { data: matches } = await admin
        .from("dm_quests")
        .select("id, name, status")
        .eq("campaign_id", campaignId)
        .throwOnError();
      const existing = pickByName(matches, qName);
      if (!existing) throw notFound("quest", qName, matches);
      const skillName = typeof args.skill === "string" ? args.skill.trim().slice(0, 40) : "";
      let trained: ReturnType<typeof trainSkill> = null;
      // Only as it goes from open to done: a Retry marks the same quest done again.
      // Skill first, quest last: a quest closed before a failed skill write would never pay it.
      if (skillName && status === "completed" && existing.status === "active") {
        const { data: ch } = await admin
          .from("dm_characters")
          .select("skills")
          .eq("campaign_id", campaignId)
          .single()
          .throwOnError();
        trained = trainSkill((ch.skills as Skill[]) ?? [], skillName);
        if (trained)
          await admin
            .from("dm_characters")
            .update({ skills: trained.skills, updated_at: new Date().toISOString() })
            .eq("campaign_id", campaignId)
            .throwOnError();
      }
      await admin
        .from("dm_quests")
        .update({
          status,
          notes: status === "active" ? null : notes || undefined,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existing.id)
        .throwOnError();
      return { kind: "update_quest_status", name: existing.name, status, ...(notes && { notes }), ...(trained && { skill: trained.skill }) };
    }
    case "advance_arc": {
      const note = typeof args.note === "string" ? args.note : null;
      const admin = db();
      const { data: cam } = await admin
        .from("dm_campaigns")
        .select("current_beat, story_arc")
        .eq("id", campaignId)
        .single()
        .throwOnError();
      if (!cam) throw new Error("Campaign missing");
      const arc = cam.story_arc as
        | { acts: { name: string; beats: { title: string; goal: string }[] }[] }
        | null;
      const beat = cam.current_beat ?? 0;
      const flatBeats = arc
        ? arc.acts.flatMap((a) => a.beats.map((b) => b.title))
        : [];
      const total = flatBeats.length;
      // Counted anyway, the first beat would be skipped once the arc is written.
      if (!total) throw new Error("This adventure has no story arc yet.");
      const nextBeat = Math.min(beat + 1, total);
      // The end of an act: the next one starts here, or it was the last. The foes keep growing
      // with the story, and the hero's HP never did.
      const played = (n: number) => arc!.acts.slice(0, n + 1).reduce((sum, a) => sum + a.beats.length, 0);
      const actDone = nextBeat > beat && arc!.acts.some((_, n) => played(n) === nextBeat);
      let tougher: { hp: number; max_hp: number } | undefined;
      const saveHp = (hp: { hp: number; max_hp: number }) =>
        admin
          .from("dm_characters")
          .update({ ...hp, updated_at: new Date().toISOString() })
          .eq("campaign_id", campaignId);
      const { data: ch } = actDone
        ? await admin
            .from("dm_characters")
            .select("hp, max_hp")
            .eq("campaign_id", campaignId)
            .maybeSingle()
            .throwOnError()
        : { data: null };
      // HP first, beat last, like a quest's skill: a failed write must not cost the reward.
      if (ch) {
        tougher = { hp: ch.hp + ACT_HP, max_hp: ch.max_hp + ACT_HP };
        await saveHp(tougher).throwOnError();
      }
      try {
        await admin
          .from("dm_campaigns")
          .update({
            current_beat: nextBeat,
            updated_at: new Date().toISOString(),
          })
          .eq("id", campaignId)
          .throwOnError();
      } catch (e) {
        // The DM is told it failed and asks again: with the HP kept, the same act would pay twice.
        if (ch) await saveHp({ hp: ch.hp, max_hp: ch.max_hp });
        throw e;
      }
      return {
        kind: "advance_arc",
        new_beat: nextBeat,
        beat_title: flatBeats[nextBeat] ?? null,
        total_beats: total,
        note,
        ...(tougher && { tougher }),
      };
    }
    case "end_encounter": {
      const outcome = String(args.outcome ?? "resolved").trim() || "resolved";
      const admin = db();
      const { data: enc } = await admin
        .from("dm_encounters")
        .select("id")
        .eq("campaign_id", campaignId)
        .eq("status", "active")
        .maybeSingle()
        .throwOnError();
      if (!enc) {
        return { kind: "end_encounter", outcome, remaining: 0 };
      }
      const { data: enemies } = await admin
        .from("dm_enemies")
        .select("id")
        .eq("encounter_id", enc.id)
        .eq("is_active", true)
        .throwOnError();
      const remaining = enemies?.length ?? 0;
      await admin
        .from("dm_encounters")
        .update({
          status: "resolved",
          outcome,
          ended_at: new Date().toISOString(),
        })
        .eq("id", enc.id)
        .throwOnError();
      return { kind: "end_encounter", outcome, remaining };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
