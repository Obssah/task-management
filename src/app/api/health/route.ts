import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Liveness for the web process. Database and Redis checks are added in phase 0b deploys. */
export function GET() {
  return NextResponse.json({ status: "ok", service: "web", time: new Date().toISOString() });
}
