/**
 * Field permits (SPEC.md §15.4). GET: my permits and my team's. POST: grant one to a person
 * I manage, or end one.
 */
import { crossSite, reply, send, str } from "@/server/attendance/http";
import { grantPermit, listPermits, revokePermit } from "@/server/attendance/permits";
import { allow, tooMany } from "@/server/rate-limit";
import { getCurrentUser } from "@/server/session";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return send({ ok: false }, 401);
  return send({ ok: true, ...(await listPermits(user)) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (crossSite(req)) return send({ ok: false }, 403);
  if (!user) return send({ ok: false }, 401);
  if (!(await allow("punch", user.id))) return tooMany();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (body.step === "revoke") return reply(await revokePermit(user, str(body.id)));
  return reply(
    await grantPermit(user, {
      userId: str(body.userId),
      startDate: str(body.startDate),
      endDate: str(body.endDate),
      reason: str(body.reason),
    }),
  );
}
