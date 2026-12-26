import type { ClassKey } from "@/lib/db";

/** Ready-made worlds for the new-adventure form. A tap copies the text in, and the player can edit it. */
export type Starter = { icon: string; title: string; cls: ClassKey; scenario: string };

export const STARTERS: Starter[] = [
  {
    icon: "🗝️",
    title: "The midnight heist",
    cls: "Rogue",
    scenario:
      "A canal city on the last night of carnival, everyone in masks. I'm on the roof of the Glass Vault with a crew of three and a stolen floor plan, here for a crown that is said to whisper. The floor plan is already wrong, and one of the crew sold us out.",
  },
  {
    icon: "🌊",
    title: "The haunted lighthouse",
    cls: "Wanderer",
    scenario:
      "I'm the new keeper of a lighthouse on a storm-cut rock. The supply boat has just left and won't be back for a month. The last keeper vanished with the lamp still lit, and the logbook has an entry dated tomorrow, in my handwriting.",
  },
  {
    icon: "🚂",
    title: "The desert train",
    cls: "Ranger",
    scenario:
      "A steam train crosses a desert of red glass on a three-day run with no stops. I'm the hired guard. On the first night a passenger disappears from a locked cabin, and something under the sand is keeping pace with the train.",
  },
  {
    icon: "🍲",
    title: "Tavern at the crossroads",
    cls: "Wanderer",
    scenario:
      "I just inherited a run-down tavern where four roads meet, along with its debts. The regulars are a retired giant, a ghost who won't pay, and a goblin cook. A friendly, funny world. The landlord wants the rent by the full moon, and there is a door in the cellar that nobody mentions.",
  },
  {
    icon: "🐉",
    title: "The dragon's lawyer",
    cls: "Mage",
    scenario:
      "A dragon is on trial for burning a village, and the court has picked me to defend it. The dragon says it was framed. I have until sunrise to search the ashes, question the witnesses and find out who really wanted that village gone. Dry humor, real danger.",
  },
  {
    icon: "🏔️",
    title: "The last mountain pass",
    cls: "Fighter",
    scenario:
      "Winter is closing the only pass through the mountains. I'm leading twenty villagers over it with a week of food and an army one day behind us. The old fort at the top should be empty. Tonight there is a light in its window.",
  },
  {
    icon: "🚀",
    title: "The silent starship",
    cls: "Rogue",
    scenario:
      "Science fiction, no magic. My salvage ship has docked with a colony vessel that went missing eighty years ago. The air is good, the lights are on, and dinner is still warm on the tables. My ship has just undocked without me.",
  },
  {
    icon: "🏴‍☠️",
    title: "The map with no ink",
    cls: "Fighter",
    scenario:
      "A pirate sea full of small islands and bigger lies. I won a blank map in a card game, and it draws itself only when someone nearby tells the truth. Three crews want it, and my own captain is one of them.",
  },
  {
    icon: "🌲",
    title: "The forest that moves",
    cls: "Ranger",
    scenario:
      "The forest around my village takes one step closer every night. I'm the last tracker who knows the old paths. A child walked in this morning humming a song that nobody taught them, and the trees closed behind them.",
  },
  {
    icon: "🎓",
    title: "Expelled from wizard school",
    cls: "Mage",
    scenario:
      "I was expelled from a school of magic an hour ago for something I didn't do. The library is on fire, my spellbook is answering questions I never asked, and the only teacher who believes me has been turned into a crow. Light and quick, with a real mystery underneath.",
  },
  {
    icon: "🕯️",
    title: "Dinner at Ashgrove Manor",
    cls: "Wanderer",
    scenario:
      "A murder mystery. Seven guests, one storm, and a bridge that has just washed away. The host was found dead between the soup and the main course. Everyone at the table has a reason, and the host's last note names me.",
  },
  {
    icon: "⚔️",
    title: "One night in the arena",
    cls: "Fighter",
    scenario:
      "I wake up in a cell under the great arena with no memory and the champion's belt around my waist. The crowd is already chanting a name. My first match is in ten minutes, and the opponent through the bars is crying and says we are friends.",
  },
];

/** Any starter but the one in the form, so another tap on "Surprise me" always changes something. */
export function surprise(scenario: string): Starter {
  const others = STARTERS.filter((s) => s.scenario !== scenario);
  return others[Math.floor(Math.random() * others.length)];
}
