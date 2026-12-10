/**
 * Attendance punches (SPEC.md §15.1 to §15.3). GET: the person's current day and the punches
 * allowed next. PUT: the passkey challenge for a punch. POST: make the punch with the phone's
 * answer, a photo, the phone's location and the entrance code (or `field` under a permit).
 */
import { NextResponse } from "next/server";
import { attendanceToday, beginPunch, punch, type PunchInput } from "@/server/attendance/punch";
import { allow, tooMany } from "@/server/rate-limit";
import { getCurrentUser } from "@/server/session";

const STATUS = {
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  INVALID: 400,
  CONFLICT: 409,
  CODE: 422,
  OUTSIDE: 422,
  IMPRECISE: 422,
  NOTICE: 403,
  IDENTITY: 403,
  PHOTO: 422,
} as const;

/** The session cookie is SameSite=Lax already; a browser always sends Origin on a cross-site POST. */
function crossSite(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const app = process.env.APP_URL;
  return app ? origin !== new URL(app).origin : origin !== new URL(req.url).origin;
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const r = await attendanceToday(user);
  return NextResponse.json(r, {
    status: r.ok ? 200 : STATUS[r.code],
    headers: { "cache-control": "no-store" },
  });
}

export async function PUT(req: Request) {
  const user = await getCurrentUser();
  if (crossSite(req)) return NextResponse.json({ ok: false }, { status: 403 });
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (!(await allow("punch", user.id))) return tooMany();
  const r = await beginPunch(user);
  return NextResponse.json(r, {
    status: r.ok ? 200 : STATUS[r.code],
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (crossSite(req)) return NextResponse.json({ ok: false }, { status: 403 });
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (!(await allow("punch", user.id))) return tooMany();
  const body = (await req.json().catch(() => ({}))) as Partial<PunchInput>;
  const r = await punch(
    user,
    {
      type: String(body.type ?? ""),
      officeId: String(body.officeId ?? ""),
      code: String(body.code ?? ""),
      latitude: Number(body.latitude),
      longitude: Number(body.longitude),
      accuracyM: Number(body.accuracyM),
      assertion: body.assertion,
      photo: String(body.photo ?? ""),
      field: body.field === true,
    },
    {
      ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: req.headers.get("user-agent"),
    },
  );
  return NextResponse.json(r, {
    status: r.ok ? 200 : STATUS[r.code],
    headers: { "cache-control": "no-store" },
  });
}
