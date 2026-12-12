// Share links are unlisted: a 16-char lowercase hex token is the only key.
// Minting and checking live together so the format can't drift apart.
export const mintShareToken = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);

/** Junk or probing tokens are rejected before they reach Supabase. */
export const isShareToken = (t: string) => /^[0-9a-f]{16}$/.test(t);
