"use client";

import type { DmScene } from "@/lib/db";
import { usePicture } from "@/lib/use-picture";

export function SceneCard({ scene }: { scene: DmScene }) {
  // "failed" stops the endless "Painting…" pulse when the image host keeps
  // refusing or the URL has gone stale.
  const { status, tries, onLoad, onError } = usePicture(scene.image_url);
  const loaded = status === "loaded";
  return (
    <figure className="relative rounded-2xl overflow-hidden border border-[var(--border)] bg-[#1a1410]/40 my-2">
      <span className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--accent)]/60 to-transparent z-10" />
      <div className="relative aspect-[16/9] w-full bg-zinc-900/60">
        {(status === "loading" || status === "waiting") && (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-[var(--muted)] animate-pulse">
            Painting the scene…
          </div>
        )}
        {status === "failed" && (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-[var(--muted)]">
            The scene art couldn’t load.
          </div>
        )}
        {/* Plain <img> instead of next/image because Pollinations sometimes
            returns redirects + we don't need optimization for a fade-in. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={tries}
          // On the share page the picture can finish before React attaches onLoad.
          ref={(el) => {
            if (el?.complete) (el.naturalWidth > 0 ? onLoad : onError)();
          }}
          src={scene.image_url}
          alt={scene.location}
          loading="lazy"
          onLoad={onLoad}
          onError={onError}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ${
            loaded ? "opacity-100" : "opacity-0"
          }`}
        />
      </div>
      <figcaption className="flex items-center justify-between gap-3 px-4 py-2 border-t border-[var(--border)] bg-black/30 text-xs">
        <span className="min-w-0 break-words text-zinc-200">{scene.location}</span>
        <span className="font-mono uppercase tracking-wider text-[var(--accent)]">
          {scene.mood}
        </span>
      </figcaption>
    </figure>
  );
}
