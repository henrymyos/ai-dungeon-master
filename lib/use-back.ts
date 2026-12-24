import { useEffect, useEffectEvent } from "react";

// next build type-checks with TypeScript 6, which has no CloseWatcher type yet.
declare class CloseWatcher { onclose: (() => void) | null; destroy(): void }

/** While `on`, Android's Back button or gesture (Chrome's CloseWatcher) calls onBack instead of leaving the site.
 *  shortcut: Safari has no CloseWatcher, so an iPhone's back swipe still leaves; the saved story reopens. */
export function useBack(on: boolean, onBack?: () => void) {
  const back = useEffectEvent(() => onBack?.());

  useEffect(() => {
    if (!on || typeof CloseWatcher === "undefined" || !matchMedia("(pointer: coarse)").matches) return;
    const watcher = new CloseWatcher();
    watcher.onclose = () => back();
    // A tablet's Esc key fires the watcher too; the keydown handlers already act on it.
    const listener = (e: KeyboardEvent) => {
      if (e.key === "Escape") e.preventDefault();
    };
    window.addEventListener("keydown", listener, true);
    return () => {
      window.removeEventListener("keydown", listener, true);
      watcher.destroy();
    };
  }, [on]);
}
