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
  /** A notification for exactly one person, already re-checked by the worker. */
  notification?: Record<string, unknown>;
  /** Read state changed on another device (§8.1). */
  read?: { ids: string[] | "all" };
}

/**
 * §8.1 / §2.2: permission is re-checked at send time. A recipient who can no longer see the
 * task (or workspace) gets nothing. System notices go to the person they are about.
 */
export async function allowedRecipients(
  prisma: PrismaClient,
  p: RealtimePayload,
): Promise<string[]> {
  if (p.notice || p.notification || p.read) return p.recipients;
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

export interface RelayDeps {
  /** Needed for "notify" rows; without it they are left pending (tests of realtime only). */
  deliver?: (orgId: string, payload: unknown) => Promise<unknown>;
  /** Needed for "integration" rows (webhooks, chat, automations; §10); left pending without. */
  integrate?: (orgId: string, payload: unknown) => Promise<unknown>;
}

const MAX_ATTEMPTS = 5;
const CLAIM_TIMEOUT_MS = 5 * 60_000;

/**
 * Send pending outbox rows. Rows are claimed in a short transaction (FOR UPDATE SKIP LOCKED,
 * safe with several workers), then delivered outside it, so slow push or email calls never
 * hold a database transaction open. A claim not finished in 5 minutes (a worker died) goes
 * back to the queue. At-least-once; failures retry up to 5 times, then the row is FAILED.
 */
export async function relayOnce(
  prisma: PrismaClient,
  redis: Redis,
  batch = 100,
  deps: RelayDeps = {},
): Promise<number> {
  const staleBefore = new Date(Date.now() - CLAIM_TIMEOUT_MS);
  const topics = [
    "realtime",
    ...(deps.deliver ? ["notify"] : []),
    ...(deps.integrate ? ["integration"] : []),
  ];
  const rows = await prisma.$transaction(async (tx) => {
    const found = await tx.$queryRaw<(OutboxRow & { org_id: string; topic: string })[]>`
      SELECT id, org_id, topic, payload FROM outbox
      WHERE topic = ANY(${topics}::text[])
        AND (status = 'PENDING' OR (status = 'PROCESSING' AND claimed_at < ${staleBefore}))
      ORDER BY created_at
      LIMIT ${batch}
      FOR UPDATE SKIP LOCKED`;
    if (found.length > 0) {
      await tx.outbox.updateMany({
        where: { id: { in: found.map((r) => r.id) } },
        data: { status: "PROCESSING", claimedAt: new Date(), attempts: { increment: 1 } },
      });
    }
    return found;
  });

  for (const row of rows) {
    try {
      if (row.topic === "notify") {
        await deps.deliver!(row.org_id, row.payload);
      } else if (row.topic === "integration") {
        await deps.integrate!(row.org_id, row.payload);
      } else {
        const payload = row.payload as RealtimePayload;
        const recipients = await allowedRecipients(prisma, payload);
        if (recipients.length)
          await redis.publish(EVENTS_CHANNEL, JSON.stringify({ ...payload, recipients }));
      }
      await prisma.outbox.update({
        where: { id: row.id },
        data: { status: "SENT", processedAt: new Date() },
      });
    } catch (err) {
      const current = await prisma.outbox.findUnique({ where: { id: row.id } });
      await prisma.outbox.update({
        where: { id: row.id },
        data: {
          status: (current?.attempts ?? MAX_ATTEMPTS) >= MAX_ATTEMPTS ? "FAILED" : "PENDING",
          lastError: String(err).slice(0, 1000),
        },
      });
    }
  }
  return rows.length;
}
