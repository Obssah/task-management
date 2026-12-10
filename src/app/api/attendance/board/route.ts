/** The live attendance board (SPEC.md §15.7): my direct reports, or everyone for Admins. */
import { attendanceBoard } from "@/server/attendance/board";
import { reply, send } from "@/server/attendance/http";
import { getCurrentUser } from "@/server/session";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return send({ ok: false }, 401);
  return reply(await attendanceBoard(user));
}
