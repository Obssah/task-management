/** A task's activity signals (SPEC.md §6.1), for Admins, its managers and reporting managers. */
import { NextResponse } from "next/server";
import { taskActivity } from "@/server/activity";
import { getCurrentUser } from "@/server/session";

export async function GET(_req: Request, ctx: { params: Promise<{ taskId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const view = await taskActivity(user, (await ctx.params).taskId);
  // Not allowed reads the same as missing.
  if (!view) return NextResponse.json({ ok: false }, { status: 404 });
  return NextResponse.json(view, { headers: { "cache-control": "no-store" } });
}
