/** Web Push subscriptions (SPEC.md §8.2): save on enable, remove on disable. */
import { NextResponse } from "next/server";
import { removePushSubscription, savePushSubscription } from "@/server/notifications/settings";
import { allow, tooMany } from "@/server/rate-limit";
import { getCurrentUser } from "@/server/session";

/**
 * Defence in depth against cross-site requests: the session cookie is SameSite=Lax already, and
 * a browser always sends Origin on a cross-site POST or DELETE.
 */
function crossSite(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const app = process.env.APP_URL;
  return app ? origin !== new URL(app).origin : origin !== new URL(req.url).origin;
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (crossSite(req)) return NextResponse.json({ ok: false }, { status: 403 });
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (!(await allow("push", user.id))) return tooMany();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const ok = await savePushSubscription(user, body, req.headers.get("user-agent"));
  return NextResponse.json({ ok }, { status: ok ? 200 : 400 });
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (crossSite(req)) return NextResponse.json({ ok: false }, { status: 403 });
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (!(await allow("push", user.id))) return tooMany();
  const body = (await req.json().catch(() => ({}))) as { endpoint?: unknown };
  if (typeof body.endpoint === "string") await removePushSubscription(user, body.endpoint);
  return NextResponse.json({ ok: true });
}
