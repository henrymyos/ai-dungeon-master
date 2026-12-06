import { cookies } from "next/headers";
import { VISITOR_COOKIE, isVisitorId } from "@/lib/visitor-id";

/**
 * Returns the per-visitor user id, taken from the `visitor_id` cookie
 * set by proxy.ts. DEFAULT_USER_ID is only for code running outside a
 * request (CLI scripts): a request with a missing or malformed cookie
 * must never fall into that shared id's campaigns.
 */
export async function getUserId(): Promise<string> {
  let store: Awaited<ReturnType<typeof cookies>>;
  try {
    store = await cookies();
  } catch {
    // cookies() throws outside a request context — CLI path.
    const fromEnv = process.env.DEFAULT_USER_ID;
    if (fromEnv) return fromEnv;
    throw new Error(
      "Outside a request and DEFAULT_USER_ID is not set. See .env.example.",
    );
  }
  const fromCookie = store.get(VISITOR_COOKIE)?.value;
  if (isVisitorId(fromCookie)) return fromCookie;
  throw new Error("Missing or malformed visitor_id cookie.");
}
