import type { DmMessageRow } from "@/lib/db";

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
