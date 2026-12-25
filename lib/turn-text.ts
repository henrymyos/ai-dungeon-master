import type Anthropic from "@anthropic-ai/sdk";

type Row = { id: number; role: string; content: string };

/** What an adventure is called until the player's first action, or a rename. */
export const UNTITLED = "A new adventure";

/** The name an adventure gets from its first action. */
export const autoTitle = (action: string) => action.trim().replace(/\s+/g, " ").slice(0, 60);

/**
 * The rows of the last turn: trailing assistant rows, then the user row that
 * prompted them. `rows` is newest first. Null when there is no user turn yet,
 * or when the last saved action isn't `expected`, the one the player sees: a
 * turn that never reached the server must not take the one before it down.
 */
export function lastTurn(
  rows: Row[],
  expected?: string,
): { ids: number[]; action: string } | null {
  const i = rows.findIndex((r) => r.role === "user");
  if (i === -1) return null;
  const action = rows[i].content;
  if (expected !== undefined && action !== expected) return null;
  return { ids: rows.slice(0, i + 1).map((r) => r.id), action };
}

/** `next` with a paragraph break in front when it would run into `prev`: the
 *  DM narrates before and after a tool call without whitespace in between. */
export function nextParagraph(prev: string, next: string): string {
  return prev && !/\s$/.test(prev) && !/^\s/.test(next) ? `\n\n${next}` : next;
}

/** Hands each piece of narration to `onText` as Claude writes it, with the
 *  paragraph break decided once per text block. Returns `soFar` plus the new text. */
export async function streamText(
  events: AsyncIterable<Anthropic.MessageStreamEvent>,
  soFar: string,
  onText: (text: string) => void,
): Promise<string> {
  let blockStart = true;
  for await (const e of events) {
    if (e.type === "content_block_start") blockStart = true;
    if (e.type !== "content_block_delta" || e.delta.type !== "text_delta" || !e.delta.text) continue;
    const text = blockStart ? nextParagraph(soFar, e.delta.text) : e.delta.text;
    blockStart = false;
    soFar += text;
    onText(text);
  }
  return soFar;
}
