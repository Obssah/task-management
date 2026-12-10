/**
 * Attendance corrections (SPEC.md §15.6). GET: my requests and the ones waiting for me.
 * POST: ask for one (or, as a manager, record one for a report), or decide a waiting one.
 */
import {
  decideCorrection,
  listCorrections,
  requestCorrection,
} from "@/server/attendance/corrections";
import { crossSite, reply, send, str } from "@/server/attendance/http";
import { allow, tooMany } from "@/server/rate-limit";
import { getCurrentUser } from "@/server/session";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return send({ ok: false }, 401);
  return send({ ok: true, ...(await listCorrections(user)) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (crossSite(req)) return send({ ok: false }, 403);
  if (!user) return send({ ok: false }, 401);
  if (!(await allow("punch", user.id))) return tooMany();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (body.step === "decide")
    return reply(
      await decideCorrection(user, str(body.id), body.approve === true, str(body.comment) || null),
    );
  return reply(
    await requestCorrection(user, {
      ...(typeof body.userId === "string" ? { userId: body.userId } : {}),
      date: str(body.date),
      type: str(body.type),
      at: str(body.at),
      reason: str(body.reason),
    }),
  );
}
