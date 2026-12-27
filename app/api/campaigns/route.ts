import { after, NextResponse } from "next/server";
import { z } from "zod";
import {
  CLASS_PRESETS,
  db,
  OPENING_NARRATION,
  type CampaignListItem,
  type ClassKey,
} from "@/lib/db";
import { generateStoryArc } from "@/lib/arc";
import { generateOpeningNarration } from "@/lib/opening";
import { getUserId } from "@/lib/user";
import { UNTITLED } from "@/lib/turn-text";
import { refreshPortraitInBackground } from "@/lib/portrait";
import { checkVisitorRate, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";

// Campaign creation kicks off an arc generation + portrait — pricier
// than a turn, so the cap is lower.
const CREATE_LIMIT = 12;
const CREATE_WINDOW_MS = 60 * 60 * 1000;

const NewCampaignBody = z.object({
  scenario: z.string().trim().max(1000).optional(),
  characterName: z.string().trim().min(1).max(40).optional(),
  characterClass: z
    .enum(["Wanderer", "Fighter", "Rogue", "Mage", "Ranger"])
    .optional(),
  backstory: z.string().trim().max(1000).optional(),
});

export async function GET() {
  const userId = await getUserId();
  const { data, error } = await db()
    .from("dm_campaigns")
    .select("id, title, share_token, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });

  if (error) {
    console.error("Couldn't load your adventures.", error.message);
    return NextResponse.json({ error: "Couldn't load your adventures." }, { status: 500 });
  }
  return NextResponse.json({ campaigns: (data ?? []) as CampaignListItem[] });
}

export async function POST(req: Request) {
  const userId = await getUserId();
  const rl = checkVisitorRate("create", userId, req.headers, CREATE_LIMIT, CREATE_WINDOW_MS);
  if (!rl.allowed) {
    return rateLimitResponse(
      rl,
      "You've hit the per-hour new-adventure limit on the public demo.",
    );
  }
  const admin = db();

  // Body is optional — empty/no body means the legacy fog-forest default.
  const raw = await req.json().catch(() => null);
  const parsed = NewCampaignBody.safeParse(raw ?? {});
  const body = parsed.success ? parsed.data : {};
  const scenario = body.scenario || null;
  const cls = (body.characterClass ?? "Wanderer") as ClassKey;
  const preset = CLASS_PRESETS[cls];

  // Custom scenario → bespoke opening narration via Claude. Falls back
  // gracefully if generation fails or no scenario is provided.
  const opening = scenario
    ? await generateOpeningNarration(scenario).catch(() => OPENING_NARRATION)
    : OPENING_NARRATION;

  const { data: campaign, error: cErr } = await admin
    .from("dm_campaigns")
    .insert({
      user_id: userId,
      title: UNTITLED,
      scenario,
    })
    .select("id, title, share_token, updated_at")
    .single();
  if (cErr || !campaign) {
    // Log the database detail; the browser gets the same generic text as below.
    console.error("Couldn't start the adventure.", cErr?.message);
    return NextResponse.json({ error: "Couldn't start the adventure." }, { status: 500 });
  }

  // Opening message + character in parallel.
  const setup = await Promise.all([
    admin.from("dm_messages").insert({
      campaign_id: campaign.id,
      role: "assistant",
      content: opening,
    }),
    admin.from("dm_characters").insert({
      campaign_id: campaign.id,
      name: body.characterName ?? "Wanderer",
      class: cls,
      hp: preset.hp,
      max_hp: preset.hp,
      attributes: preset.attributes,
      inventory: preset.inventory,
      skills: preset.skills,
      backstory: body.backstory ?? null,
    }),
  ]);
  // Without its opening or sheet the campaign is broken; drop it (children
  // cascade) rather than hand back a half-made adventure.
  const setupErr = setup.find((r) => r.error)?.error;
  if (setupErr) {
    await admin.from("dm_campaigns").delete().eq("id", campaign.id);
    console.error("Couldn't start the adventure.", setupErr.message);
    return NextResponse.json({ error: "Couldn't start the adventure." }, { status: 500 });
  }
  // The arc is hidden and takes seconds to write, so the player starts without it;
  // the DM steers by it from the next turn on.
  after(
    generateStoryArc(scenario ? `${scenario}\n\nOpening:\n${opening}` : opening)
      .then((arc) =>
        arc ? admin.from("dm_campaigns").update({ story_arc: arc }).eq("id", campaign.id).is("story_arc", null) : null,
      )
      .catch((e) => console.warn("story arc failed", e)),
  );
  refreshPortraitInBackground(campaign.id);

  return NextResponse.json({ campaign: campaign as CampaignListItem });
}
