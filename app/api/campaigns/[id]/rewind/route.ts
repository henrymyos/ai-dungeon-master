import { NextResponse } from "next/server";
import { z } from "zod";
import { restoreTurn } from "@/lib/before-turn";
import { db } from "@/lib/db";
import { getUserId } from "@/lib/user";
import { autoTitle, lastTurn, UNTITLED } from "@/lib/turn-text";

export const runtime = "nodejs";

// The action the player sees as the last turn; older tabs send no body.
const Body = z.object({ expected: z.string().optional() });

/**
 * Rewind the last turn: delete the most recent user + assistant pair.
 * Returns the deleted user message's content so the client can replay
 * (retry), modify (edit), or just refresh (undo).
 *
 * What the turn did to the character and world is taken back too, when it
 * was noted (lib/before-turn.ts): turns from before Dec 25 2026 and ones
 * copied into a branch have no note, so there only the narration rewinds.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  const userId = await getUserId();

  const admin = db();
  const { data: own } = await admin
    .from("dm_campaigns")
    .select("id, title, summary_through_message_id")
    .eq("id", id)
    .eq("user_id", userId)
    .single();
  if (!own)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Pull the most recent few rows in descending id order.
  const { data: recent, error } = await admin
    .from("dm_messages")
    .select("id, role, content, scene, created_at")
    .eq("campaign_id", id)
    .order("id", { ascending: false })
    .limit(6);
  if (error) {
    console.error("Rewind failed.", error.message);
    return NextResponse.json({ error: "Rewind failed." }, { status: 500 });
  }
  // Nothing to rewind (only the opening narration exists), or the turn on the
  // player's screen was never saved.
  const turn = lastTurn(recent ?? [], parsed.data.expected);
  if (!turn) return NextResponse.json({ deleted: [], lastUserAction: null });

  // Before the delete, which takes the note along: if this fails, Undo can be tried again.
  const undone = recent!.find((r) => r.id === turn.ids.at(-1))!;
  if (undone.scene?.before) {
    try {
      await restoreTurn(id, undone.created_at, undone.scene.before);
    } catch (e) {
      console.error("Rewind failed.", e);
      return NextResponse.json({ error: "Rewind failed." }, { status: 500 });
    }
  }

  // A failed delete must not report success: the client would replay the
  // action on top of the turn that is still there.
  const { data: deleted, error: delErr } = await admin
    .from("dm_messages")
    .delete()
    .in("id", turn.ids)
    .select("id, scene");
  if (delErr) {
    console.error("Rewind failed.", delErr.message);
    return NextResponse.json({ error: "Rewind failed." }, { status: 500 });
  }
  // No reply yet: after Stop the turn may still have been writing until its row went
  // (from here on it notices), so take back what landed since the first restore.
  const late = turn.ids.length === 1 && deleted[0]?.scene?.before;
  if (late)
    await restoreTurn(id, undone.created_at, late).catch((e) => console.error("Late changes not taken back.", e));
  // Undoing past the recap: it still tells the undone turns, so drop it. The next
  // turn sends or re-summarizes the full history, like a fork before the recap.
  const inRecap = turn.ids.some((t) => t <= (own.summary_through_message_id ?? 0));
  // Its very first action undone: the name that came from it goes too (a name the player chose stays).
  const rest = (recent ?? []).filter((r) => !turn.ids.includes(r.id));
  const unnamed =
    (recent ?? []).length < 6 && !rest.some((r) => r.role === "user") && own.title === autoTitle(turn.action);
  await admin
    .from("dm_campaigns")
    .update({
      updated_at: new Date().toISOString(),
      ...(unnamed ? { title: UNTITLED } : {}),
      ...(inRecap ? { summary: null, summary_through_message_id: null } : {}),
    })
    .eq("id", id);

  return NextResponse.json({ deleted: turn.ids, lastUserAction: turn.action });
}
