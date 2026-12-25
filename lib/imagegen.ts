import "server-only";
import { after } from "next/server";
import { db, type DmMessageRow } from "@/lib/db";
import { hash as hashPrompt, PICTURE_HOST, pictureUrl, storeImage } from "@/lib/pictures";

const WIDTH = 768;
const HEIGHT = 432;

const STYLE_SUFFIX =
  ", dark fantasy concept art, painterly, atmospheric, cinematic lighting, no text, no watermark";

/** An address that draws the scene when it is opened: slow, but known right away. */
export const fallbackImage = (prompt: string): string =>
  pictureUrl(prompt + STYLE_SUFFIX, WIDTH, HEIGHT, prompt);

/**
 * Draw a scene illustration, or reuse the stored one for the same prompt. Returns
 * its permanent address, or the drawing address itself when it couldn't be stored.
 */
export async function generateScene(
  prompt: string,
  campaignId: string,
): Promise<string> {
  const path = `${campaignId}/${hashPrompt(prompt)}.jpg`;
  const bucket = db().storage.from("scenes");

  try {
    const folder = campaignId;
    const filename = `${hashPrompt(prompt)}.jpg`;
    const { data: existing } = await bucket.list(folder, {
      search: filename,
      limit: 1,
    });
    if (existing && existing.some((f) => f.name === filename)) {
      return bucket.getPublicUrl(path).data.publicUrl;
    }
  } catch {
    // Non-fatal; carry on.
  }

  const url = fallbackImage(prompt);
  return (await storeImage(bucket, path, url, "Scene")) ?? url;
}

const RETRY_GAP_MS = 60_000;
const MAX_PER_VISIT = 10;
// shortcut: per server instance only; a cross-instance lock would need a db row.
const triedAt = new Map<string, number>();

/**
 * Store the scenes that couldn't be stored when they were drawn, newest first, once the
 * page they are on has been sent. Without this a refused picture stays a drawing address
 * for good. By a later visit a reader's browser has usually drawn it, and Pollinations
 * serves a finished picture again without counting it.
 */
export function storeMissedScenes(
  campaignId: string,
  messages: Pick<DmMessageRow, "id" | "role" | "scene">[],
): void {
  // A player's row keeps an undo note in `scene`, not a picture.
  const missed = messages.filter((m) => m.role === "assistant" && m.scene?.image_url?.startsWith(PICTURE_HOST));
  if (!missed.length || Date.now() - (triedAt.get(campaignId) ?? 0) < RETRY_GAP_MS) return;
  triedAt.set(campaignId, Date.now());
  after(async () => {
    for (const { id, scene } of missed.slice(-MAX_PER_VISIT).reverse()) {
      const image_url = await generateScene(scene!.image_prompt, campaignId);
      if (image_url.startsWith(PICTURE_HOST)) continue;
      const { error } = await db().from("dm_messages").update({ scene: { ...scene, image_url } }).eq("id", id);
      if (error) console.warn("scene not saved", error.message);
    }
  });
}
