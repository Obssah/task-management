/**
 * The attendance review list (SPEC.md §15.6). GET: flagged punches, correction requests and
 * phones waiting for me; with `?earlier=<punch>`, that person's earlier photos. POST: accept or reject a flagged punch, approve or reject a phone,
 * or remove a phone.
 */
import { decideDevice, revokeDevice } from "@/server/attendance/devices";
import { crossSite, reply, send, str } from "@/server/attendance/http";
import { earlierPhotos, reviewPunch, reviewQueue } from "@/server/attendance/review";
import { allow, tooMany } from "@/server/rate-limit";
import { getCurrentUser } from "@/server/session";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return send({ ok: false }, 401);
  const earlier = new URL(req.url).searchParams.get("earlier");
  if (earlier) return reply(await earlierPhotos(user, earlier));
  return send({ ok: true, ...(await reviewQueue(user)) });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (crossSite(req)) return send({ ok: false }, 403);
  if (!user) return send({ ok: false }, 401);
  if (!(await allow("punch", user.id))) return tooMany();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const id = str(body.id);
  const yes = body.approve === true;
  if (body.step === "punch") return reply(await reviewPunch(user, id, yes));
  if (body.step === "device") return reply(await decideDevice(user, id, yes));
  if (body.step === "revoke-device") return reply(await revokeDevice(user, id));
  return reply({ ok: false, error: "Unknown step.", code: "INVALID" });
}
