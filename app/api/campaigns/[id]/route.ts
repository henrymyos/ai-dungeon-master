import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getUserId } from "@/lib/user";

export const runtime = "nodejs";

const Patch = z.object({ title: z.string().trim().min(1).max(120) });

/** Renames the adventure. */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parsed = Patch.safeParse(await req.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: "A name needs 1 to 120 characters." }, { status: 400 });
  const userId = await getUserId();
  const { data, error } = await db()
    .from("dm_campaigns")
    .update({ title: parsed.data.title })
    .eq("id", id)
    .eq("user_id", userId)
    .select("id");
  if (error) {
    console.error("Couldn't rename the adventure.", error.message);
    return NextResponse.json({ error: "Couldn't rename the adventure." }, { status: 500 });
  }
  if (!data.length) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ success: true });
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  // A non-uuid id would fail Postgres's uuid cast and log as a server error.
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  const userId = await getUserId();
  const { error } = await db()
    .from("dm_campaigns")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);
  if (error) {
    console.error("Couldn't delete the adventure.", error.message);
    return NextResponse.json({ error: "Couldn't delete the adventure." }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}
