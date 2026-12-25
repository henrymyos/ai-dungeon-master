import { NextResponse } from "next/server";
import { z } from "zod";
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
 * Caveat baked into the UX: we do NOT roll back character HP / inventory
 * / world state. Tool mutations were already persisted and could have
 * downstream effects; trying to reverse them would tangle the state
 * machine. The narration rewinds; the consequences linger.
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
    .select("id, role, content")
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

  // A failed delete must not report success: the client would replay the
  // action on top of the turn that is still there.
  const { error: delErr } = await admin
    .from("dm_messages")
    .delete()
    .in("id", turn.ids);
  if (delErr) {
    console.error("Rewind failed.", delErr.message);
    return NextResponse.json({ error: "Rewind failed." }, { status: 500 });
  }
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
