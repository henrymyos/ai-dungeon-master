import { NextResponse, type NextRequest } from "next/server";
import { VISITOR_COOKIE as COOKIE, isVisitorId } from "@/lib/visitor-id";

const ONE_YEAR_S = 60 * 60 * 24 * 365;

// `crypto.randomUUID` is available in every Edge runtime Next.js targets.
function uuidv4(): string {
  return crypto.randomUUID();
}

/**
 * Ensures every visitor has a stable `visitor_id` cookie. The server uses
 * it as the user_id when reading/writing campaigns and their messages — so
 * each browser sees its own campaigns without forcing a sign-in.
 */
export function proxy(req: NextRequest) {
  const current = req.cookies.get(COOKIE)?.value;
  const known = isVisitorId(current);
  if (known && req.nextUrl.pathname.startsWith("/api/")) return NextResponse.next();

  // Opening a page restarts the year: the cookie is the only key to someone's
  // adventures, and without this it ran out a year after the first visit, even
  // for a player who came every day. A malformed one is replaced, or every API
  // call would fail with it.
  const id = known ? current : uuidv4();
  // Also hand the new id to this request, so its route handler sees it now.
  req.cookies.set(COOKIE, id);
  const res = NextResponse.next({ request: { headers: req.headers } });
  res.cookies.set(COOKIE, id, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: ONE_YEAR_S,
  });
  return res;
}

export const config = {
  // Skip static assets and Next internals.
  matcher: ["/((?!_next/|favicon.ico|.*\\..*).*)"],
};
