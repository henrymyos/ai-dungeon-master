import type { DmCharacter } from "@/lib/db";

export type Attribute = keyof DmCharacter["attributes"];
export const ATTRIBUTE_LABEL: Record<Attribute, string> = { strength: "STR", dexterity: "DEX", wits: "WIT" };

/** What an attribute adds to a d20 check: 10 is average, every 2 points is one step. */
export const modifier = (value: number) => Math.floor((value - 10) / 2);
export const signed = (n: number) => (n < 0 ? `−${-n}` : `+${n}`);
