/**
 * A month of attendance (SPEC.md §15.7): `?month=YYYY-MM`, and `&user=` for a direct report
 * (or anyone, for Admins). Without `user` it is the caller's own.
 */
import { attendanceRecord } from "@/server/attendance/board";
import { reply, send } from "@/server/attendance/http";
import { getCurrentUser } from "@/server/session";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return send({ ok: false }, 401);
  const q = new URL(req.url).searchParams;
  return reply(await attendanceRecord(user, q.get("user") ?? user.id, q.get("month") ?? ""));
}
