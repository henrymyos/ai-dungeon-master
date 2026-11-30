import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getUserId } from "@/lib/user";

export const runtime = "nodejs";

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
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
