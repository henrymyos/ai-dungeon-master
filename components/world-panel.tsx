"use client";

import { useState } from "react";
import type { DmQuest, DmWorld, NpcAttitude, QuestStatus } from "@/lib/db";

const ATTITUDE_COLOR: Record<NpcAttitude, string> = {
  friendly: "text-emerald-400",
  hostile: "text-red-400",
  neutral: "text-zinc-300",
  suspicious: "text-amber-300",
  allied: "text-sky-300",
  fearful: "text-violet-300",
};

const QUEST_TONE: Record<QuestStatus, string> = {
  active: "text-[var(--accent)]",
  completed: "text-emerald-400",
  failed: "text-red-400",
  abandoned: "text-zinc-400 line-through",
};

export function WorldPanel({ world }: { world: DmWorld | null }) {
  if (!world) return null;
  const hasAny =
    world.npcs.length > 0 ||
    world.locations.length > 0 ||
    world.lore.length > 0 ||
    world.quests.length > 0 ||
    !!world.summary;
  if (!hasAny) return null;
  return (
    <div className="border-t border-[var(--border)] px-4 py-3 space-y-2 text-xs">
      <p className="text-xs uppercase tracking-wider text-[var(--muted)]">
        World
      </p>
      {/* The DM's own recap of older turns, for coming back after a while. Long, so it starts closed. */}
      <Section
        title="Story so far"
        items={world.summary ? [world.summary] : []}
        startOpen={false}
        render={(recap) => (
          <li key="recap" className="text-xs leading-relaxed text-zinc-300 break-words">
            {recap}
          </li>
        )}
      />
      <Section
        title={`Quests · ${world.quests.filter((q) => q.status === "active").length} active`}
        items={activeFirst(world.quests)}
        render={(q) => (
          <li
            key={q.id}
            className="leading-snug border-l-2 border-[var(--border)] pl-2"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span
                className={`font-medium min-w-0 break-words ${QUEST_TONE[q.status]}`}
              >
                {q.name}
              </span>
              <span className="text-xs uppercase tracking-wider text-[var(--muted)] shrink-0">
                {q.status}
              </span>
            </div>
            <p className="text-xs text-[var(--muted)] break-words">
              {q.description}
            </p>
            {q.status !== "active" && q.notes?.trim() && (
              <p className="text-xs text-zinc-300 break-words">{q.notes.trim()}</p>
            )}
          </li>
        )}
      />

      <Section
        title={`NPCs · ${world.npcs.length}`}
        items={world.npcs}
        render={(n) => (
          <li
            key={n.id}
            className="leading-snug border-l-2 border-[var(--border)] pl-2"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-zinc-100 font-medium min-w-0 break-words">
                {n.name}
              </span>
              <span
                className={`text-xs uppercase tracking-wider shrink-0 ${ATTITUDE_COLOR[n.attitude]}`}
              >
                {n.attitude}
              </span>
            </div>
            <p className="text-xs text-[var(--muted)] break-words">
              {n.description}
            </p>
            <Bond score={n.relationship} />
          </li>
        )}
      />

      <Section
        title={`Locations · ${world.locations.length}`}
        items={world.locations}
        render={(l) => (
          <li
            key={l.id}
            className="leading-snug border-l-2 border-[var(--border)] pl-2"
          >
            <p className="text-zinc-100 font-medium min-w-0 break-words">{l.name}</p>
            <p className="text-xs text-[var(--muted)] break-words">
              {l.description}
            </p>
          </li>
        )}
      />

      <Section
        title={`Lore · ${world.lore.length}`}
        items={world.lore}
        render={(f) => (
          <li
            key={f.id}
            className="leading-snug border-l-2 border-[var(--border)] pl-2 text-xs text-zinc-300"
          >
            {f.fact}
          </li>
        )}
      />
    </div>
  );
}

/** How a character feels about the hero, -100 to 100: a bar that grows right in green
 *  or left in red from the middle. 0 is a stranger, so there is nothing to show. */
function Bond({ score }: { score: number }) {
  if (!score) return null;
  const good = score > 0;
  return (
    <div className="mt-1 flex items-center gap-2 text-xs text-[var(--muted)]">
      <span>Bond</span>
      <span aria-hidden="true" className="relative h-1 flex-1 rounded-full bg-[var(--border)]">
        <span
          className={`absolute inset-y-0 rounded-full transition-[width] duration-500 ${good ? "left-1/2 bg-emerald-400" : "right-1/2 bg-red-400"}`}
          style={{ width: `${Math.min(100, Math.abs(score)) / 2}%` }}
        />
      </span>
      <span className={`tabular-nums ${good ? "text-emerald-400" : "text-red-400"}`}>
        {good ? "+" : "−"}{Math.abs(score)}
      </span>
    </div>
  );
}

/** Rows shown before "Show all". */
const FIRST = 12;

/** The list comes newest change first, which would push a long-running quest
 *  below every errand finished since. */
export function activeFirst(quests: DmQuest[]): DmQuest[] {
  return [...quests].sort(
    (a, b) => Number(b.status === "active") - Number(a.status === "active"),
  );
}

function Section<T>({
  title,
  items,
  render,
  startOpen = true,
}: {
  title: string;
  items: T[];
  startOpen?: boolean;
  render: (item: T) => React.ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="w-full min-h-(--tap) flex items-center justify-between text-xs uppercase tracking-wider text-[var(--muted)] hover:text-zinc-100 transition-colors"
      >
        <span>{title}</span>
        <span aria-hidden="true" className={`transition-transform ${open ? "rotate-90" : ""}`}>
          ›
        </span>
      </button>
      {open && (
        <ul className="mt-1.5 space-y-1.5">
          {(all ? items : items.slice(0, FIRST)).map(render)}
        </ul>
      )}
      {open && items.length > FIRST && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((a) => !a)}
          className="min-h-(--tap) text-xs text-[var(--accent)] hover:underline"
        >
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </div>
  );
}
