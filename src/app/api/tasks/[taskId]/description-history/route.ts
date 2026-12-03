/** Description version history (SPEC.md §6.3). */
import { NextResponse } from "next/server";
import { descriptionHistory } from "@/server/history";
import { getCurrentUser } from "@/server/session";

export async function GET(_req: Request, ctx: { params: Promise<{ taskId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const versions = await descriptionHistory(user, (await ctx.params).taskId);
  if (!versions) return NextResponse.json({ ok: false }, { status: 404 });
  return NextResponse.json({ versions }, { headers: { "cache-control": "no-store" } });
}
