/**
 * A task's time panel (SPEC.md §5.5, §5.6). A GET rather than a server action, so loading the
 * panel never queues ahead of the person's own edits (Next.js runs a page's actions in turn).
 */
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/server/session";
import { taskTime } from "@/server/time/entries";

export async function GET(_req: Request, ctx: { params: Promise<{ taskId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const view = await taskTime(user, (await ctx.params).taskId);
  // Missing and not allowed look the same (§2.2).
  if (!view) return NextResponse.json({ ok: false }, { status: 404 });
  return NextResponse.json(view, { headers: { "cache-control": "no-store" } });
}
