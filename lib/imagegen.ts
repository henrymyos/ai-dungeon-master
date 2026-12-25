import "server-only";
import { db } from "@/lib/db";
import { hash as hashPrompt, pictureUrl, storeImage } from "@/lib/pictures";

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
