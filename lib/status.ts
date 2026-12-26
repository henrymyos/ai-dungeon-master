import type { DmStatus, DmWorld } from "@/lib/db";

/** In-game minutes until a status wears off, or null when it lasts until something ends it. */
export const minutesLeft = (
  s: Pick<DmStatus, "expires_at_minutes">,
  now: Pick<DmWorld, "time_minutes" | "day_count">,
) =>
  s.expires_at_minutes == null
    ? null
    : s.expires_at_minutes - ((now.day_count - 1) * 1440 + now.time_minutes);

/** "20 min left", "3 h left", "2 days left"; empty for a status with no clock. */
export function timeLeft(minutes: number | null): string {
  if (minutes == null) return "";
  const days = Math.round(minutes / 1440);
  return `${minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.round(minutes / 60)} h` : `${days} day${days === 1 ? "" : "s"}`} left`;
}
