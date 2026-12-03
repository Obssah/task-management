import type { AuditSource, Prisma } from "@prisma/client";
import { eventFor } from "@/lib/domain/integration-events";
import { countsAsUpdate, touchTaskActivity } from "./activity-write";
import { runContext } from "./run-context";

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
export async function recordEvent(tx: Prisma.TransactionClient, ev: AuditEvent) {
  // Changes made through the API or by an automation say so, whatever the service passed.
  const ctx = runContext();
  const e: AuditEvent = ctx
    ? {
        ...ev,
        source: ev.source === "WEB" ? ctx.source : ev.source,
        changes: ctx.via
          ? ({
              ...(ev.changes && typeof ev.changes === "object" && !Array.isArray(ev.changes)
                ? ev.changes
                : {}),
              via: ctx.via,
            } as Prisma.InputJsonValue)
          : ev.changes,
      }
    : ev;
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
  // §10: task events also go to webhooks, chat integrations and automations (the worker
  // checks flags and access when it handles them).
  const event = eventFor(e.action);
  const c = e.changes as { taskId?: unknown } | undefined;
  const taskId =
    e.entityType === "task" ? e.entityId : typeof c?.taskId === "string" ? c.taskId : null;
  const workspaceId =
    e.workspaceId ??
    (event && taskId
      ? (
          await tx.task.findUnique({
            where: { id: taskId },
            select: { project: { select: { workspaceId: true } } },
          })
        )?.project.workspaceId
      : null);
  if (event && workspaceId && !ctx?.quiet) {
    await tx.outbox.create({
      data: {
        orgId: e.orgId,
        topic: "integration",
        payload: {
          auditId: audit.id,
          event,
          entityType: e.entityType,
          entityId: e.entityId,
          taskId,
          workspaceId,
          actorId: e.actorId ?? null,
          source: e.source,
          depth: ctx?.depth ?? 0,
          at: audit.createdAt.toISOString(),
        },
      },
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
