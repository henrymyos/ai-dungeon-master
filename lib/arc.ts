import "server-only";
import { replyJson } from "@/lib/reply-text";
import { anthropic, DM_MODEL, SIDE_CALL } from "@/lib/dm";
import type { StoryArc } from "@/lib/db";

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
): Promise<StoryArc | null> {
  const client = anthropic();
  const res = await client.messages.create({
    model: DM_MODEL,
    max_tokens: 900,
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: `Opening narration:\n\n${opening}\n\nDesign the hidden arc.`,
      },
    ],
  }, { ...SIDE_CALL, timeout: 30_000 }); // up to 900 tokens, so more room than the others

  return parseStoryArc(replyJson(res.content));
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
