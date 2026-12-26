import type { DmWorld } from "@/lib/db";

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];

/** Up to three actions to tap instead of type, from what the player already knows. People
 *  only when the last reply names them: someone met forty turns ago isn't in the room. */
export function actionIdeas(world: DmWorld, lastReply: string): string[] {
  const foe = world.encounter?.enemies.find((e) => e.is_active);
  if (foe) return [`I attack ${foe.name}`, "I defend and watch for an opening", "I look for a way out"];

  const said = new Set(words(lastReply));
  const here = world.npcs.find((n) => words(n.name).some((w) => w !== "the" && said.has(w)));
  const quest = world.quests.find((q) => q.status === "active");
  return [
    here && `I talk to ${here.name}`,
    quest && `I get back to my quest: ${quest.name}`,
    world.statuses.some((s) => s.kind === "injury") && "I tend to my wounds",
    "I look around",
    "I press on",
  ].filter((i) => !!i).slice(0, 3) as string[];
}
