export type Later<T> = { now: () => Promise<T>; cancel: () => boolean };

/** Runs `commit` in a few seconds unless it's cancelled first (Undo). Leaving the page runs it
 *  at once, so use `keepalive` on its request. `now()` runs it early, and only ever once. */
export function later<T>(commit: () => Promise<T>, ms = 5000): Later<T> {
  let result: Promise<T> | null = null;
  let cancelled = false;
  const stop = () => {
    clearTimeout(timer);
    removeEventListener("pagehide", now);
  };
  const now = () => {
    stop();
    return (result ??= commit());
  };
  const timer = setTimeout(now, ms);
  addEventListener("pagehide", now);
  return {
    now,
    cancel: () => {
      if (result || cancelled) return false;
      cancelled = true;
      stop();
      return true;
    },
  };
}
