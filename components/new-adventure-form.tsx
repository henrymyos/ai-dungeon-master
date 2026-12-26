"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { readDraft, saveDraft } from "@/lib/draft";
import { STARTERS, surprise, type Starter } from "@/lib/starters";
import { useDialog } from "@/lib/use-dialog";
import { useIsClient } from "@/lib/use-is-client";
import { CloseIcon } from "@/components/icons";
import type { ClassKey } from "@/lib/db";

const CLASSES: ClassKey[] = [
  "Wanderer",
  "Fighter",
  "Rogue",
  "Mage",
  "Ranger",
];

const BLURBS: Record<ClassKey, string> = {
  Wanderer: "Neutral stats. Carries the bare minimum.",
  Fighter: "High HP and strength. Iron sword, leather armor.",
  Rogue: "Quick and clever. Daggers, lockpicks, smoke.",
  Mage: "Low HP, high wits. Staff and battered spellbook.",
  Ranger: "Outdoorsy. Longbow, arrows, trail rations.",
};

export type NewAdventurePayload = {
  characterName?: string;
  characterClass: ClassKey;
  scenario?: string;
  backstory?: string;
};

const EMPTY = { name: "", cls: "Wanderer" as ClassKey, scenario: "", backstory: "" };
type Form = typeof EMPTY;

// What was typed survives a closed form and a reload (phones drop background tabs), like an unsent action.
const DRAFT = "new-adventure";
function readForm(): Form {
  try {
    const kept = { ...EMPTY, ...JSON.parse(readDraft(DRAFT) || "{}") } as Form;
    return CLASSES.includes(kept.cls) ? kept : EMPTY;
  } catch {
    return EMPTY;
  }
}

type Props = {
  /** Resolves to whether the adventure was created. */
  onCreate: (payload: NewAdventurePayload) => Promise<boolean>;
  /** Render a stand-alone card instead of a modal (used by the landing page). */
  inline?: boolean;
  /** Modal-mode props */
  open?: boolean;
  onClose?: () => void;
  /** Override the submit button label and surrounding copy. */
  ctaLabel?: string;
  title?: string;
  subtitle?: string;
};

export function NewAdventureForm({
  onCreate,
  inline = false,
  open = false,
  onClose,
  ctaLabel = "Begin adventure",
  title = "Begin a new adventure",
  subtitle = "Tap a story or write your own world. Leave it blank and the DM picks.",
}: Props) {
  const [form, setForm] = useState(EMPTY);
  const { name, cls, scenario, backstory } = form;
  // What Clear or a story starter just replaced, for Undo until the next edit.
  const [replaced, setReplaced] = useState<Form | null>(null);
  const edit = (change: Partial<Form>) => {
    setReplaced(null);
    setForm((f) => ({ ...f, ...change }));
  };
  const dirty = !!(name || scenario || backstory || cls !== EMPTY.cls);
  function fill(s: Starter) {
    // Going from one untouched starter to another, Undo still leads back to what the player had.
    if ((scenario || cls !== EMPTY.cls) && !STARTERS.some((o) => o.scenario === scenario && o.cls === cls)) setReplaced(form);
    setForm({ ...form, cls: s.cls, scenario: s.scenario });
  }
  const [submitting, setSubmitting] = useState(false);
  const mounted = useIsClient();
  // Read on the first client render after hydration, so the server HTML (an empty form) matches. The
  // dialog waits until it opens: the landing form it replaces may still be starting its adventure.
  const [read, setRead] = useState(false);
  if (mounted && (inline || open) && !read) {
    setRead(true);
    setForm(readForm());
  }
  useEffect(() => {
    if (read) saveDraft(DRAFT, dirty ? JSON.stringify(form) : "");
  }, [read, dirty, form]);
  const dialogRef = useDialog(open && !inline, onClose);

  async function submit() {
    if (submitting) return;
    setSubmitting(true);
    try {
      const created = await onCreate({
        characterName: name.trim() || undefined,
        characterClass: cls,
        scenario: scenario.trim() || undefined,
        backstory: backstory.trim() || undefined,
      });
      if (!created) return; // e.g. the hourly limit: keep the scenario and backstory
      setForm(EMPTY);
      setReplaced(null);
      saveDraft(DRAFT, ""); // The landing page is gone by now, and its effect with it.
    } finally {
      setSubmitting(false);
    }
  }

  const body = (
    <div className="space-y-4">
      <StarterPicker scenario={scenario} onPick={fill} />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block text-xs">
          <span className="text-xs font-semibold uppercase tracking-(--ls-label) text-[var(--muted)] block mb-1.5">
            Character name (optional)
          </span>
          <input
            value={name}
            maxLength={40}
            placeholder="Wanderer"
            onChange={(e) => edit({ name: e.target.value })}
            className="w-full min-h-(--tap) bg-zinc-900/60 border border-[var(--border)] rounded-(--r-sm) px-3 py-2 text-base text-zinc-100
                       outline-none focus:border-[var(--accent)]/50"
          />
        </label>
        <div>
          <span className="text-xs font-semibold uppercase tracking-(--ls-label) text-[var(--muted)] block mb-1.5">
            Class
          </span>
          <ClassPicker value={cls} onChange={(cls) => edit({ cls })} />
          <p className="mt-1.5 text-xs text-[var(--muted)] leading-snug">
            {BLURBS[cls]}
          </p>
        </div>
      </div>

      <label className="block text-xs">
        <span className="text-xs font-semibold uppercase tracking-(--ls-label) text-[var(--muted)] flex items-baseline justify-between gap-3 mb-1.5">
          <span>Starting scenario (optional)</span>
          <span className="hidden sm:inline normal-case font-normal italic tracking-normal text-right">
            Leave blank for a foggy forest at dusk
          </span>
        </span>
        <textarea
          value={scenario}
          onChange={(e) => edit({ scenario: e.target.value })}
          rows={3}
          maxLength={1000}
          placeholder="You wake up in the burning hold of a slaver ship…"
          className="w-full resize-none field-sizing-content min-h-17 sm:min-h-23 max-h-60 bg-zinc-900/60 border border-[var(--border)] rounded-(--r-sm) px-3 py-2 text-base text-zinc-100
                     outline-none focus:border-[var(--accent)]/50"
        />
        <Room text={scenario} />
      </label>

      <label className="block text-xs">
        <span className="text-xs font-semibold uppercase tracking-(--ls-label) text-[var(--muted)] flex items-baseline justify-between gap-3 mb-1.5">
          <span>Character backstory (optional)</span>
          <span className="hidden sm:inline normal-case font-normal italic tracking-normal text-right">
            What the DM should know about you
          </span>
        </span>
        <textarea
          value={backstory}
          onChange={(e) => edit({ backstory: e.target.value })}
          rows={3}
          maxLength={1000}
          placeholder="My family was killed by the Iron Magi when I was nine. I've been hunting them ever since."
          className="w-full resize-none field-sizing-content min-h-17 sm:min-h-23 max-h-60 bg-zinc-900/60 border border-[var(--border)] rounded-(--r-sm) px-3 py-2 text-base text-zinc-100
                     outline-none focus:border-[var(--accent)]/50"
        />
        <Room text={backstory} />
      </label>
    </div>
  );

  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {(dirty || replaced) && (
        <button
          type="button"
          disabled={submitting}
          onClick={() => {
            setForm(replaced ?? EMPTY);
            setReplaced(replaced ? null : form);
          }}
          className={`mr-auto min-h-(--tap) px-2 text-sm font-semibold hover:text-zinc-100 disabled:opacity-50 ${replaced ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}
        >
          {!replaced ? "Clear" : dirty ? "Replaced. Undo" : "Cleared. Undo"}
        </button>
      )}
      {!inline && (
        <button
          onClick={onClose}
          className="min-h-(--tap) px-5 text-base font-semibold rounded-(--r-md) border border-[var(--border)] text-zinc-200 hover:bg-[#1a1410]/60 transition-colors"
        >
          Cancel
        </button>
      )}
      <button
        disabled={submitting}
        onClick={submit}
        className="max-sm:flex-1 min-h-(--tap) px-5 whitespace-nowrap text-base rounded-(--r-md) font-semibold bg-gradient-to-b from-[var(--accent)] to-amber-600 text-zinc-950
                   hover:brightness-110 shadow-[0_4px_18px_-6px_rgba(245,158,11,0.65)]
                   disabled:opacity-50 transition-all"
      >
        {submitting ? "Starting…" : ctaLabel}
      </button>
    </div>
  );

  if (inline) {
    return (
      <div className="w-full max-w-xl mx-auto rounded-(--r-lg) border border-[var(--border)] bg-[#100c08]/80 backdrop-blur-sm
                      shadow-[0_20px_60px_-10px_rgba(0,0,0,0.7)] overflow-clip">
        <span className="pointer-events-none block h-px w-full bg-gradient-to-r from-transparent via-[var(--accent)]/60 to-transparent" />
        <div className="p-(--pad-card) border-b border-[var(--border)]">
          <h2 className="text-xl leading-(--lh-head) font-semibold">{title}</h2>
          <p className="mt-1 text-sm text-[var(--muted)] leading-snug">
            {subtitle}
          </p>
        </div>
        <div className="p-(--pad-card)">{body}</div>
        <div className="sticky bottom-0 px-(--pad-card) py-3 border-t border-[var(--border)] bg-[#14100b]">
          {footer}
        </div>
      </div>
    );
  }

  if (!open || !mounted) return null;

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        className="relative w-[min(560px,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto
                   rounded-(--r-lg) border border-[var(--border)] bg-[#100c08]/95
                   shadow-[0_20px_60px_-10px_rgba(0,0,0,0.7)]"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--accent)]/60 to-transparent" />
        <header className="flex items-center justify-between gap-2 pl-(--pad-card) pr-2 py-2 border-b border-[var(--border)]">
          <div className="py-2">
            <h2 className="text-base font-semibold">{title}</h2>
            <p className="mt-0.5 text-xs text-[var(--muted)]">{subtitle}</p>
          </div>
          <button
            data-autofocus
            onClick={onClose}
            className="shrink-0 w-(--tap) h-(--tap) flex items-center justify-center rounded-(--r-md) text-[var(--muted)] hover:text-zinc-100"
            aria-label="Close"
          >
            <CloseIcon className="w-4 h-4" />
          </button>
        </header>
        <div className="p-(--pad-card)">{body}</div>
        <div className="sticky bottom-0 px-(--pad-card) py-3 border-t border-[var(--border)] bg-[#14100b]">
          {footer}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Ready-made worlds: a row to swipe on phones, a grid on wider screens. */
function StarterPicker({ scenario, onPick }: { scenario: string; onPick: (s: Starter) => void }) {
  const row = useRef<HTMLDivElement>(null);
  return (
    <div role="group" aria-label="Story starters">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-semibold uppercase tracking-(--ls-label) text-[var(--muted)]">
          Story starters
        </span>
        <button
          type="button"
          onClick={() => {
            const pick = surprise(scenario);
            onPick(pick);
            row.current?.children[STARTERS.indexOf(pick)].scrollIntoView({ block: "nearest", inline: "center" });
          }}
          className="min-h-(--tap) -my-2 px-2 -mr-2 text-sm font-semibold text-[var(--accent)] hover:brightness-125"
        >
          🎲 Surprise me
        </button>
      </div>
      <div
        ref={row}
        className="mt-1.5 max-sm:-mx-(--pad-card) max-sm:px-(--pad-card) max-sm:scroll-px-(--pad-card) max-sm:overflow-x-auto max-sm:[scrollbar-width:none]
                   flex sm:grid sm:grid-cols-3 gap-2"
      >
        {STARTERS.map((s) => {
          const picked = s.scenario === scenario;
          return (
            <button
              key={s.title}
              type="button"
              aria-pressed={picked}
              onClick={() => onPick(s)}
              className={`max-sm:shrink-0 max-sm:max-w-44 min-h-(--tap) flex items-center gap-2 rounded-(--r-sm) border px-2.5 py-1.5 text-left text-sm leading-tight transition-colors ${
                picked
                  ? "border-[var(--accent)]/60 bg-[var(--accent)]/10 text-[var(--accent)]"
                  : "border-[var(--border)] bg-zinc-900/60 text-zinc-100 hover:border-[var(--accent)]/40"
              }`}
            >
              <span aria-hidden>{s.icon}</span>
              {s.title}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** How much more fits, near the limit: the box silently cuts off a longer paste. */
function Room({ text }: { text: string }) {
  if (text.length < 850) return null;
  return (
    <span role="status" className="mt-1 block text-right text-xs text-[var(--muted)]">
      {text.length < 1000 ? `${1000 - text.length} characters left` : "Full at 1,000 characters. Anything past that is cut."}
    </span>
  );
}

function ClassPicker({
  value,
  onChange,
}: {
  value: ClassKey;
  onChange: (next: ClassKey) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  // The list unmounts on close, so without this a keyboard user's focus falls to <body>.
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      // Capture phase + stopPropagation: the form's own document Escape handler
      // (registered first) would otherwise close the whole modal too.
      if (e.key === "Escape") { e.stopPropagation(); close(); }
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Class: ${value}`}
        className={`w-full min-h-(--tap) flex items-center justify-between bg-zinc-900/60 border rounded-(--r-sm) px-3 py-2 text-base text-zinc-100
                    outline-none transition-colors ${
                      open
                        ? "border-[var(--accent)]/50"
                        : "border-[var(--border)] hover:border-[var(--accent)]/40"
                    }`}
      >
        <span>{value}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[var(--muted)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <ul
          className="absolute top-full left-0 right-0 mt-1 rounded-(--r-sm) border border-[var(--border)]
                     bg-[#100c08]/95 backdrop-blur-sm overflow-hidden z-20
                     shadow-[0_20px_60px_-10px_rgba(0,0,0,0.7)]"
        >
          <span aria-hidden className="pointer-events-none block h-px w-full bg-gradient-to-r from-transparent via-[var(--accent)]/50 to-transparent" />
          {CLASSES.map((c) => {
            const selected = value === c;
            return (
              <li key={c}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    onChange(c);
                    close();
                  }}
                  className={`w-full min-h-(--tap) text-left px-3 py-2 transition-colors ${
                    selected
                      ? "bg-[var(--accent)]/[0.10]"
                      : "hover:bg-[var(--accent)]/[0.06]"
                  }`}
                >
                  <span
                    className={`block text-sm font-medium ${
                      selected ? "text-[var(--accent)]" : "text-zinc-100"
                    }`}
                  >
                    {c}
                  </span>
                  <span className="block text-xs text-[var(--muted)] leading-snug mt-0.5">
                    {BLURBS[c]}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ChevronDown({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}
