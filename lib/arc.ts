import "server-only";
import { replyJson } from "@/lib/reply-text";
import { anthropic, DM_MODEL, SIDE_CALL } from "@/lib/dm";
import { db, type StoryArc } from "@/lib/db";
import { recapTranscript } from "@/lib/summarize";

const SYSTEM = `You are designing a hidden 3-act story arc for a dark-fantasy text adventure. Return STRICT JSON, no prose:

{
  "acts": [
    { "name": "Act I — Setup",      "beats": [{"title": "...", "goal": "..."}, ...] },
    { "name": "Act II — Complication","beats": [{"title": "...", "goal": "..."}, ...] },
    { "name": "Act III — Resolution","beats": [{"title": "...", "goal": "..."}, ...] }
  ]
}

Rules:
- Exactly three acts.
- Each act has 2 or 3 beats; total of 6–9 beats.
- Each beat's "title" is a short label (max 6 words).
- Each beat's "goal" is one sentence: what should happen for the story to progress.
- The arc must be specific to the opening scene given. Don't reuse generic fantasy plots.
- Stay open-ended: don't dictate the player's exact actions, just the events they should encounter.
- Output the JSON only.`;

export async function generateStoryArc(
  opening: string,
  sequelTo: StoryArc | null = null,
): Promise<StoryArc | null> {
  const client = anthropic();
  const res = await client.messages.create({
    model: DM_MODEL,
    max_tokens: 900,
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: sequelTo
          ? `The story so far:\n\n${opening}\n\nIts arc is finished: ${beatsOf(sequelTo).map((b) => b.title).join("; ")}.\n\nDesign the hidden arc of what comes next. It grows out of this story: loose ends, people the player met, what their choices set loose. Don't repeat a finished beat.`
          : `Opening narration:\n\n${opening}\n\nDesign the hidden arc.`,
      },
    ],
  }, { ...SIDE_CALL, timeout: 30_000 }); // up to 900 tokens, so more room than the others

  return parseStoryArc(replyJson(res.content));
}

export const beatsOf = (arc: StoryArc) => arc.acts.flatMap((a) => a.beats);

/** Once every beat is played, writes the next acts behind them, so a long adventure doesn't run
 *  out of plot; a story whose first arc failed gets one here too. Added to the same arc: Undo
 *  and Branch only know the beat's number. */
export async function writeNextChapter(campaignId: string): Promise<void> {
  const admin = db();
  const { data: c } = await admin
    .from("dm_campaigns")
    .select("scenario, summary, story_arc, current_beat")
    .eq("id", campaignId)
    .single()
    .throwOnError();
  const arc = c.story_arc as StoryArc | null;
  const acts = arc?.acts ?? [];
  if (arc && c.current_beat < beatsOf(arc).length) return;
  const { data: latest } = await admin
    .from("dm_messages")
    .select("role, content")
    .eq("campaign_id", campaignId)
    .order("id", { ascending: false })
    .limit(10)
    .throwOnError();
  const story = [c.scenario, c.summary, recapTranscript(latest.reverse())].filter(Boolean).join("\n\n");
  const next = await generateStoryArc(story, arc);
  if (!next) return;
  await admin
    .from("dm_campaigns")
    .update({ story_arc: { acts: [...acts, ...next.acts] } })
    .eq("id", campaignId)
    .eq("current_beat", c.current_beat) // not if the last turn was undone meanwhile
    .is(`story_arc->acts->${acts.length}`, null) // nor if an overlapping turn already added a chapter
    .throwOnError();
}

type RawBeat = { title?: unknown; goal?: unknown };
type RawAct = { name?: unknown; beats?: unknown };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";

/** The model's JSON as a StoryArc: at most 3 acts x 3 beats, trimmed; skips malformed or untitled beats and empty acts; null if nothing usable. */
export function parseStoryArc(raw: string): StoryArc | null {
  try {
    const parsed = JSON.parse(raw) as { acts?: unknown } | null;
    if (!isObj(parsed) || !Array.isArray(parsed.acts)) return null;
    const acts = parsed.acts
      .slice(0, 3)
      .filter(isObj)
      .map((a: RawAct) => ({
        name: String(a.name ?? "").trim(),
        beats: (Array.isArray(a.beats) ? a.beats : [])
          .filter(isObj)
          .map((b: RawBeat) => ({ title: String(b.title ?? "").trim(), goal: String(b.goal ?? "").trim() }))
          .filter((b) => b.title)
          .slice(0, 3),
      }))
      .filter((a) => a.beats.length);
    return acts.length ? { acts } : null;
  } catch {
    return null;
  }
}
