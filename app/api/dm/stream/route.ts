import { after } from "next/server";
import { z } from "zod";
import Anthropic, { AnthropicError } from "@anthropic-ai/sdk";
import {
  anthropic,
  buildStaticSystemPrompt,
  buildDynamicStateBlock,
  DM_MODEL,
  DM_TOOLS,
} from "@/lib/dm";
import { beatsOf, writeNextChapter } from "@/lib/arc";
import { beforeTurn, restoreTurn } from "@/lib/before-turn";
import { executeTool, type ToolEvent } from "@/lib/tools";
type SceneEvent = Extract<ToolEvent, { kind: "set_scene" }>;
import { db, type DmCharacter } from "@/lib/db";
import { loadDmContext, summarizeCampaignIfNeeded } from "@/lib/summarize";
import { loadWorld } from "@/lib/world";
import { nameKey } from "@/lib/name-key";
import { getUserId } from "@/lib/user";
import { checkVisitorRate, rateLimitResponse } from "@/lib/ratelimit";
import { sceneFromNarration } from "@/lib/scene-from-narration";
import { fallbackImage, generateScene } from "@/lib/imagegen";
import { sseStream } from "@/lib/sse";
import { autoTitle, streamText, UNTITLED } from "@/lib/turn-text";

export const runtime = "nodejs";
export const maxDuration = 60;

// Stop runaway bots from torching Anthropic credits. Generous
// enough that a real player won't notice.
const STREAM_LIMIT = 40;
const STREAM_WINDOW_MS = 60 * 60 * 1000;

const Body = z.object({
  campaignId: z.uuid(),
  action: z.string().trim().min(1).max(2000),
});

const storyUnread = () =>
  new Response(JSON.stringify({ error: "Couldn't read the story so far. Try again." }), {
    status: 500,
    headers: { "Content-Type": "application/json" },
  });
const unread = (e: unknown) => {
  console.error("Couldn't read the story so far.", e);
  return null;
};

export async function POST(req: Request) {
  const userId = await getUserId();
  const rl = checkVisitorRate("stream", userId, req.headers, STREAM_LIMIT, STREAM_WINDOW_MS);
  if (!rl.allowed) {
    return rateLimitResponse(
      rl,
      "You've hit the per-hour turn limit on the public demo. Try again later.",
    );
  }
  const raw = await req.json().catch(() => null);
  const parsed = Body.safeParse(raw);
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: "Invalid request body." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  const { campaignId, action } = parsed.data;
  const admin = db();

  // Independent reads, so one round trip before the turn is saved: the ownership check, the
  // character sheet for the DM, and prior user turns for the title heuristic.
  const [{ data: campaign, error: ownErr }, { data: charRow, error: charErr }, { count: priorUserCount, error: countErr }] =
    await Promise.all([
      admin
        .from("dm_campaigns")
        .select("id, title, scenario, summary, summary_through_message_id")
        .eq("id", campaignId)
        .eq("user_id", userId)
        .single(),
      admin
        .from("dm_characters")
        .select(
          "id, campaign_id, name, class, hp, max_hp, attributes, inventory, skills, backstory, portrait_url, portrait_hash, created_at, updated_at",
        )
        .eq("campaign_id", campaignId)
        .single(),
      admin
        .from("dm_messages")
        .select("id", { count: "exact", head: true })
        .eq("campaign_id", campaignId)
        .eq("role", "user"),
    ]);
  if (ownErr || !campaign) {
    return new Response(JSON.stringify({ error: "Campaign not found." }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  // Without them the DM would play a hero with no HP or items, and a failed count
  // would rename the adventure after this turn.
  // (PGRST116: there is no sheet, which isn't a failed read.)
  const readErr = countErr ?? (charErr?.code === "PGRST116" ? null : charErr);
  if (readErr) {
    console.error("Couldn't read the character.", readErr);
    return storyUnread();
  }
  const character = (charRow ?? null) as DmCharacter | null;

  // World state, once per turn: it takes two round trips and doesn't depend on the turn's own
  // row, so it starts here. Tools that mutate it (record_npc, advance_time, etc.) feed their
  // effects back to Claude via tool_results, which is sufficient mid-turn coherence.
  const worldRead = loadWorld(campaignId).catch(unread);

  // Persist the player turn immediately.
  // Stop before calling Claude if the turn can't be saved: otherwise the
  // reply is paid for but the player's action is missing from the log.
  const { data: turn, error: turnErr } = await admin
    .from("dm_messages")
    .insert({ campaign_id: campaignId, role: "user", content: action })
    .select("id, created_at")
    .single();
  if (turnErr) {
    return new Response(JSON.stringify({ error: "Could not save your turn." }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Auto-title on first action, unless the player already gave it a name.
  const nextTitle =
    (priorUserCount ?? 0) === 0 && campaign.title === UNTITLED ? autoTitle(action) || null : null;
  // Run together to save round trips before the first token: bump updated_at (and the
  // auto-title), and read the recap and the turns after it.
  const [, context, world] = await Promise.all([
    admin
      .from("dm_campaigns")
      .update({
        updated_at: new Date().toISOString(),
        ...(nextTitle ? { title: nextTitle } : {}),
      })
      .eq("id", campaignId),
    loadDmContext(campaignId, {
      summary: campaign.summary,
      cursor: campaign.summary_through_message_id,
    }).catch(unread),
    worldRead,
  ]);
  if (!context || !world) {
    // The chat hands the text back on an error, so the saved turn has to go too.
    await admin.from("dm_messages").delete().eq("id", turn.id);
    return storyUnread();
  }
  const { recap, recent } = context;
  // Out of plot, or never had one: writing the first arc can fail. Not on the first turn, when
  // it may still be on its way.
  let needsActs = world.arc ? world.current_beat >= beatsOf(world.arc).length : (priorUserCount ?? 0) > 0;

  // Once the reply is saved, a long campaign's old turns are folded into a recap for the next
  // turn (on failure it sends full history), and a story out of plot gets its next acts. Not
  // held up by the picture: together they could run past maxDuration, and the next turn needs them.
  let upkeep: Promise<unknown> | undefined;

  const { body, finished } = sseStream(async (send, gone) => {
    const totals = {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_creation_tokens: 0,
    };

    // Scenes are drawn while the DM keeps writing: it calls set_scene first,
    // so waiting for the picture held up every word of the turn.
    let scenes = Promise.resolve();

    // How things were before the turn: Undo and Retry put it back. Saved before a tool
    // changes anything, as after Stop they can come while this turn still runs.
    // False once they have: its row is gone.
    const touched = new Set<string>();
    const note = async () => {
      const scene = { before: beforeTurn(character, world, touched) };
      const { data, error } = await admin
        .from("dm_messages")
        .update({ scene })
        .eq("id", turn.id)
        .select("id")
        .maybeSingle();
      if (error) console.warn("undo note not saved", error.message);
      return !!(data || error);
    };

    try {
      if (nextTitle) send({ type: "title", title: nextTitle });

      // Build messages. The recap, if present, becomes a fake assistant
      // turn at the very start ("Previously…") so Claude treats it as
      // canon without thinking it's a player utterance.
      const messages: Anthropic.MessageParam[] = [];
      if (recap) {
        messages.push({
          role: "assistant",
          content: `[Previously…]\n${recap}`,
        });
      }
      for (const m of recent) {
        messages.push({ role: m.role, content: m.content });
      }

      // Split: cache the static instructions block (stable), then
      // append the dynamic state without a cache_control so it doesn't
      // poison the cache when HP / NPCs / time change between turns.
      const dynamic = buildDynamicStateBlock(
        character,
        world,
        (campaign as { scenario?: string | null }).scenario ?? null,
        action,
      );
      const system: Anthropic.TextBlockParam[] = [
        {
          type: "text",
          text: buildStaticSystemPrompt(),
          cache_control: { type: "ephemeral" },
        },
        ...(dynamic ? [{ type: "text" as const, text: dynamic }] : []),
      ];

      const client = anthropic();

      let accumulatedText = "";
      let lastScene: SceneEvent | null = null;
      const sceneRow = () =>
        lastScene && {
          location: lastScene.location,
          mood: lastScene.mood,
          image_prompt: lastScene.image_prompt,
          image_url: lastScene.image_url,
        };
      const drawScene = (scene: SceneEvent) => {
        const image = generateScene(scene.image_prompt, campaignId);
        // Known before it is drawn, so the reply can be saved with its place and mood.
        const drawn = { ...scene, image_url: fallbackImage(scene.image_prompt) };
        lastScene = drawn;
        // Chained, so two scenes in one turn still arrive in order.
        scenes = Promise.all([image, scenes])
          .then(([image_url]) => {
            drawn.image_url = image_url;
            send({ type: "tool", event: drawn });
          })
          .catch((e) => console.warn("scene failed", e));
      };
      const maxIterations = 6;
      let mustNarrate = false;
      // Whether a tool has changed the character or world this turn.
      let changed = false;
      let failedOnce = false;
      for (let i = 0; i < maxIterations; i++) {
        const stream = client.messages.stream({
          model: DM_MODEL,
          // Replies are 2-4 sentences; the room is for a turn that opens with several
          // tool calls. At 700 one of those could be cut off before any story.
          max_tokens: 1500,
          // The system marker carries the tools + static prompt from turn to turn.
          // This automatic one also covers the state and the story so far, so
          // tool-loop rounds re-read those at 0.1x.
          cache_control: { type: "ephemeral" },
          system,
          tools: DM_TOOLS,
          // No round is left to answer a tool call on the last pass, so it must narrate.
          ...(mustNarrate || i === maxIterations - 1 ? { tool_choice: { type: "none" as const } } : {}),
          messages,
        });
        const roundStart = accumulatedText.length;
        let resp: Anthropic.Message;
        try {
          await streamText(stream, accumulatedText, (text) => {
            accumulatedText += text;
            send({ type: "token", text });
          });
          resp = await stream.finalMessage();
        } catch (e) {
          // As an error, the turn would have to be played again from the start. Ask once
          // more instead, and settle for the words already written.
          if (!changed) throw e;
          console.warn("DM call failed after its tools ran", e);
          if (failedOnce) break;
          failedOnce = true;
          i--; // The failed call doesn't use up a round, or the last one would never be asked again.
          const written = accumulatedText.slice(roundStart).trim();
          if (written) {
            messages.push({ role: "assistant", content: written });
            messages.push({ role: "user", content: "[Go on from exactly where you stopped.]" });
            // Without it streamText starts the rest of the sentence as a new paragraph.
            if (!/\s$/.test(accumulatedText)) {
              accumulatedText += " ";
              send({ type: "token", text: " " });
            }
          }
          continue;
        }

        totals.input_tokens += resp.usage.input_tokens ?? 0;
        totals.output_tokens += resp.usage.output_tokens ?? 0;
        totals.cache_read_tokens +=
          resp.usage.cache_read_input_tokens ?? 0;
        totals.cache_creation_tokens +=
          resp.usage.cache_creation_input_tokens ?? 0;

        if (resp.stop_reason !== "tool_use") {
          if (i === 0 || mustNarrate || accumulatedText.trim()) break;
          // Tools ran but no story came. Their HP and item changes are saved, so ask for
          // the words instead of failing the turn.
          mustNarrate = true;
          messages.push({ role: "user", content: "[Narrate what just happened to the player.]" });
          continue;
        }

        const toolUseBlocks = resp.content.filter(
          (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
        );
        const changes = toolUseBlocks.filter((b) => b.name !== "set_scene");
        for (const { input } of changes) {
          const { name, known_as } = (input ?? {}) as { name?: unknown; known_as?: unknown };
          for (const n of [name, known_as]) if (n) touched.add(nameKey(String(n)));
        }
        if (changes.length && !(await note())) return;
        const toolResultContent: Anthropic.ToolResultBlockParam[] = [];
        for (const block of toolUseBlocks) {
          let event: ToolEvent;
          try {
            event = await executeTool(
              block.name,
              block.input,
              campaignId,
            );
            if (event.kind === "set_scene") drawScene(event);
            else {
              changed = true;
              if (event.kind === "advance_arc") needsActs = event.new_beat >= event.total_beats;
              send({ type: "tool", event });
            }
            toolResultContent.push({
              type: "tool_result",
              tool_use_id: block.id,
              // A picture's address means nothing to the DM.
              content: JSON.stringify({ ...event, image_url: undefined }),
            });
          } catch (e) {
            toolResultContent.push({
              type: "tool_result",
              tool_use_id: block.id,
              is_error: true,
              content:
                e instanceof Error ? e.message : "tool error",
            });
          }
          // Undone while the tool was writing: take that back too, before a Retry's own tools run.
          if (changes.includes(block) && !(await note())) {
            await restoreTurn(campaignId, turn.created_at, beforeTurn(character, world, touched));
            return;
          }
        }

        messages.push({ role: "assistant", content: resp.content });
        messages.push({ role: "user", content: toolResultContent });
      }

      // After Stop the player may already have rewound or replaced this turn;
      // a late reply would then land under the wrong action.
      if (gone()) {
        const { data: latest } = await admin
          .from("dm_messages")
          .select("id")
          .eq("campaign_id", campaignId)
          .order("id", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (latest?.id !== turn.id) return;
      }

      const narration = accumulatedText.trim();
      // Declined or cut off before a word was written: say so, or the turn ends in silence.
      if (!narration) {
        if (!changed) throw new Error("The DM had no answer to that. Try again, or word it another way.");
        // Not as an error once something changed: what happened is already saved.
        accumulatedText = "*The DM lost the words for this moment, but what happened still counts. What do you do next?*";
        send({ type: "token", text: accumulatedText });
      }

      // The reply is saved and handed over before its picture is drawn: waiting for
      // it kept the message box locked for seconds after the last word.
      const sceneAtSave = sceneRow();
      let savedImage = sceneAtSave?.image_url;
      const { data: saved, error: saveErr } = await admin.from("dm_messages").insert({
        campaign_id: campaignId,
        role: "assistant",
        content: accumulatedText,
        scene: sceneAtSave,
        input_tokens: totals.input_tokens,
        output_tokens: totals.output_tokens,
        cache_read_tokens: totals.cache_read_tokens,
        cache_creation_tokens: totals.cache_creation_tokens,
      }).select("id").single();
      // Tell the player now; otherwise the reply vanishes on reload.
      if (saveErr) throw new Error("The DM's reply couldn't be saved.");

      const saveScene = async () => {
        const scene = sceneRow();
        if (!scene || scene.image_url === savedImage) return;
        savedImage = scene.image_url;
        // No row matches when the turn was undone in the meantime.
        const { error } = await admin.from("dm_messages").update({ scene }).eq("id", saved.id);
        if (error) console.warn("scene not saved", error.message);
      };

      send({ type: "usage", usage: totals });
      // The id lets the player branch from this reply without a reload.
      send({ type: "done", id: saved.id });
      upkeep = Promise.all([
        summarizeCampaignIfNeeded(campaignId).catch((e) => console.warn("recap failed", e)),
        // Failed, it is asked for again after the next turn.
        needsActs && writeNextChapter(campaignId).catch((e) => console.warn("next chapter failed", e)),
      ]);

      await scenes;

      // Fallback: if the DM didn't explicitly call set_scene this turn,
      // synthesize one from the narration so the player always gets a
      // fresh illustration. Uses the most recent scene on this campaign
      // as continuity context so dialogue-only turns don't randomly
      // teleport the camera. Skipped when the player has left: nobody is
      // waiting for an extra illustration.
      if (!gone() && !sceneRow() && narration) {
        try {
          const { data: prior } = await admin
            .from("dm_messages")
            .select("scene")
            .eq("campaign_id", campaignId)
            .eq("role", "assistant")
            .not("scene", "is", null)
            .order("id", { ascending: false })
            .limit(1)
            .maybeSingle();
          const priorScene =
            (prior?.scene as {
              location?: string;
              mood?: string;
            } | null) ?? null;
          const spec = await sceneFromNarration(narration, {
            lastLocation: priorScene?.location ?? null,
            lastMood: priorScene?.mood ?? null,
          });
          if (spec) {
            drawScene({ kind: "set_scene", ...spec, image_url: "" });
            // Before the picture is done: a quick next turn reads its place and mood from here.
            await saveScene();
            await scenes;
          }
        } catch (e) {
          // Non-fatal — narration still lands, just without a fresh image.
          console.warn("auto-scene fallback failed", e);
        }
      }

      await saveScene();
    } catch (err) {
      // The stream closes after this, and a picture still being drawn would be lost.
      await scenes;
      console.error("Turn failed.", err);
      send({
        type: "error",
        // Claude's own errors are for us (codes, request ids, billing), not for the player.
        message: err instanceof Error && !(err instanceof AnthropicError)
          ? err.message
          : "The DM can't be reached right now. Your turn is saved: tap Retry in a minute.",
      });
    }
  });
  // Keeps the function alive when the player disconnects mid-turn, so the
  // reply is still saved for when they come back.
  after(() => finished.then(() => upkeep));

  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
