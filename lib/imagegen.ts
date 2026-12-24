import "server-only";
import { db } from "@/lib/db";
import { hash as hashPrompt, storeImage, togetherImage } from "@/lib/together-image";

const WIDTH = 768;
const HEIGHT = 432;

const STYLE_SUFFIX =
  ", dark fantasy concept art, painterly, atmospheric, cinematic lighting, no text, no watermark";

/** An address that draws the scene when it is opened: slow, but known right away. */
export function fallbackImage(prompt: string): string {
  const styled = prompt + STYLE_SUFFIX;
  const seed = Number.parseInt(hashPrompt(prompt), 36) % 1_000_000;
  return `https://image.pollinations.ai/prompt/${encodeURIComponent(styled)}?width=${WIDTH}&height=${HEIGHT}&model=flux&nologo=true&private=true&seed=${seed}`;
}

/**
 * Generate (or fetch from cache) a scene illustration. Returns a permanent
 * URL that survives campaign reloads.
 *
 * Flow:
 *   1. If TOGETHER_API_KEY is missing, return a Pollinations URL and bail
 *      (60–90s in-browser, but at least it works).
 *   2. Check Supabase Storage for a previously-generated image with the
 *      same prompt hash. If present, return the cached public URL.
 *   3. Otherwise call Together's FLUX.1-schnell endpoint (~1–3s), download
 *      the result, upload to Supabase Storage, return the public URL.
 *   4. On any error along the way, fall back to Pollinations so something
 *      shows up.
 */
export async function generateScene(
  prompt: string,
  campaignId: string,
): Promise<string> {
  const apiKey = process.env.TOGETHER_API_KEY;
  const path = `${campaignId}/${hashPrompt(prompt)}.jpg`;
  const admin = db();
  const bucket = admin.storage.from("scenes");

  // 1. Cached?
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

  if (!apiKey) return fallbackImage(prompt);

  // 2. Generate via Together, 3. copy it to Storage so the URL is permanent.
  const tempUrl = await togetherImage(apiKey, prompt + STYLE_SUFFIX, WIDTH, HEIGHT, "Scene");
  if (!tempUrl) return fallbackImage(prompt);
  return (await storeImage(bucket, path, tempUrl, "Scene")) ?? tempUrl;
}
