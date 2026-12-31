"use client";

import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { HomeIcon } from "@/components/icons";

export const DRAWER = "https://game-drawer-ae1cf530.vercel.app";

/** Back to all of Henry's games, at the top left of every screen. `ask` first while a story is open. */
export function GamesHome({ ask = false }: { ask?: boolean }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <a
        href={DRAWER}
        title="All games in The Game Drawer"
        onClick={(e) => {
          // A new tab (cmd or ctrl click) leaves the story open, so there is nothing to ask.
          if (!ask || e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          setAsking(true);
        }}
        className="inline-flex shrink-0 items-center gap-1.5 min-h-(--tap) px-2.5 rounded-(--r-sm) border border-[var(--border)] text-sm
                   text-[var(--muted)] hover:text-zinc-100 hover:border-[var(--accent)]/40 transition-colors"
      >
        <HomeIcon className="w-4 h-4" />
        Games
      </a>
      <ConfirmDialog
        open={asking}
        title="Leave this game?"
        description="Your adventure is saved. You can pick it up here again later."
        confirmLabel="Leave"
        cancelLabel="Stay"
        onConfirm={() => {
          setAsking(false); // The browser's Back can show this page again as it was left.
          window.location.assign(DRAWER);
        }}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}

/** The top bar of the screens without a story header; it stays in view while the page scrolls. */
export function GamesBar({ children }: { children?: ReactNode }) {
  return (
    <div className="sticky top-0 z-20 flex items-center justify-between gap-4 px-3 md:px-6 py-1 border-b border-[var(--border)] bg-[var(--background)]/90 backdrop-blur-sm">
      <GamesHome />
      {children}
    </div>
  );
}
