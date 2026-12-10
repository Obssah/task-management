/**
 * Entrance codes (SPEC.md §15.2, D77). The screen at the office entrance shows a code that
 * changes every 30 seconds. It is derived from a per-office secret that never leaves the
 * server, so a code proves someone saw that screen within the last minute.
 *
 * Server only: uses node:crypto.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const CODE_STEP_MS = 30_000;

export function codeStep(now: Date): number {
  return Math.floor(now.getTime() / CODE_STEP_MS);
}

export function entranceCode(secret: string, officeId: string, step: number): string {
  return createHmac("sha256", secret)
    .update(`${officeId}:${step}`)
    .digest("base64url")
    .slice(0, 16);
}

/** The current code and the one before it are accepted; nothing older, nothing from the future. */
export function verifyEntranceCode(
  secret: string,
  officeId: string,
  code: string,
  now: Date,
): boolean {
  const given = Buffer.from(code);
  const step = codeStep(now);
  return [step, step - 1].some((s) => {
    const expected = Buffer.from(entranceCode(secret, officeId, s));
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
}

/** When the code for `now` stops being the current one. */
export function codeExpiresAt(now: Date): Date {
  return new Date((codeStep(now) + 1) * CODE_STEP_MS);
}
