"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useDialog } from "@/lib/use-dialog";
import { useIsClient } from "@/lib/use-is-client";
import { usePicture } from "@/lib/use-picture";
import type { DmCharacter, DmWorld, StatusKind } from "@/lib/db";
import { minutesLeft, timeLeft } from "@/lib/status";
import { modifier, signed } from "@/lib/attributes";
import { CloseIcon } from "@/components/icons";

const CLASSES = ["Wanderer", "Fighter", "Rogue", "Mage", "Ranger"] as const;
const BLURBS: Record<(typeof CLASSES)[number], string> = {
  Wanderer: "Neutral stats. Carries the bare minimum.",
  Fighter: "High HP and strength. Iron sword, leather armor.",
  Rogue: "Quick and clever. Daggers, lockpicks, smoke.",
  Mage: "Low HP, high wits. Staff and battered spellbook.",
  Ranger: "Outdoorsy. Longbow, arrows, trail rations.",
};

type Props = {
  character: DmCharacter | null;
  world: DmWorld | null;
  onUpdate: (next: DmCharacter) => void;
  campaignId: string;
};

const STATUS_TONE: Record<StatusKind, string> = {
  buff: "border-emerald-400/40 bg-emerald-400/[0.08] text-emerald-200",
  debuff: "border-amber-400/40 bg-amber-400/[0.08] text-amber-200",
  condition: "border-zinc-500/40 bg-zinc-500/[0.06] text-zinc-200",
  injury: "border-red-400/40 bg-red-400/[0.08] text-red-200",
};

export function CharacterSheet({
  character,
  world,
  onUpdate,
  campaignId,
}: Props) {
  const [open, setOpen] = useState(false);

  if (!character) return null;

  // Gone as soon as the clock passes it, as on the server; the next load drops the row.
  const statuses = (world?.statuses ?? [])
    .map((s) => ({ ...s, left: minutesLeft(s, world!) }))
    .filter((s) => s.left == null || s.left > 0);

  const hpPct =
    character.max_hp > 0
      ? Math.round((character.hp / character.max_hp) * 100)
      : 0;
  const lowHp = hpPct <= 30;
  // Smooth hue ramp: red (0°) at 0% → amber (~45°) at 50% → green (130°) at 100%.
  const hue = Math.max(0, Math.min(130, (hpPct / 100) * 130));
  const barStyle = {
    width: `${hpPct}%`,
    background: `linear-gradient(to right, hsl(${hue} 70% 42%), hsl(${hue} 78% 56%))`,
    boxShadow: lowHp ? `0 0 12px hsl(${hue} 80% 50% / 0.55)` : "none",
  };

  return (
    <div className="border-t border-[var(--border)] px-4 py-3 space-y-2.5 text-xs">
      <div className="flex items-start gap-3">
        <Portrait key={character.portrait_url} url={character.portrait_url} name={character.name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs uppercase tracking-wider text-[var(--muted)]">
              {character.class}
            </p>
            <button
              onClick={() => setOpen(true)}
              className="min-h-(--tap) -my-3 px-2 -mr-2 text-xs uppercase tracking-wider text-[var(--muted)] hover:text-[var(--accent)] transition-colors shrink-0"
            >
              Customize
            </button>
          </div>
          <p className="mt-1 text-sm font-semibold text-zinc-100 break-words">
            {character.name}
          </p>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between text-xs text-[var(--muted)] mb-1">
          <span>Health</span>
          <span
            className={lowHp ? "animate-pulse" : ""}
            style={{ color: `hsl(${hue} 70% 65%)` }}
          >
            {character.hp} / {character.max_hp}
          </span>
        </div>
        <div className="h-1.5 rounded-full bg-zinc-900/60 overflow-hidden">
          <div className="h-full transition-all duration-500" style={barStyle} />
        </div>
      </div>

      {statuses.length > 0 && (
        <ul className="space-y-2.5">
          {statuses.map(({ left, ...s }) => (
            <li key={s.id} className="text-zinc-300">
              <span className={`inline-block uppercase tracking-wider rounded border px-1.5 py-0.5 ${STATUS_TONE[s.kind]}`}>
                {s.name}
              </span>
              {left != null && (
                <span className="ml-1.5 text-[var(--muted)]">{timeLeft(left)}</span>
              )}
              <p className="mt-1 break-words">{s.description}</p>
            </li>
          ))}
        </ul>
      )}

      <div className="grid grid-cols-3 gap-1.5 text-center">
        <Stat label="STR" value={character.attributes.strength} />
        <Stat label="DEX" value={character.attributes.dexterity} />
        <Stat label="WIT" value={character.attributes.wits} />
      </div>

      {character.skills && character.skills.length > 0 && (
        <div>
          <p className="text-xs uppercase tracking-wider text-[var(--muted)] mb-1">
            Skills
          </p>
          <ul className="flex flex-wrap gap-1">
            {character.skills.map((s) => (
              <li
                key={s.name}
                className="rounded-md bg-zinc-900/60 border border-[var(--border)] px-1.5 py-0.5 text-xs text-zinc-200"
              >
                {s.name}
                <span className="text-[var(--accent)] ml-1">+{s.level}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <p className="text-xs uppercase tracking-wider text-[var(--muted)] mb-1">
          Inventory
        </p>
        {character.inventory.length === 0 ? (
          <p className="text-zinc-400 italic">Empty pockets.</p>
        ) : (
          <ul className="flex flex-wrap gap-1">
            {character.inventory.map((i) => (
              <li
                key={i.item}
                className="rounded-md bg-zinc-900/60 border border-[var(--border)] px-1.5 py-0.5 text-xs text-zinc-200"
              >
                {i.item}
                {i.quantity > 1 && (
                  <span className="text-[var(--accent)] ml-1">
                    ×{i.quantity}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <ClassPickerModal
        open={open}
        current={character}
        campaignId={campaignId}
        onClose={() => setOpen(false)}
        onUpdate={onUpdate}
      />
    </div>
  );
}

function Portrait({ url, name }: { url: string | null; name: string }) {
  const { status, tries, onLoad, onError } = usePicture(url);
  return (
    <div
      className="relative w-14 h-16 shrink-0 rounded-md overflow-hidden border border-[var(--border)]
                 bg-gradient-to-br from-[#1a1410] to-[#0c0907]"
    >
      {url && status !== "waiting" && status !== "failed" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={tries}
          src={url}
          onLoad={onLoad}
          onError={onError}
          alt={`Portrait of ${name}`}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className={`${status === "failed" ? "" : "animate-pulse "}absolute inset-0 bg-gradient-to-br from-[#2a1f15] via-[#1a1410] to-[#0c0907]`} />
      )}
      <span className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-[var(--accent)]/15" />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md bg-zinc-900/40 border border-[var(--border)] py-1">
      <p className="text-xs uppercase tracking-wider text-[var(--muted)]">
        {label}
      </p>
      <p className="text-sm font-mono text-zinc-100 leading-none mt-0.5">
        {value}
        {modifier(value) !== 0 && (
          <span className="ml-1 text-xs text-[var(--muted)]">{signed(modifier(value))}</span>
        )}
      </p>
    </div>
  );
}

function ClassPickerModal({
  open,
  current,
  campaignId,
  onClose,
  onUpdate,
}: {
  open: boolean;
  current: DmCharacter;
  campaignId: string;
  onClose: () => void;
  onUpdate: (next: DmCharacter) => void;
}) {
  const [name, setName] = useState(current.name);
  const [cls, setCls] = useState(current.class);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const mounted = useIsClient();
  const dialogRef = useDialog(open, onClose);

  // Reset the form when the modal opens or another character loads (adjusting state during render, per React docs).
  // Not on every new `current` object: polls and turns replace it, which wiped a half-typed name.
  const [prev, setPrev] = useState({ open, id: current.id });
  if (prev.open !== open || prev.id !== current.id) {
    setPrev({ open, id: current.id });
    if (open) {
      setName(current.name);
      setCls(current.class);
      setSaveError(null);
    }
  }

  if (!open || !mounted) return null;

  async function save() {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/character`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, class: cls }),
      });
      if (!res.ok) {
        // Show the server's reason (e.g. the hourly change limit) instead of failing silently.
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setSaveError(body?.error ?? "Couldn't save the character. Try again.");
        return;
      }
      const { character } = (await res.json()) as { character: DmCharacter };
      onUpdate(character);
      onClose();
    } catch {
      setSaveError("Couldn't save the character. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const modal = (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Customize character"
      className="fixed inset-0 z-50 flex items-center justify-center"
    >
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        className="relative w-[min(440px,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-[var(--border)]
                   bg-[#100c08]/95 shadow-[0_20px_60px_-10px_rgba(0,0,0,0.7)]"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--accent)]/60 to-transparent" />
        <header className="flex items-center justify-between px-5 py-4 border-b border-[var(--border)]">
          <h2 className="text-sm font-semibold">Customize character</h2>
          <button
            data-autofocus
            onClick={onClose}
            className="w-(--tap) h-(--tap) -my-3 -mr-3 flex items-center justify-center text-[var(--muted)] hover:text-zinc-100"
            aria-label="Close"
          >
            <CloseIcon className="w-4 h-4" />
          </button>
        </header>
        <div className="px-5 py-4 space-y-4">
          <label className="block text-xs">
            <span className="text-xs uppercase tracking-wider text-[var(--muted)] block mb-1.5">
              Name
            </span>
            <input
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              className="w-full min-h-(--tap) bg-zinc-900/60 border border-[var(--border)] rounded-md px-3 py-2 text-base text-zinc-100
                         outline-none focus:border-[var(--accent)]/50"
            />
          </label>
          <fieldset>
            <legend className="text-xs uppercase tracking-wider text-[var(--muted)] block mb-2">
              Class
            </legend>
            <div className="grid grid-cols-1 gap-1.5">
              {CLASSES.map((c) => (
                <label
                  key={c}
                  className={`flex items-start gap-3 rounded-md border px-3 py-2 cursor-pointer transition-colors text-xs ${
                    cls === c
                      ? "border-[var(--accent)]/50 bg-[var(--accent)]/[0.08]"
                      : "border-[var(--border)] hover:bg-zinc-900/60"
                  }`}
                >
                  <input
                    type="radio"
                    name="class"
                    value={c}
                    checked={cls === c}
                    onChange={() => setCls(c)}
                    className="mt-0.5 accent-[var(--accent)]"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-100">{c}</p>
                    <p className="text-xs text-[var(--muted)]">
                      {BLURBS[c]}
                    </p>
                  </div>
                </label>
              ))}
            </div>
          </fieldset>
          <p className="text-xs text-[var(--muted)] leading-relaxed">
            Changing your class resets your HP and inventory to that class&apos;s
            starting kit — your story so far is preserved.
          </p>
          {saveError && (
            <p role="alert" className="text-xs text-red-300">
              {saveError}
            </p>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border)] bg-[#1a1410]/40">
          <button
            onClick={onClose}
            className="min-h-(--tap) px-3.5 py-1.5 text-sm rounded-md border border-[var(--border)] text-zinc-200 hover:bg-[#1a1410]/60 transition-colors"
          >
            Cancel
          </button>
          <button
            disabled={saving || !name.trim()}
            onClick={save}
            className="min-h-(--tap) px-3.5 py-1.5 text-sm rounded-md font-medium bg-[var(--accent)] text-zinc-950 hover:brightness-110 disabled:opacity-50 transition-all"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
  return createPortal(modal, document.body);
}
