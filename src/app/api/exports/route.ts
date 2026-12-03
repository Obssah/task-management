/** The signed-in person's recent exports, polled while one is being built (SPEC.md §9). */
import { NextResponse } from "next/server";
import { listExports } from "@/server/kpi/exports";
import { getCurrentUser } from "@/server/session";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json(
    { ok: true, exports: await listExports(user) },
    { headers: { "cache-control": "no-store" } },
  );
}
