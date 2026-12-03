/**
 * The person's timers, and the heartbeat (SPEC.md §5.3, §5.4). A plain GET rather than a server
 * action: Next.js runs a page's server actions one at a time, and a background heartbeat must
 * never make the person's own edits wait behind it.
 */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/session";
import { getTimers } from "@/server/time/timers";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const heartbeat = new URL(req.url).searchParams.get("heartbeat") !== "0";
  return NextResponse.json(await getTimers(user, { heartbeat }), {
    headers: { "cache-control": "no-store" },
  });
}
