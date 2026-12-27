import { db, type DmCharacter, type DmWorld } from "@/lib/db";
import { nameKey } from "@/lib/name-key";

/**
 * What a turn may change, as it was when the turn began, so undoing it gives back the HP,
 * items and world too. Kept in `scene` of the player's own row, which only replies used.
 * `touched`: the names (nameKey) the turn's tools used, so a long story keeps rows small.
 */
export function beforeTurn(character: DmCharacter | null, world: DmWorld, touched: Set<string>) {
  const { time_minutes, day_count, weather, current_beat, statuses, encounter } = world;
  const used = (r: { name: string }) => touched.has(nameKey(r.name));
  return {
    character: character && {
      class: character.class,
      hp: character.hp,
      max_hp: character.max_hp,
      inventory: character.inventory,
      skills: character.skills,
    },
    campaign: { time_minutes, day_count, weather, current_beat },
    statuses,
    encounter,
    npcs: world.npcs.filter(used),
    locations: world.locations.filter(used),
    quests: world.quests.filter(used),
  };
}
export type BeforeTurn = ReturnType<typeof beforeTurn>;

/** Takes back what the last turn did to the character and world. `since`: when it was saved.
 *  Throws when a write fails; running it again is safe. */
export async function restoreTurn(campaignId: string, since: string, before: BeforeTurn) {
  const admin = db();
  const { data: ch } = await admin
    .from("dm_characters")
    .select("id")
    .eq("campaign_id", campaignId)
    .maybeSingle()
    .throwOnError();
  // What the turn added. Only the last turn is ever undone, so nothing newer is lost.
  const added = (table: string, at: string) =>
    admin.from(table).delete().eq("campaign_id", campaignId).gte(at, since).throwOnError();
  const old = (table: string, rows: object[]) =>
    rows.length ? admin.from(table).upsert(rows).throwOnError() : null;
  const { enemies = [], ...encounter } = before.encounter ?? {};
  await Promise.all([
    admin.from("dm_campaigns").update(before.campaign).eq("id", campaignId).throwOnError(),
    // Another class picked since then came with its own HP and gear.
    before.character &&
      admin
        .from("dm_characters")
        .update({
          hp: before.character.hp,
          max_hp: before.character.max_hp,
          inventory: before.character.inventory,
          skills: before.character.skills,
        })
        .eq("campaign_id", campaignId)
        .eq("class", before.character.class)
        .throwOnError(),
    ch && admin.from("dm_statuses").delete().eq("character_id", ch.id).gte("created_at", since).throwOnError(),
    added("dm_npcs", "first_seen_at"),
    added("dm_locations", "first_visited_at"),
    added("dm_lore", "created_at"),
    added("dm_quests", "created_at"),
    added("dm_encounters", "started_at"), // its enemies go with it
    // Reinforcements in a fight that was already on.
    before.encounter &&
      admin.from("dm_enemies").delete().eq("encounter_id", before.encounter.id).gte("created_at", since).throwOnError(),
    old("dm_npcs", before.npcs),
    old("dm_locations", before.locations),
    old("dm_quests", before.quests),
    old("dm_statuses", before.statuses),
    old("dm_encounters", before.encounter ? [encounter] : []),
  ]);
  await old("dm_enemies", enemies);
}
