import type { AuditSource, Prisma } from "@prisma/client";

export interface AuditEvent {
  orgId: string;
  workspaceId?: string | null;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  changes?: Prisma.InputJsonValue;
  source: AuditSource;
  ip?: string | null;
  userAgent?: string | null;
  /** Users who should receive a realtime event. Permission is re-checked at send time. */
  notify?: string[];
}

/**
 * Write the audit entry and the outbox row in the caller's transaction (SPEC.md §6.3, §8.1),
 * so an event is never published without being audited, or audited without being published.
 */
export async function recordEvent(tx: Prisma.TransactionClient, e: AuditEvent) {
  const audit = await tx.auditLog.create({
    data: {
      orgId: e.orgId,
      workspaceId: e.workspaceId ?? null,
      actorId: e.actorId ?? null,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      changes: e.changes,
      source: e.source,
      ip: e.ip ?? null,
      userAgent: e.userAgent ?? null,
    },
  });
  // Events nobody needs to hear about in realtime (logins, settings) are audited only.
  if (!e.notify || e.notify.length === 0) return audit;
  await tx.outbox.create({
    data: {
      orgId: e.orgId,
      topic: "realtime",
      payload: {
        auditId: audit.id,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId,
        workspaceId: e.workspaceId ?? null,
        recipients: e.notify ?? [],
      },
    },
  });
  return audit;
}
