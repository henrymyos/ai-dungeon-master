import "server-only";

const TOGETHER_ENDPOINT = "https://api.together.xyz/v1/images/generations";
// Together's serverless FLUX.1-schnell — ~$0.003/image, ~1–3s.
// The "FLUX.1-schnell-Free" variant exists but is no longer
// serverless (requires a dedicated endpoint), so we use the standard
// paid serverless one. $5 of credits lasts ~1,600 images.
const TOGETHER_MODEL = "black-forest-labs/FLUX.1-schnell";
const STEPS = 4;

type TogetherResponse = { data?: { url?: string }[]; error?: { message?: string } };

type Bucket = {
  upload(
    path: string,
    body: ArrayBuffer,
    opts: { contentType: string; upsert: boolean },
  ): Promise<{ error: { message: string } | null }>;
  getPublicUrl(path: string): { data: { publicUrl: string } };
};

/** Cheap, stable, URL-safe hash of a string. Used to make storage keys
 *  deterministic so identical prompts cache instead of regenerating. */
export function hash(s: string): string {
  let h = 7;
  for (const ch of s) h = ((h << 5) - h + ch.charCodeAt(0)) >>> 0;
  return h.toString(36);
}

/** One FLUX.1-schnell image from Together. Returns its temporary URL, or
 *  null on any failure (logged with `label`). */
export async function togetherImage(
  apiKey: string,
  prompt: string,
  width: number,
  height: number,
  label: string,
): Promise<string | null> {
  try {
    const res = await fetch(TOGETHER_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: TOGETHER_MODEL,
        prompt,
        width,
        height,
        steps: STEPS,
        n: 1,
        response_format: "url",
      }),
      // A stall must not run a turn past its time limit or hold a portrait's
      // runCoalesced slot forever; callers fall back instead.
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      console.warn(`${label} Together non-OK`, res.status, await res.text().catch(() => ""));
      return null;
    }
    const json = (await res.json()) as TogetherResponse;
    const url = json.data?.[0]?.url ?? null;
    if (!url) console.warn(`${label} Together returned no URL`, json.error?.message);
    return url;
  } catch (err) {
    console.warn(`${label} Together fetch failed`, err);
    return null;
  }
}

/** Copy a temporary image URL into Supabase Storage so it survives reloads.
 *  Returns the permanent public URL, or null if any step failed. */
export async function storeImage(
  bucket: Bucket,
  path: string,
  tempUrl: string,
  label: string,
): Promise<string | null> {
  try {
    const imgRes = await fetch(tempUrl, { signal: AbortSignal.timeout(10_000) });
    if (!imgRes.ok) return null;
    const buf = new Uint8Array(await imgRes.arrayBuffer());
    const { error } = await bucket.upload(path, buf as unknown as ArrayBuffer, {
      contentType: "image/jpeg",
      upsert: true,
    });
    if (error) {
      console.warn(`${label} upload failed, using temp URL`, error.message);
      return null;
    }
    return bucket.getPublicUrl(path).data.publicUrl;
  } catch (err) {
    console.warn(`${label} storage step failed, using temp URL`, err);
    return null;
  }
}
