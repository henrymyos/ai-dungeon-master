import "server-only";
import { after } from "next/server";
import { db, type DmCharacter, type DmStatus, type InventoryItem } from "@/lib/db";
import { hash, PICTURE_HOST, pictureUrl, storeImage } from "@/lib/pictures";

const WIDTH = 512;
const HEIGHT = 640;

const STYLE_SUFFIX =
  ", dark fantasy character portrait, painterly, soft moody rim light, head-and-shoulders, neutral dark background, no text, no watermark";

const CLASS_FRAME: Record<string, string> = {
  Wanderer: "a weary traveller in a hooded cloak",
  Fighter: "a battle-hardened warrior",
  Rogue: "a sharp-eyed rogue in dark leathers",
  Mage: "a robed mage with sigil-marked sleeves",
  Ranger: "a green-cloaked ranger with a longbow slung over one shoulder",
};

/** What the portrait shows. Its hash is the cache key, so only a visible change
 *  asks for a new image. */
export function buildPrompt(
  character: Pick<DmCharacter, "name" | "class" | "inventory">,
  statuses: Pick<DmStatus, "name" | "kind" | "description">[],
): string {
  const frame = CLASS_FRAME[character.class] ?? "an adventurer";
  const gear = character.inventory
    .filter((i) => looksWearableOrCarried(i))
    .slice(0, 6)
    .map((i) => i.item)
    .join(", ");
  const injuries = statuses
    .filter((s) => s.kind === "injury")
    .slice(0, 2)
    .map((s) => s.name.toLowerCase());
  const buffs = statuses
    .filter((s) => s.kind === "buff")
    .slice(0, 2)
    .map((s) => s.name.toLowerCase());

  const parts = [`${frame} named ${character.name}`];
  if (gear) parts.push(`carrying ${gear}`);
  if (injuries.length) parts.push(`visibly ${injuries.join(" and ")}`);
  if (buffs.length) parts.push(`a faint ${buffs.join(", ")} aura`);
  return parts.join(", ");
}

/** False for a missing portrait and for one the browser still has to draw itself. */
export const isStored = (url: string | null): boolean => !!url && !url.startsWith(PICTURE_HOST);

/** Items we'll bias toward including in the prompt. Skips abstract things
 *  like "memory of a friend" or single-use consumables. */
function looksWearableOrCarried(i: InventoryItem): boolean {
  const t = i.item.toLowerCase();
  if (t.length > 32) return false;
  // Clear words match anywhere, so compounds count ("Swordbelt", "Gemstone", "Ringmail"). The short
  // ones that hide in other words ("Bowl of stew", "Spring water", "Bone marrow") need a word edge.
  return /sword|dagger|knife|knive|staff|shield|armou?r|cloak|helmet|book|lantern|torch|amulet|pendant|lockpick|quiver|pouch|satchel|backpack|(axe|bow|wand|robe|\bhat|\bhatchet)s?\b|\b(hood|(ear|key)?ring|arrow|coin|gem|orb)/.test(
    t,
  );
}

/**
 * Regenerate the character's portrait if what it shows has changed, or if the
 * last one couldn't be stored. Returns its address, or null without a character.
 */
export async function refreshPortraitIfStale(
  campaignId: string,
): Promise<string | null> {
  const admin = db();

  const { data: ch } = await admin
    .from("dm_characters")
    .select("id, name, class, inventory, portrait_url, portrait_hash")
    .eq("campaign_id", campaignId)
    .single();
  if (!ch) return null;

  const { data: statusRows } = await admin
    .from("dm_statuses")
    .select("name, kind, description")
    .eq("character_id", ch.id);
  const statuses = (statusRows ?? []) as Pick<
    DmStatus,
    "name" | "kind" | "description"
  >[];

  const character = {
    name: ch.name as string,
    class: ch.class as string,
    inventory: (ch.inventory as InventoryItem[]) ?? [],
  };
  const prompt = buildPrompt(character, statuses);
  const sig = hash(prompt);
  if (sig === ch.portrait_hash && isStored(ch.portrait_url)) return ch.portrait_url as string;

  const bucket = admin.storage.from("portraits");
  const path = `${campaignId}/${sig}.jpg`;

  // Cached image for this exact signature?
  try {
    const { data: existing } = await bucket.list(campaignId, {
      search: `${sig}.jpg`,
      limit: 1,
    });
    if (existing && existing.some((f) => f.name === `${sig}.jpg`)) {
      const url = bucket.getPublicUrl(path).data.publicUrl;
      await admin
        .from("dm_characters")
        .update({ portrait_url: url, portrait_hash: sig })
        .eq("id", ch.id);
      return url;
    }
  } catch {}

  // One seed per adventure, so new gear doesn't come with a new face.
  const drawUrl = pictureUrl(prompt + STYLE_SUFFIX, WIDTH, HEIGHT, campaignId);
  const url = (await storeImage(bucket, path, drawUrl, "Portrait")) ?? drawUrl;
  await admin
    .from("dm_characters")
    .update({ portrait_url: url, portrait_hash: sig })
    .eq("id", ch.id);
  return url;
}

/** Fire-and-forget wrapper: never awaited from request paths, so the
 *  stream isn't blocked on the drawing. Errors are swallowed. after() keeps the
 *  function alive until the portrait is saved; without it the host may freeze
 *  the instance as soon as the response ends. */
export function refreshPortraitInBackground(campaignId: string): void {
  const run = runCoalesced(campaignId, () => refreshPortraitIfStale(campaignId));
  if (run) after(run);
}

// shortcut: per server instance only; a cross-instance lock would need a db row.
const running = new Map<string, { again: boolean }>();

/** Runs `job` for `key` unless one is already running. The client polls
 *  every 3 s until a portrait exists, and each poll used to start another
 *  drawing. A request that arrives mid-run queues one rerun, so a
 *  gear change during generation still gets picked up (the rerun is a
 *  cheap no-op when the signature hasn't changed). Returns the new run, or
 *  null when it joined one already going. */
export function runCoalesced(key: string, job: () => Promise<unknown>): Promise<void> | null {
  const state = running.get(key);
  if (state) {
    state.again = true;
    return null;
  }
  const me = { again: false };
  running.set(key, me);
  return (async () => {
    do {
      me.again = false;
      await job().catch((e) => console.warn("portrait bg refresh failed", e));
    } while (me.again);
    running.delete(key);
  })();
}
