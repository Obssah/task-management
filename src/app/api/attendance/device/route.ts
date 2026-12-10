/**
 * The person's attendance phone (SPEC.md §15.3, §15.9). GET: their phones. POST: accept the
 * attendance notice, start registering this phone, or finish with the phone's answer. A new
 * phone waits for the reporting manager or an Admin.
 */
import { NextResponse } from "next/server";
import {
  acceptAttendanceNotice,
  beginRegistration,
  finishRegistration,
  myDevices,
} from "@/server/attendance/devices";
import { allow, tooMany } from "@/server/rate-limit";
import { getCurrentUser } from "@/server/session";

const STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  NOTICE: 403,
  INVALID: 400,
  CONFLICT: 409,
  IDENTITY: 422,
};

function crossSite(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const app = process.env.APP_URL;
  return app ? origin !== new URL(app).origin : origin !== new URL(req.url).origin;
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json(
    { ok: true, devices: await myDevices(user) },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (crossSite(req)) return NextResponse.json({ ok: false }, { status: 403 });
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (!(await allow("punch", user.id))) return tooMany();
  const body = (await req.json().catch(() => ({}))) as {
    step?: unknown;
    response?: unknown;
    label?: unknown;
  };
  const meta = {
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: req.headers.get("user-agent"),
  };
  const r =
    body.step === "notice"
      ? await acceptAttendanceNotice(user, meta)
      : body.step === "begin"
        ? await beginRegistration(user)
        : body.step === "finish"
          ? await finishRegistration(user, body.response, String(body.label ?? ""), meta)
          : ({ ok: false, error: "Unknown step.", code: "INVALID" } as const);
  return NextResponse.json(r, {
    status: r.ok ? 200 : (STATUS[r.code] ?? 400),
    headers: { "cache-control": "no-store" },
  });
}
