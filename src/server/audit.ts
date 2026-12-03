import type { AuditSource, Prisma } from "@prisma/client";
import { countsAsUpdate, touchTaskActivity } from "./activity-write";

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
  /**
   * A system notice to the recipients themselves (e.g. access removed). Delivered without the
   * permission re-check, and never carries content: only ids the gateway needs to act on.
   */
  notice?:
    | { kind: "access_revoked"; workspaceId: string | null; taskIds: string[] }
    | { kind: "session_revoked" };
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
  // §6.1 "last update" on the task, kept with the audit entry so the two never disagree.
  if (countsAsUpdate(e.action)) {
    const c = e.changes as { taskId?: unknown } | undefined;
    const taskId =
      e.entityType === "task" ? e.entityId : typeof c?.taskId === "string" ? c.taskId : null;
    if (taskId)
      await touchTaskActivity(tx, {
        orgId: e.orgId,
        taskId,
        actorId: e.actorId ?? null,
        action: e.action,
        changes: e.changes ?? null,
        at: audit.createdAt,
      });
  }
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
        ...(e.notice ? { notice: e.notice } : {}),
      },
    },
  });
  return audit;
}
