/** Pollinations draws a picture when its address is opened: free and keyless, but one
 *  picture every 45 s per network, so a refused one is worth asking for again. */
export const PICTURE_HOST = "https://image.pollinations.ai/";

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

/** The address that draws `prompt`. The same prompt and `seedFrom` give the same picture. */
export function pictureUrl(prompt: string, width: number, height: number, seedFrom: string): string {
  const seed = Number.parseInt(hash(seedFrom), 36) % 1_000_000;
  return `${PICTURE_HOST}prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&model=flux&nologo=true&private=true&seed=${seed}`;
}

/** Draw the picture and keep it in Supabase Storage, so later views don't wait for
 *  Pollinations. Returns the permanent public URL, or null if any step failed: the
 *  reader's browser then opens the drawing address itself. */
export async function storeImage(
  bucket: Bucket,
  path: string,
  url: string,
  label: string,
): Promise<string | null> {
  try {
    // A stall must not run a turn past its time limit or hold a portrait's runCoalesced slot forever.
    const imgRes = await fetch(url, { signal: AbortSignal.timeout(25_000) });
    if (!imgRes.ok) {
      console.warn(`${label} picture refused`, imgRes.status);
      return null;
    }
    const buf = new Uint8Array(await imgRes.arrayBuffer());
    const { error } = await bucket.upload(path, buf as unknown as ArrayBuffer, {
      contentType: "image/jpeg",
      upsert: true,
    });
    if (error) {
      console.warn(`${label} upload failed`, error.message);
      return null;
    }
    return bucket.getPublicUrl(path).data.publicUrl;
  } catch (err) {
    console.warn(`${label} picture failed`, err);
    return null;
  }
}
