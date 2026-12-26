import type { DmWorld } from "@/lib/db";

const phrase = (s: string) => ` ${(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;

// Capitals tell Rose from "rose" and Old Tom from "an old door"; scripts without capitals pass.
const nameWords = (s: string) =>
  (s.match(/[\p{Lu}\p{Lo}][\p{L}\p{N}]{2,}/gu) ?? []).filter((w) => !/^(the|old|young)$/i.test(w));

/** By a word of the name, or by the whole of a longer one in any case ("the baron"). */
function namedIn(reply: string) {
  const said = new Set(nameWords(reply));
  const text = phrase(reply);
  return ({ name }: { name: string }) =>
    nameWords(name).some((w) => said.has(w)) || (/\S\s+\S/.test(name) && text.includes(phrase(name)));
}

/** Up to three actions to tap instead of type, from what the player already knows. People
 *  only when the last reply names them: someone met forty turns ago isn't in the room. */
export function actionIdeas(world: DmWorld, lastReply: string): string[] {
  const foe = world.encounter?.enemies.find((e) => e.is_active);
  if (foe) return [`I attack ${foe.name}`, "I defend and watch for an opening", "I look for a way out"];

  const here = world.npcs.find(namedIn(lastReply));
  const quest = world.quests.find((q) => q.status === "active");
  return [
    here && `I talk to ${here.name}`,
    quest && `I get back to my quest: ${quest.name}`,
    world.statuses.some((s) => s.kind === "injury") && "I tend to my wounds",
    "I look around",
    "I press on",
  ].filter((i) => !!i).slice(0, 3) as string[];
}
