import { NextResponse } from "next/server";
import { signRealtimeToken } from "@/server/realtime-token";
import { getCurrentUser } from "@/server/session";

export const dynamic = "force-dynamic";

/** Short-lived token for the realtime gateway (5 minutes; fetched again on every reconnect). */
export async function GET() {
  const user = await getCurrentUser();
  const secret = process.env.REALTIME_SECRET;
  if (!user || !secret)
    return NextResponse.json(
      { error: "unauthorized" },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  return NextResponse.json(
    {
      token: signRealtimeToken(user.id, secret),
      url: process.env.REALTIME_PUBLIC_URL ?? "http://localhost:3001",
    },
    { headers: { "cache-control": "no-store" } },
  );
}
