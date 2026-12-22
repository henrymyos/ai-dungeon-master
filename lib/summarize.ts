import "server-only";
import { replyText } from "@/lib/reply-text";
import { anthropic, DM_MODEL, SIDE_CALL } from "@/lib/dm";
import { db, type DmCampaign } from "@/lib/db";

/** After how many unsummarized turns we kick off summarization. A "turn"
 *  here is one row in dm_messages — a user action OR a DM response.
 *  Setting this to 16 means we summarize roughly every ~8 player turns. */
const SUMMARIZE_THRESHOLD = 16;
/** How many unsummarized messages to leave verbatim after compression.
 *  Recent context preserves voice and continuity better than a summary. */
const KEEP_RECENT = 6;

const SUMMARY_SYSTEM = `You compress an ongoing fantasy-adventure transcript into a short "Previously…" recap.

Rules:
- 3–5 sentences total. Past tense. Third person referring to "the player" / "you".
- Preserve characters met, places visited, decisions made, injuries sustained, items acquired, and unresolved threads.
- Drop tone, atmosphere, weather, and incidental description.
- Do NOT add anything not present in the transcript. Do NOT speculate.
- Output the recap text only — no header, no quotes, no commentary.`;

type MessageRow = {
  id: number;
  role: "user" | "assistant";
  content: string;
};

/** The oldest unsummarized messages to fold into the recap, keeping the last
 *  KEEP_RECENT verbatim; null while under the threshold (no Claude call). */
export function messagesToCompress<T>(msgs: T[]): T[] | null {
  if (msgs.length < SUMMARIZE_THRESHOLD) return null;
  return msgs.slice(0, msgs.length - KEEP_RECENT);
}

/** One line per message, whitespace collapsed, for the summary prompt. */
export function recapTranscript(msgs: Omit<MessageRow, "id">[]): string {
  return msgs
    .map((m) => `${m.role === "user" ? "PLAYER" : "DM"}: ${m.content.replace(/\s+/g, " ")}`)
    .join("\n");
}

/**
 * If a campaign has more unsummarized messages than the threshold,
 * collapse the oldest portion into a short recap and advance the cursor.
 *
 * Idempotent — safe to call before every turn.
 */
/** The campaign's recap and its cursor as they stand after this call. */
export type RecapState = { summary: string | null; cursor: number | null };

export async function summarizeCampaignIfNeeded(
  campaignId: string,
): Promise<{ summarized: boolean; messagesCollapsed?: number; recap: RecapState } | null> {
  const admin = db();

  const { data: c } = await admin
    .from("dm_campaigns")
    .select("id, summary, summary_through_message_id")
    .eq("id", campaignId)
    .single();
  if (!c) return null;
  const campaign = c as Pick<
    DmCampaign,
    "id" | "summary" | "summary_through_message_id"
  >;
  const recap: RecapState = {
    summary: campaign.summary ?? null,
    cursor: campaign.summary_through_message_id ?? null,
  };

  // Count first (head request, no rows): most turns stay under the
  // threshold, so skip downloading message bodies just to count them.
  let countQ = admin
    .from("dm_messages")
    .select("id", { count: "exact", head: true })
    .eq("campaign_id", campaignId);
  if (campaign.summary_through_message_id != null) {
    countQ = countQ.gt("id", campaign.summary_through_message_id);
  }
  const { count } = await countQ;
  if ((count ?? 0) < SUMMARIZE_THRESHOLD) return { summarized: false, recap };

  // Fetch unsummarized messages.
  let q = admin
    .from("dm_messages")
    .select("id, role, content")
    .eq("campaign_id", campaignId)
    .order("created_at", { ascending: true });
  if (campaign.summary_through_message_id != null) {
    q = q.gt("id", campaign.summary_through_message_id);
  }
  const { data: rows } = await q;
  const msgs = (rows ?? []) as MessageRow[];

  const toCompress = messagesToCompress(msgs);
  if (!toCompress?.length) return { summarized: false, recap };

  const transcript = recapTranscript(toCompress);
  const preface = campaign.summary
    ? `Earlier recap (consolidate with the new transcript):\n${campaign.summary}\n\n`
    : "";

  const res = await anthropic().messages.create({
    model: DM_MODEL,
    max_tokens: 400,
    system: SUMMARY_SYSTEM,
    messages: [
      {
        role: "user",
        content: `${preface}New transcript to fold in:\n${transcript}`,
      },
    ],
  }, SIDE_CALL);
  const text = replyText(res.content);
  if (!text) return { summarized: false, recap };

  const cursor = toCompress[toCompress.length - 1].id;
  const { error } = await admin
    .from("dm_campaigns")
    .update({ summary: text, summary_through_message_id: cursor })
    .eq("id", campaignId);
  // Not saved: the next turn still sees the old recap + full history.
  if (error) return { summarized: false, recap };

  return {
    summarized: true,
    messagesCollapsed: toCompress.length,
    recap: { summary: text, cursor },
  };
}

export type DmContext = {
  /** Pseudo-system prefix capturing summarized older turns. Empty if none. */
  recap: string | null;
  /** Verbatim recent messages — what we send to Claude as message turns. */
  recent: { role: "user" | "assistant"; content: string }[];
};

/** Load the context for a turn: existing summary + post-cursor messages.
 *  Centralized so /api/dm/stream and any other caller stay consistent.
 *  Pass the recap summarizeCampaignIfNeeded returned to skip re-reading it. */
export async function loadDmContext(
  campaignId: string,
  known?: RecapState,
): Promise<DmContext> {
  const admin = db();
  let summary: string | null;
  let cursor: number | null;
  if (known) {
    ({ summary, cursor } = known);
  } else {
    const { data: c } = await admin
      .from("dm_campaigns")
      .select("summary, summary_through_message_id")
      .eq("id", campaignId)
      .single();
    summary = (c?.summary as string | null) ?? null;
    cursor = (c?.summary_through_message_id as number | null) ?? null;
  }

  let q = admin
    .from("dm_messages")
    .select("role, content, id")
    .eq("campaign_id", campaignId)
    .order("created_at", { ascending: true });
  if (cursor != null) q = q.gt("id", cursor);

  // A failed read must not look like an empty history: the DM would restart the story.
  const { data: rows } = await q.throwOnError();
  const recent = (rows ?? []).map((r) => ({
    role: r.role as "user" | "assistant",
    content: r.content as string,
  }));
  return { recap: summary, recent };
}
