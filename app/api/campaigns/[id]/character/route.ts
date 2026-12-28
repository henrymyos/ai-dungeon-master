import { NextResponse } from "next/server";
import { z } from "zod";
import {
  db,
  kitForClassChange,
  type DmCharacter,
} from "@/lib/db";
import { getUserId } from "@/lib/user";
import { isStored, refreshPortraitInBackground } from "@/lib/portrait";
import { checkVisitorRate, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";

// Name/class edits regenerate the portrait (a new image per new
// signature), so they get their own cap like turns and new adventures.
const PORTRAIT_LIMIT = 20;
const PORTRAIT_WINDOW_MS = 60 * 60 * 1000;

async function ownsCampaign(id: string, userId: string) {
  const { data } = await db()
    .from("dm_campaigns")
    .select("id")
    .eq("id", id)
    .eq("user_id", userId)
    .single();
  return !!data;
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  const userId = await getUserId();
  if (!(await ownsCampaign(id, userId)))
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { data, error } = await db()
    .from("dm_characters")
    .select(
      "id, campaign_id, name, class, hp, max_hp, attributes, inventory, skills, portrait_url, portrait_hash, backstory, created_at, updated_at",
    )
    .eq("campaign_id", id)
    .single();
  if (error || !data)
    return NextResponse.json({ error: "Character missing" }, { status: 404 });

  // Lazy backfill: any character without a stored portrait (older campaigns,
  // or a drawing that was refused) gets one kicked
  // off the moment the client polls. The poll loop in app/page.tsx will
  // pick up the new URL on its next tick.
  if (!isStored(data.portrait_url)) refreshPortraitInBackground(id);

  return NextResponse.json({ character: data as DmCharacter });
}

const Patch = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  class: z.enum(["Wanderer", "Fighter", "Rogue", "Mage", "Ranger"]).optional(),
  backstory: z.string().max(1000).optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  const userId = await getUserId();
  if (!(await ownsCampaign(id, userId)))
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const raw = await req.json().catch(() => null);
  const parsed = Patch.safeParse(raw);
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });

  if (parsed.data.class || parsed.data.name) {
    const rl = checkVisitorRate("portrait", userId, req.headers, PORTRAIT_LIMIT, PORTRAIT_WINDOW_MS);
    if (!rl.allowed)
      return rateLimitResponse(rl, "You've hit the per-hour character-change limit on the public demo.");
  }

  const update: Partial<DmCharacter> & { updated_at: string } = {
    updated_at: new Date().toISOString(),
  };
  if (parsed.data.class || parsed.data.name) {
    const { data: current, error: readErr } = await db()
      .from("dm_characters")
      .select("name, class")
      .eq("campaign_id", id)
      .single();
    if (readErr) {
      console.error("Couldn't read the character.", readErr.message);
      return NextResponse.json({ error: "Couldn't save the character." }, { status: 500 });
    }
    if (parsed.data.name && parsed.data.name !== current.name) update.name = parsed.data.name;
    if (parsed.data.class) Object.assign(update, kitForClassChange(current.class, parsed.data.class));
    // The old picture shows someone else now. Without one the sheet waits for the new drawing;
    // with it, the page kept the old face until a later turn.
    if (update.name || update.class) update.portrait_url = null;
  }
  if (parsed.data.backstory !== undefined) {
    update.backstory = parsed.data.backstory.trim() || null;
  }

  const { data, error } = await db()
    .from("dm_characters")
    .update(update)
    .eq("campaign_id", id)
    .select()
    .single();
  if (error) {
    console.error("Couldn't save the character.", error.message);
    return NextResponse.json({ error: "Couldn't save the character." }, { status: 500 });
  }

  // Drawn in the background so the response is snappy.
  if (update.portrait_url === null) refreshPortraitInBackground(id);

  return NextResponse.json({ character: data as DmCharacter });
}
