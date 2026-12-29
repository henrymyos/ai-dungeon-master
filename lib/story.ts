import type { DmMessageRow } from "@/lib/db";
import { stripMarkdown } from "@/lib/speech";

export async function fetchStory(campaignId: string, signal?: AbortSignal): Promise<DmMessageRow[]> {
  const res = await fetch(`/api/campaigns/${campaignId}/messages`, { cache: "no-store", signal });
  if (!res.ok) throw new Error("Couldn't load this adventure.");
  return ((await res.json()) as { messages: DmMessageRow[] }).messages;
}

// About a minute in all: a turn can't run longer than that (maxDuration in the stream route).
const WAITS = [1000, 2000, 3000, 5000, 5000, 10_000, 15_000, 20_000];

/** The story once the server has saved the reply to its latest turn, or null when it never
 *  does or `signal` aborts. For a connection that dropped mid-reply: the server finishes
 *  the turn without us, so the reply only has to be fetched. */
export async function lateReply(
  campaignId: string,
  signal: AbortSignal,
  waits: number[] = WAITS,
): Promise<DmMessageRow[] | null> {
  for (const ms of waits) {
    await new Promise<void>((go) => {
      const timer = setTimeout(go, ms);
      signal.addEventListener("abort", () => { clearTimeout(timer); go(); }, { once: true });
    });
    if (signal.aborted) return null;
    try {
      const rows = await fetchStory(campaignId, signal);
      if (rows.at(-1)?.role === "assistant") return rows;
    } catch {
      // Still offline: the next try may get through.
    }
  }
  return null;
}

// stripMarkdown is for reading aloud, so it drops list marks; on paper "2." still matters.
const plainLine = (line: string) => {
  const mark = line.match(/^\s*(?:[-*+]|\d+[.)])\s+/)?.[0].trim();
  const words = stripMarkdown(line);
  return mark && words ? `${mark} ${words}` : words;
};

/** The whole story as a plain text file: the player's actions behind "> ", the DM's words
 *  without markdown marks, a blank line between paragraphs. */
export function storyText(title: string, rows: Pick<DmMessageRow, "role" | "content">[]): string {
  const parts = rows.map((r) =>
    r.role === "user"
      ? `> ${r.content.trim()}`
      : r.content.split(/\n+/).map(plainLine).filter(Boolean).join("\n\n"),
  );
  return [title, ...parts].filter(Boolean).join("\n\n") + "\n";
}

/** A title as a file name every system accepts. */
export const storyFileName = (title: string, type: "txt" | "png" = "txt") =>
  `${title.replace(/[^\p{L}\p{N} '-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60).trim() || "My adventure"}.${type}`;
