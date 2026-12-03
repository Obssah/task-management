/**
 * The in-app inbox (SPEC.md §8.1). Every listing re-checks each row against the person's
 * current access, including private-comment visibility (§7.2), so losing access or becoming
 * an assignee hides earlier notifications at once.
 */
import { randomUUID } from "node:crypto";
import type { Notification, Prisma } from "@prisma/client";
import type { SnoozePreset } from "@/lib/domain/notifications";
import { addDays, atLocal, localParts } from "@/lib/domain/working-time";
import { commentWhere, isUuid, taskWhere, workspaceWhere } from "../access";
import { prisma } from "../db";
import type { CurrentUser } from "../session";

export interface InboxItem {
  id: string;
  kind: string;
  priority: Notification["priority"];
  title: string;
  body: string;
  url: string;
  count: number;
  unread: boolean;
  snoozedUntil: string | null;
  at: string;
  taskKey: string | null;
  followUpRequestId: string | null;
  approvalId: string | null;
}

/** Keep only rows whose task, workspace and comment the person can still see. */
async function visibleRows(user: CurrentUser, rows: Notification[]): Promise<Notification[]> {
  const taskIds = [...new Set(rows.map((r) => r.taskId).filter((x): x is string => !!x))];
  const commentIds = [...new Set(rows.map((r) => r.commentId).filter((x): x is string => !!x))];
  const wsIds = [
    ...new Set(rows.filter((r) => !r.taskId && r.workspaceId).map((r) => r.workspaceId!)),
  ];
  const [tasks, comments, workspaces] = await Promise.all([
    taskIds.length
      ? prisma.task.findMany({
          where: { id: { in: taskIds }, ...taskWhere(user.actor) },
          select: { id: true },
        })
      : [],
    commentIds.length
      ? prisma.comment.findMany({
          where: { id: { in: commentIds }, ...commentWhere(user.actor) },
          select: { id: true },
        })
      : [],
    wsIds.length
      ? prisma.workspace.findMany({
          where: { id: { in: wsIds }, ...workspaceWhere(user.actor) },
          select: { id: true },
        })
      : [],
  ]);
  const okT = new Set(tasks.map((t) => t.id));
  const okC = new Set(comments.map((c) => c.id));
  const okW = new Set(workspaces.map((w) => w.id));
  return rows.filter(
    (r) =>
      r.kind === "access_removed" ||
      ((!r.taskId || okT.has(r.taskId)) &&
        (!r.commentId || okC.has(r.commentId)) &&
        (r.taskId || !r.workspaceId || okW.has(r.workspaceId))),
  );
}

export async function listInbox(
  user: CurrentUser,
  opts: { filter?: "all" | "unread" | "snoozed"; limit?: number } = {},
): Promise<InboxItem[]> {
  const now = new Date();
  const where: Prisma.NotificationWhereInput = { userId: user.id };
  if (opts.filter === "snoozed") where.snoozedUntil = { gt: now };
  else where.OR = [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }];
  if (opts.filter === "unread") where.readAt = null;
  const rows = await prisma.notification.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    take: Math.min(opts.limit ?? 100, 200),
  });
  const visible = await visibleRows(user, rows);
  const keys = new Map(
    (
      await prisma.task.findMany({
        where: { id: { in: visible.map((r) => r.taskId).filter((x): x is string => !!x) } },
        select: { id: true, number: true, project: { select: { key: true } } },
      })
    ).map((t) => [t.id, `${t.project.key}-${t.number}`]),
  );
  return visible.map((r) => ({
    id: r.id,
    kind: r.kind,
    priority: r.priority,
    title: r.title,
    body: r.body,
    url: r.url,
    count: r.count,
    unread: !r.readAt,
    snoozedUntil: r.snoozedUntil?.toISOString() ?? null,
    at: r.updatedAt.toISOString(),
    taskKey: r.taskId ? (keys.get(r.taskId) ?? null) : null,
    followUpRequestId: r.followUpRequestId,
    approvalId: r.approvalId,
  }));
}

export async function unreadCount(user: CurrentUser): Promise<number> {
  const now = new Date();
  const rows = await prisma.notification.findMany({
    where: {
      userId: user.id,
      readAt: null,
      OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
    },
    take: 500,
  });
  return (await visibleRows(user, rows)).length;
}

/** Tell the person's other tabs and devices (§8.1: read state syncs across devices). */
async function syncRead(tx: Prisma.TransactionClient, user: CurrentUser, ids: string[] | "all") {
  await tx.outbox.create({
    data: {
      orgId: user.orgId,
      topic: "realtime",
      payload: {
        auditId: randomUUID(),
        action: "notification.read",
        entityType: "notification",
        entityId: randomUUID(),
        workspaceId: null,
        recipients: [user.id],
        read: { ids },
      },
    },
  });
}

export async function markRead(user: CurrentUser, ids: string[], read = true): Promise<void> {
  const clean = ids.filter(isUuid).slice(0, 500);
  if (!clean.length) return;
  await prisma.$transaction(async (tx) => {
    await tx.notification.updateMany({
      where: { id: { in: clean }, userId: user.id },
      data: { readAt: read ? new Date() : null },
    });
    await syncRead(tx, user, clean);
  });
}

export async function markAllRead(user: CurrentUser): Promise<string[]> {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.notification.findMany({
      where: { userId: user.id, readAt: null },
      select: { id: true },
    });
    await tx.notification.updateMany({
      where: { id: { in: rows.map((r) => r.id) } },
      data: { readAt: new Date() },
    });
    await syncRead(tx, user, "all");
    return rows.map((r) => r.id);
  });
}

export function snoozeUntil(preset: SnoozePreset, timeZone: string, now = new Date()): Date {
  if (preset === "1h") return new Date(now.getTime() + 3_600_000);
  const l = localParts(now, timeZone);
  if (preset === "tomorrow") return atLocal(addDays(l.date, 1), 9 * 60, timeZone);
  // Next Monday 09:00.
  const days = (8 - l.dow) % 7 || 7;
  return atLocal(addDays(l.date, days), 9 * 60, timeZone);
}

export async function snooze(user: CurrentUser, id: string, until: Date | null): Promise<void> {
  if (!isUuid(id)) return;
  await prisma.notification.updateMany({
    where: { id, userId: user.id },
    data: { snoozedUntil: until, ...(until ? {} : { updatedAt: new Date() }) },
  });
}
