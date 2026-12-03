import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic redirect for signed-out visitors (no session cookie). This is a convenience, not
 * the access control: every page, action and query checks the session on the server (§1.3).
 * Also passes the path to server components so sign-in can return the user where they were.
 */
const PUBLIC = [
  "/sign-in",
  "/forgot-password",
  "/privacy",
  "/reset-password",
  "/invite",
  "/api/auth",
  "/api/health",
];

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  headers.set("x-pathname", pathname + search);

  const isPublic = PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const hasSession =
    request.cookies.has("tm.session_token") || request.cookies.has("__Secure-tm.session_token");
  if (!isPublic && !hasSession) {
    const url = request.nextUrl.clone();
    url.pathname = "/sign-in";
    url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js).*)"],
};
