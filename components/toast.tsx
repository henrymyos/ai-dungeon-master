"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useIsClient } from "@/lib/use-is-client";
import { CloseIcon } from "@/components/icons";

type Severity = "info" | "success" | "error";

type Toast = {
  id: number;
  severity: Severity;
  message: string;
  action?: Action;
};

type Action = { label: string; onClick: () => void };

type Ctx = {
  push: (severity: Severity, message: string) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
  /** A message with a button, shown for the 5 seconds lib/later waits. Returns how to take it away early. */
  undoable: (message: string, action: Action) => () => void;
};

const ToastCtx = createContext<Ctx | null>(null);

export function useToast(): Ctx {
  const ctx = useContext(ToastCtx);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const idRef = useRef(0);
  const mounted = useIsClient();

  const dismiss = useCallback((id: number) => {
    setToasts((m) => m.filter((t) => t.id !== id));
  }, []);

  const push = useCallback((severity: Severity, message: string, action?: Action) => {
    const id = ++idRef.current;
    setToasts((m) => [...m, { id, severity, message, action }]);
    window.setTimeout(() => {
      dismiss(id);
    }, action ? 5000 : 4000);
    return id;
  }, [dismiss]);

  // Stable identity: effects depend on it, and a fresh object per toast made a
  // failed story load toast, reload, fail and toast again without end.
  const api = useMemo<Ctx>(
    () => ({
      push,
      success: (m) => push("success", m),
      error: (m) => push("error", m),
      info: (m) => push("info", m),
      undoable: (m, action) => {
        const id = push("info", m, action);
        return () => dismiss(id);
      },
    }),
    [push, dismiss],
  );

  return (
    <ToastCtx.Provider value={api}>
      {children}
      {mounted &&
        createPortal(
          // Above the composer: at the very bottom it covered the Send button.
          <div role="status" aria-live="polite" className="fixed z-[60] bottom-32 right-4 flex flex-col gap-2 max-w-[min(360px,calc(100vw-2rem))]">
            {toasts.map((t) => (
              <div
                key={t.id}
                className="relative rounded-xl border bg-zinc-950/95 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.7)]
                           overflow-hidden animate-[toast-in_160ms_ease-out]"
                style={{ borderColor: borderColorFor(t.severity) }}
              >
                <span
                  className="pointer-events-none absolute inset-x-0 top-0 h-px"
                  style={{ background: accentFor(t.severity) }}
                />
                <div className="flex items-center gap-3 pl-4 pr-1 py-1">
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ background: dotFor(t.severity) }}
                  />
                  <p className="flex-1 min-w-0 py-2 text-sm break-words text-zinc-200">
                    {t.message}
                  </p>
                  {t.action && (
                    <button
                      onClick={() => {
                        t.action?.onClick();
                        dismiss(t.id);
                      }}
                      className="shrink-0 min-h-(--tap) px-3 text-sm font-semibold text-[var(--accent)] hover:underline"
                    >
                      {t.action.label}
                    </button>
                  )}
                  <button
                    onClick={() => dismiss(t.id)}
                    className="shrink-0 w-(--tap) h-(--tap) flex items-center justify-center text-zinc-400 hover:text-zinc-200 transition-colors"
                    aria-label="Dismiss"
                  >
                    <CloseIcon className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </ToastCtx.Provider>
  );
}

function borderColorFor(s: Severity): string {
  return s === "error"
    ? "rgba(239,68,68,0.35)"
    : s === "success"
      ? "rgba(34,197,94,0.30)"
      : "var(--border)";
}

function accentFor(s: Severity): string {
  return s === "error"
    ? "linear-gradient(to right, transparent, rgba(239,68,68,0.7), transparent)"
    : s === "success"
      ? "linear-gradient(to right, transparent, rgba(34,197,94,0.7), transparent)"
      : "linear-gradient(to right, transparent, rgba(96,165,250,0.7), transparent)";
}

function dotFor(s: Severity): string {
  return s === "error"
    ? "#ef4444"
    : s === "success"
      ? "#22c55e"
      : "var(--accent)";
}
