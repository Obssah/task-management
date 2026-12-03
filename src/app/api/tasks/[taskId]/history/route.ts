/** Task History tab (SPEC.md §6.3). A GET so it never queues behind the person's own edits. */
import { NextResponse } from "next/server";
import type { HistoryType } from "@/lib/domain/activity";
import { taskHistory } from "@/server/history";
import { getCurrentUser } from "@/server/session";

const TYPES: HistoryType[] = ["all", "changes", "status", "comments", "time", "approvals"];

export async function GET(req: Request, ctx: { params: Promise<{ taskId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const url = new URL(req.url);
  const t = url.searchParams.get("type") as HistoryType | null;
  const view = await taskHistory(user, (await ctx.params).taskId, {
    type: t && TYPES.includes(t) ? t : "all",
    before: url.searchParams.get("before") ?? undefined,
  });
  // Missing and not allowed look the same (§2.2).
  if (!view) return NextResponse.json({ ok: false }, { status: 404 });
  return NextResponse.json(view, { headers: { "cache-control": "no-store" } });
}
