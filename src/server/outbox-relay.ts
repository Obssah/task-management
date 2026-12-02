import type { PrismaClient } from "@prisma/client";
import type { Redis } from "ioredis";

export const EVENTS_CHANNEL = "events";

interface OutboxRow {
  id: string;
  payload: unknown;
}

/**
 * Move pending outbox rows to Redis pub/sub. Safe with several workers: rows are claimed
 * with FOR UPDATE SKIP LOCKED. At-least-once delivery; consumers are idempotent by auditId.
 */
export async function relayOnce(prisma: PrismaClient, redis: Redis, batch = 100): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<OutboxRow[]>`
      SELECT id, payload FROM outbox
      WHERE status = 'PENDING'
      ORDER BY created_at
      LIMIT ${batch}
      FOR UPDATE SKIP LOCKED`;
    for (const row of rows) {
      await redis.publish(EVENTS_CHANNEL, JSON.stringify(row.payload));
    }
    if (rows.length > 0) {
      await tx.outbox.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { status: "SENT", processedAt: new Date(), attempts: { increment: 1 } },
      });
    }
    return rows.length;
  });
}
