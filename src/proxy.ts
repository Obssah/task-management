import { NextResponse, type NextRequest } from "next/server";
import { buildCsp } from "@/lib/csp";

/**
 * Optimistic redirect for signed-out visitors (no session cookie). This is a convenience, not
 * the access control: every page, action and query checks the session on the server (§1.3).
 * Also passes the path to server components so sign-in can return the user where they were,
 * and sets the per-request Content-Security-Policy nonce (Next.js reads it from the request
 * header and adds it to its own scripts).
 */
const PUBLIC = [
  "/sign-in",
  "/forgot-password",
  "/privacy",
  "/reset-password",
  "/invite",
  "/api/auth",
  "/api/health",
  // Token-authenticated (§10): personal API tokens and private calendar links, never cookies.
  "/api/v1",
  "/api/calendar",
  // The office entrance screen (§15.2): its own pairing token, never cookies.
  "/api/attendance/display",
  "/display",
];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  headers.set("x-pathname", pathname + search);
  const nonce = btoa(crypto.randomUUID());
  const csp = buildCsp(nonce, {
    realtimeUrl: process.env.REALTIME_PUBLIC_URL ?? process.env.NEXT_PUBLIC_REALTIME_URL,
    dev: process.env.NODE_ENV !== "production",
  });
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);

  const isPublic = PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const hasSession =
    request.cookies.has("tm.session_token") || request.cookies.has("__Secure-tm.session_token");
  if (!isPublic && !hasSession) {
    const url = request.nextUrl.clone();
    url.pathname = "/sign-in";
    url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js).*)"],
};
