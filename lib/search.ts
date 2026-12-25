const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Every word of `query` is somewhere in `text`: any order, ignoring case, accents and punctuation. */
export function matchesWords(text: string, query: string): boolean {
  const t = plain(text).replace(/['’]/g, "");
  return plain(query).replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u).every((w) => t.includes(w));
}
