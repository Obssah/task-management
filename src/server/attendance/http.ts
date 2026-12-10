/** What the attendance routes share: the status of a refusal, the origin check, the caller. */
import { NextResponse } from "next/server";
import type { Refusal } from "./scope";

const STATUS: Record<Refusal["code"], number> = {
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
};

/** The session cookie is SameSite=Lax already; a browser always sends Origin on a cross-site POST. */
export function crossSite(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const app = process.env.APP_URL;
  return app ? origin !== new URL(app).origin : origin !== new URL(req.url).origin;
}

export const metaOf = (req: Request) => ({
  ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
  userAgent: req.headers.get("user-agent"),
});

const PRIVATE = { "cache-control": "no-store" };

export const reply = (r: { ok: true } | Refusal) =>
  NextResponse.json(r, { status: r.ok ? 200 : STATUS[r.code], headers: PRIVATE });

export const send = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: PRIVATE });

export const str = (v: unknown) => (typeof v === "string" ? v : "");
