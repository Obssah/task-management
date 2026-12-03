/** Web Push subscriptions (SPEC.md §8.2): save on enable, remove on disable. */
import { NextResponse } from "next/server";
import { removePushSubscription, savePushSubscription } from "@/server/notifications/settings";
import { getCurrentUser } from "@/server/session";

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const ok = await savePushSubscription(user, body, req.headers.get("user-agent"));
  return NextResponse.json({ ok }, { status: ok ? 200 : 400 });
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { endpoint?: unknown };
  if (typeof body.endpoint === "string") await removePushSubscription(user, body.endpoint);
  return NextResponse.json({ ok: true });
}
