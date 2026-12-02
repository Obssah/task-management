import type { PrismaClient } from "@prisma/client";
import type { Redis } from "ioredis";
import { canSeeTask, canSeeWorkspace } from "./access";

export const EVENTS_CHANNEL = "events";

interface OutboxRow {
  id: string;
  payload: unknown;
}

export interface RealtimePayload {
  auditId: string;
  action: string;
  entityType: string;
  entityId: string;
  workspaceId: string | null;
  recipients: string[];
  notice?:
    | { kind: "access_revoked"; workspaceId: string | null; taskIds: string[] }
    | { kind: "session_revoked" };
}

/**
 * §8.1 / §2.2: permission is re-checked at send time. A recipient who can no longer see the
 * task (or workspace) gets nothing. System notices go to the person they are about.
 */
export async function allowedRecipients(
  prisma: PrismaClient,
  p: RealtimePayload,
): Promise<string[]> {
  if (p.notice) return p.recipients;
  const checks = await Promise.all(
    p.recipients.map(async (userId) => {
      if (p.entityType === "task")
        return (await canSeeTask(prisma, userId, p.entityId)) ? userId : null;
      if (p.workspaceId)
        return (await canSeeWorkspace(prisma, userId, p.workspaceId)) ? userId : null;
      return userId;
    }),
  );
  return checks.filter((x): x is string => x !== null);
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
      const payload = row.payload as RealtimePayload;
      const recipients = await allowedRecipients(prisma, payload);
      if (recipients.length)
        await redis.publish(EVENTS_CHANNEL, JSON.stringify({ ...payload, recipients }));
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
