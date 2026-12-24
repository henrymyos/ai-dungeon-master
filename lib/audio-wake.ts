/**
 * Browsers start sound asleep until a tap (every sound on iPhone, after a reload
 * anywhere), and keep it playing when the page is hidden. So: wake on taps and on
 * coming back, sleep while hidden. Returns the check, to run when `wanted` changes.
 */
export function followPage(ctx: AudioContext, wanted: () => boolean): () => void {
  const sync = () => {
    if (document.hidden) void ctx.suspend().catch(() => {});
    else if (wanted() && ctx.state !== "running") void ctx.resume().catch(() => {});
  };
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("click", sync);
  window.addEventListener("keydown", sync);
  return sync;
}
