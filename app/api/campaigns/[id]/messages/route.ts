import { NextResponse } from "next/server";
import { z } from "zod";
import { db, type DmMessageRow } from "@/lib/db";
import { storeMissedScenes } from "@/lib/imagegen";
import { getUserId } from "@/lib/user";

export const runtime = "nodejs";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  const userId = await getUserId();
  const admin = db();

  // Read together so the story shows a round trip sooner; without the ownership row,
  // a cookie change would let you read someone else's chronicle.
  const [{ data: campaign, error: cErr }, { data, error }] = await Promise.all([
    admin
      .from("dm_campaigns")
      .select("id")
      .eq("id", id)
      .eq("user_id", userId)
      .single(),
    admin
      .from("dm_messages")
      .select("id, campaign_id, role, content, scene, created_at")
      .eq("campaign_id", id)
      // Newest first: the API returns at most 1000 rows, and a very long story
      // should lose its oldest turns from view, not its latest.
      .order("id", { ascending: false }),
  ]);
  if (cErr || !campaign) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (error) {
    console.error("Couldn't load the story.", error.message);
    return NextResponse.json({ error: "Couldn't load the story." }, { status: 500 });
  }
  const messages = (data ?? []).reverse().map((m) => (m.role === "user" ? { ...m, scene: null } : m)); // Not a scene: lib/before-turn.ts.
  storeMissedScenes(id, messages);
  return NextResponse.json({ messages: messages as DmMessageRow[] });
}
