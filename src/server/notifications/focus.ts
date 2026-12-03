/**
 * Which people have a focused tab right now (§8.2: push is suppressed while any tab is
 * focused). Each tab reports focus over the realtime connection; entries expire on their own
 * if a tab disappears without saying so.
 */
import type { Redis } from "ioredis";

export const FOCUS_TTL_MS = 45_000;
const key = (userId: string) => `focus:${userId}`;

export async function setTabFocus(
  redis: Redis,
  userId: string,
  tabId: string,
  focused: boolean,
  now = Date.now(),
): Promise<void> {
  if (focused) {
    await redis.hset(key(userId), tabId, String(now + FOCUS_TTL_MS));
    await redis.pexpire(key(userId), FOCUS_TTL_MS * 2);
  } else {
    await redis.hdel(key(userId), tabId);
  }
}

export async function anyTabFocused(redis: Redis, userId: string, now = Date.now()) {
  const all = await redis.hgetall(key(userId));
  return Object.values(all).some((until) => Number(until) > now);
}
