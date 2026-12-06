/** Cookie that carries the anonymous per-browser user id (set by proxy.ts). */
export const VISITOR_COOKIE = "visitor_id";

export function isVisitorId(v: string | undefined): v is string {
  return !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}
