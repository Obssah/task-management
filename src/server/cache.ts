/**
 * A small JSON cache in Redis, shared by every web instance. It is only ever an optimisation:
 * if Redis is missing or unreachable, reads miss and writes are dropped.
 */
import { Redis } from "ioredis";

const g = globalThis as unknown as { cacheRedis?: Redis | null };
function client(): Redis | null {
  if (g.cacheRedis !== undefined) return g.cacheRedis;
  const url = process.env.REDIS_URL;
  g.cacheRedis = url
    ? new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false })
    : null;
  g.cacheRedis?.on("error", () => {});
  return g.cacheRedis;
}

async function ready(): Promise<Redis | null> {
  const redis = client();
  if (redis?.status === "wait") await redis.connect();
  return redis;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const raw = await (await ready())?.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, seconds: number): Promise<void> {
  try {
    await (await ready())?.set(key, JSON.stringify(value), "EX", seconds);
  } catch {
    // Not cached this time.
  }
}
