import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Short-lived token the web app issues after authenticating a user; the realtime process
 * verifies it on connect. Phase 1 replaces the subject with the real session user.
 */
export function signRealtimeToken(
  userId: string,
  secret: string,
  ttlSec = 300,
  now = Date.now(),
): string {
  const body = Buffer.from(
    JSON.stringify({ sub: userId, exp: Math.floor(now / 1000) + ttlSec }),
  ).toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyRealtimeToken(
  token: string,
  secret: string,
  now = Date.now(),
): string | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const { sub, exp } = JSON.parse(Buffer.from(body, "base64url").toString()) as {
      sub?: unknown;
      exp?: unknown;
    };
    if (typeof sub !== "string" || typeof exp !== "number" || exp * 1000 < now) return null;
    return sub;
  } catch {
    return null;
  }
}
