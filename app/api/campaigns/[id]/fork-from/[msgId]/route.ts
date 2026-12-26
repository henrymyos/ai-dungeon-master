import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getUserId } from "@/lib/user";
import type { BeforeTurn } from "@/lib/before-turn";
import { forkSummaryCursor } from "@/lib/fork";
import { checkRate, rateLimitResponse } from "@/lib/ratelimit";

export const runtime = "nodejs";

// Each fork copies the whole history into new rows, so cap it like new adventures
// to keep a script from filling the free-tier database.
const FORK_LIMIT = 30;
const FORK_WINDOW_MS = 60 * 60 * 1000;

/** Unwraps a Supabase result, throwing its error so the fork can roll back. */
function ok<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw res.error;
  return res.data;
}

/**
 * Fork a campaign at a specific message. The new campaign:
 *   - inherits the source's title (prefixed "Fork of "), recap (only
 *     when it ends at or before the fork point), time,
 *     weather, story arc, current beat, scenario (the DM's setting)
 *   - copies the player's character, and the NPCs, locations, lore, statuses
 *     and quests that existed at the fork point; a quest that closed later is
 *     open again
 *   - takes HP, items, skills, statuses, time, weather and beat back to the
 *     fork point, from the undo notes of the turns after it (lib/before-turn.ts;
 *     turns from before Dec 25 2026 have none, so their changes stay)
 *   - copies messages up to and INCLUDING the fork point
 *   - skips the source's active encounter (if any) — combat doesn't
 *     reset on a save point
 *   - clears the share_token (each branch gets its own)
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string; msgId: string }> },
) {
  const { id, msgId } = await params;
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  // Before the rate limit, so a malformed link doesn't use up a fork slot.
  const msgIdNum = Number(msgId);
  if (!Number.isSafeInteger(msgIdNum) || msgIdNum < 1)
    return NextResponse.json({ error: "Invalid message id" }, { status: 400 });
  const userId = await getUserId();
  const rl = checkRate(`fork:${userId}`, FORK_LIMIT, FORK_WINDOW_MS);
  if (!rl.allowed)
    return rateLimitResponse(rl, "You've hit the per-hour branch limit on the public demo.");
  const admin = db();

  // 1. Ownership + source row.
  const { data: source } = await admin
    .from("dm_campaigns")
    .select(
      "id, title, scenario, summary, summary_through_message_id, time_minutes, day_count, weather, story_arc, current_beat",
    )
    .eq("id", id)
    .eq("user_id", userId)
    .single();
  if (!source)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  // 2. Make sure the fork point belongs to this campaign.
  const { data: fork } = await admin
    .from("dm_messages")
    .select("id, created_at")
    .eq("id", msgIdNum)
    .eq("campaign_id", id)
    .single();
  if (!fork)
    return NextResponse.json({ error: "Fork point not found" }, { status: 404 });

  // What the turns after the fork point changed, oldest first. A turn that changed
  // nothing has no note, so the first one tells how things were at the fork point.
  const { data: later, error: laterErr } = await admin
    .from("dm_messages")
    .select("before:scene->before")
    .eq("campaign_id", id)
    .eq("role", "user")
    .gt("id", msgIdNum)
    .not("scene->before", "is", null)
    .order("id");
  if (laterErr) {
    console.error("fork notes not read", laterErr.message);
    return NextResponse.json({ error: "Fork failed" }, { status: 500 });
  }
  const notes = later.map((r) => r.before as unknown as BeforeTurn);
  const then = notes.at(0);

  // 3. Create the new campaign.
  const newTitle = source.title.startsWith("Fork of ")
    ? source.title
    : `Fork of ${source.title}`;
  const { data: cloned, error: cErr } = await admin
    .from("dm_campaigns")
    .insert({
      user_id: userId,
      title: newTitle.slice(0, 120),
      scenario: source.scenario,
      // The recap is set after the messages copy (step 5): its cursor must
      // point at the fork's own message ids, not the source's.
      time_minutes: source.time_minutes,
      day_count: source.day_count,
      weather: source.weather,
      story_arc: source.story_arc,
      current_beat: source.current_beat,
      ...then?.campaign,
    })
    .select()
    .single();
  if (cErr || !cloned)
    return NextResponse.json({ error: "Fork failed" }, { status: 500 });
  const newId = cloned.id as string;

  // Steps 4-7 copy the rest. A failed read or write would leave a fork with
  // a missing sheet or history, so undo the whole fork instead (every child
  // table cascades on campaign delete).
  try {
    // 4. Clone the character row. Both ids feed the statuses copy in step 7.
    const ch = ok(
      await admin
        .from("dm_characters")
        .select(
          "id, name, class, hp, max_hp, attributes, inventory, skills, backstory, portrait_url, portrait_hash",
        )
        .eq("campaign_id", id)
        .maybeSingle(),
    );
    const { id: oldCharId, ...chCols } = ch ?? {};
    const newChar = ok(
      await admin
        .from("dm_characters")
        .insert({
          campaign_id: newId,
          ...chCols,
          // Another class picked since then came with its own HP and gear.
          ...(then?.character?.class === ch?.class ? then?.character : {}),
        })
        .select("id")
        .single(),
    );

    // 5. Copy messages up to and including the fork point.
    const msgs = ok(
      await admin
        .from("dm_messages")
        .select(
          "id, role, content, scene, created_at, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens",
        )
        .eq("campaign_id", id)
        .lte("id", msgIdNum)
        // Newest first: at most 1000 rows come back, and the ones next to the
        // fork point must be among them.
        .order("id", { ascending: false }),
    )?.reverse();
    if (msgs && msgs.length > 0) {
      const rows = msgs.map((m) => {
        const row: Record<string, unknown> = { ...m, campaign_id: newId };
        delete row.id; // the fork's rows get their own ids
        if (m.role === "user") row.scene = null; // undo notes name the original's rows
        return row;
      });
      const inserted = ok(
        await admin.from("dm_messages").insert(rows).select("id"),
      );
      // ids are assigned in insert order; sort in case rows come back otherwise.
      const newIds = (inserted ?? []).map((r) => r.id as number).sort((a, b) => a - b);
      const cursor = forkSummaryCursor(
        source.summary_through_message_id,
        msgs.map((m) => m.id as number),
        newIds,
      );
      if (cursor != null) {
        ok(
          await admin
            .from("dm_campaigns")
            .update({ summary: source.summary, summary_through_message_id: cursor })
            .eq("id", newId),
        );
        cloned.summary = source.summary;
        cloned.summary_through_message_id = cursor;
      }
    }

    // 6. Copy NPCs / locations / lore / quests, without the ones met after the
    // fork point: the DM would know them before the player does. A turn's rows are
    // written before its reply is saved, so the fork point's own rows are kept.
    const childCopiers: {
      from: string;
      note?: "npcs" | "locations" | "quests";
      since: string;
      cols: string[];
    }[] = [
      {
        from: "dm_npcs",
        note: "npcs",
        since: "first_seen_at",
        cols: [
          "name",
          "description",
          "attitude",
          "relationship",
          "notes",
          "first_seen_at",
          "last_seen_at",
        ],
      },
      {
        from: "dm_locations",
        note: "locations",
        since: "first_visited_at",
        cols: [
          "name",
          "description",
          "notes",
          "first_visited_at",
          "last_visited_at",
        ],
      },
      { from: "dm_lore", since: "created_at", cols: ["fact", "created_at"] },
      {
        from: "dm_quests",
        note: "quests",
        since: "created_at",
        cols: [
          "name",
          "description",
          "status",
          "notes",
          "created_at",
          "updated_at",
        ],
      },
    ];
    for (const { from, note, since, cols } of childCopiers) {
      const data = ok(
        await admin
          .from(from)
          .select(["id", ...cols].join(", "))
          .eq("campaign_id", id)
          .lte(since, fork.created_at),
      );
      const rows = (data as Record<string, unknown>[] | null) ?? [];
      if (rows.length > 0) {
        const known = note ? notes.flatMap((n): object[] => n[note]) as Record<string, unknown>[] : [];
        const asThen = rows.map((now) => {
          const row = known.find((k) => k.id === now.id) ?? now;
          return Object.fromEntries(cols.map((c) => [c, row[c]]));
        });
        const scoped = asThen.map((row) => ({
          ...row,
          // Closed after the fork point: still to be done on this branch.
          ...(from === "dm_quests" &&
          row.status !== "active" &&
          Date.parse(row.updated_at as string) > Date.parse(fork.created_at)
            ? { status: "active", notes: null }
            : {}),
          campaign_id: newId,
        }));
        ok(await admin.from(from).insert(scoped));
      }
    }

    // 7. Copy statuses (scoped to the new character).
    if (newChar && oldCharId) {
      const statuses =
        then?.statuses.filter((s) => Date.parse(s.created_at) <= Date.parse(fork.created_at)) ??
        ok(
          await admin
            .from("dm_statuses")
            .select("name, kind, description, expires_at_minutes, created_at")
            .eq("character_id", oldCharId)
            .lte("created_at", fork.created_at),
        );
      if (statuses && statuses.length > 0) {
        const rows = statuses.map(({ name, kind, description, expires_at_minutes, created_at }) => ({
          name,
          kind,
          description,
          expires_at_minutes,
          created_at,
          character_id: newChar.id,
        }));
        ok(await admin.from("dm_statuses").insert(rows));
      }
    }
  } catch (e) {
    console.error("fork copy failed", e);
    await admin.from("dm_campaigns").delete().eq("id", newId);
    return NextResponse.json({ error: "Fork failed" }, { status: 500 });
  }

  return NextResponse.json({ campaign: cloned });
}
