/**
 * Per-person rate limits for expensive or abusable endpoints (SPEC.md §12, OWASP A04).
 * Sign-in, password reset and 2FA have their own limits in Better Auth (src/server/auth.ts).
 *
 * Fixed one-minute windows in Redis, shared by every web instance. If Redis is unreachable the
 * request is allowed: a limiter outage must not lock everyone out of their work.
 */
import { Redis } from "ioredis";

export const LIMITS = {
  /** Audit log, timesheet and personal data exports. */
  export: 10,
  /** Search as you type, debounced in the client. */
  search: 120,
  /** Push subscription changes. */
  push: 20,
  /** REST API requests per token (§10). */
  api: 600,
  /** Automation runs per rule (§10: rate-limited). */
  automation: 60,
  /** Attendance punches (§15): four a day is normal; this leaves room for retries. */
  punch: 20,
} as const;
export type LimitName = keyof typeof LIMITS;

const g = globalThis as unknown as { rateRedis?: Redis | null };
function client(): Redis | null {
  if (g.rateRedis !== undefined) return g.rateRedis;
  const url = process.env.REDIS_URL;
  g.rateRedis = url
    ? new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false })
    : null;
  g.rateRedis?.on("error", () => {});
  return g.rateRedis;
}

/** True if the person may go ahead; counts this request. */
export async function allow(name: LimitName, userId: string, now = Date.now()): Promise<boolean> {
  // The end-to-end suite signs in and exports many times from one account and address.
  if (process.env.AUTH_RATE_LIMIT === "off") return true;
  const redis = client();
  if (!redis) return true;
  const window = Math.floor(now / 60_000);
  const key = `rl:${name}:${userId}:${window}`;
  try {
    if (redis.status === "wait") await redis.connect();
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 70);
    return n <= LIMITS[name];
  } catch {
    return true;
  }
}

export const tooMany = () =>
  new Response(JSON.stringify({ error: "Too many requests. Try again in a minute." }), {
    status: 429,
    headers: { "content-type": "application/json", "retry-after": "60" },
  });
