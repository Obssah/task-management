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

/**
 * `secrets` may list more than one key: while REALTIME_SECRET changes, the gateway accepts
 * tokens signed with the new value and with the previous one (docs/operations.md, "Key
 * rotation"). Every key is tried, so the time taken doesn't depend on which one matched.
 */
export function verifyRealtimeToken(
  token: string,
  secrets: string | readonly string[],
  now = Date.now(),
): string | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const given = Buffer.from(sig, "base64url");
  let signedByOne = false;
  for (const secret of typeof secrets === "string" ? [secrets] : secrets) {
    if (!secret) continue;
    const expected = createHmac("sha256", secret).update(body).digest();
    if (given.length === expected.length && timingSafeEqual(given, expected)) signedByOne = true;
  }
  if (!signedByOne) return null;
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
