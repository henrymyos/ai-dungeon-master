import { useEffect, useEffectEvent, useRef } from "react";
import { useBack } from "@/lib/use-back";

/** Keyboard behavior for a role="dialog" element; put the returned ref on it. Focus moves to its
 *  [data-autofocus] child, Tab stays inside, Escape (or Android's Back) closes, and closing gives focus back to the opener. */
export function useDialog(open: boolean, onClose?: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useBack(open && !!onClose, onClose);
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "Escape") return onClose?.();
    const box = ref.current;
    if (e.key !== "Tab" || !box) return;
    const items = box.querySelectorAll<HTMLElement>("button:enabled, input:enabled, textarea:enabled");
    const first = items[0];
    const last = items[items.length - 1];
    const at = document.activeElement;
    // Focus sits on the box itself, or fell to <body> when the focused button was disabled.
    const nowhere = ![...items].some((el) => el === at);
    if (nowhere || at === (e.shiftKey ? first : last)) {
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    }
  });

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    const listener = (e: KeyboardEvent) => onKey(e);
    document.addEventListener("keydown", listener);
    return () => {
      document.removeEventListener("keydown", listener);
      opener?.focus();
    };
  }, [open]);

  return ref;
}
