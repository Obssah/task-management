/**
 * Task History tab (SPEC.md §6.3): a timeline of everything audited about one task, filtered
 * by type, and the description's version history with restore. Built from the audit log, so
 * it can never disagree with it. Comment entries follow the comment's own visibility: a
 * private manager note's history is hidden from whoever can't read the note (§7.2). IP address
 * and device appear for Admins only.
 */
import { Prisma } from "@prisma/client";
import { describeEvent, historyType, type HistoryType } from "@/lib/domain/activity";
import { commentWhere } from "./access";
import { recordEvent } from "./audit";
import { prisma } from "./db";
import type { CurrentUser } from "./session";
import { loadTaskContext } from "./task-context";
import { updateTask } from "./tasks/service";

export interface HistoryRow {
  id: string;
  at: string;
  actor: string | null;
  type: Exclude<HistoryType, "all">;
  text: string;
  source: string;
  /** Admins only. */
  ip?: string | null;
  device?: string | null;
}

const PAGE = 50;

const ACTIONS: Record<Exclude<HistoryType, "all">, Prisma.AuditLogWhereInput> = {
  comments: { action: { startsWith: "comment." } },
  time: { OR: [{ action: { startsWith: "timer." } }, { action: { startsWith: "time." } }] },
  approvals: {
    OR: [{ action: { startsWith: "approval." } }, { action: { startsWith: "follow_up." } }],
  },
  status: {
    action: { in: ["task.move", "task.status_changed", "task.move_in", "task.move_out"] },
  },
  changes: {
    action: { startsWith: "task." },
    NOT: { action: { in: ["task.move", "task.status_changed", "task.move_in", "task.move_out"] } },
  },
};

export async function taskHistory(
  user: CurrentUser,
  taskId: string,
  opts: { type?: HistoryType; before?: string } = {},
): Promise<{ rows: HistoryRow[]; more: boolean } | null> {
  const t = await loadTaskContext(user, taskId);
  if (!t) return null;
  const [comments, entries, approvals, followUps] = await Promise.all([
    prisma.comment.findMany({
      // Deleted comments keep their history; visibility still applies.
      where: { ...commentWhere(user.actor), deletedAt: undefined, taskId },
      select: { id: true },
    }),
    prisma.timeEntry.findMany({ where: { taskId }, select: { id: true } }),
    prisma.approval.findMany({ where: { taskId }, select: { id: true } }),
    prisma.followUp.findMany({
      where: { taskId },
      select: { id: true, requests: { select: { id: true } } },
    }),
  ]);
  const related: Prisma.AuditLogWhereInput[] = [
    { entityType: "task", entityId: taskId },
    { entityType: "comment", entityId: { in: comments.map((c) => c.id) } },
    { entityType: "time_entry", entityId: { in: entries.map((e) => e.id) } },
    { entityType: "approval", entityId: { in: approvals.map((a) => a.id) } },
    { entityType: "follow_up", entityId: { in: followUps.map((f) => f.id) } },
    {
      entityType: "follow_up_request",
      entityId: { in: followUps.flatMap((f) => f.requests.map((r) => r.id)) },
    },
  ];
  const type = opts.type && opts.type !== "all" ? opts.type : null;
  const before = opts.before ? new Date(opts.before) : null;
  const rows = await prisma.auditLog.findMany({
    where: {
      orgId: user.orgId,
      OR: related,
      ...(type ? { AND: [ACTIONS[type]] } : {}),
      ...(before && !Number.isNaN(before.getTime()) ? { createdAt: { lt: before } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: PAGE + 1,
  });
  const ids = [
    ...new Set(
      rows.flatMap((r) => [
        ...(r.actorId ? [r.actorId] : []),
        ...(((r.changes as { assignees?: { to?: string[] } } | null)?.assignees?.to ??
          []) as string[]),
      ]),
    ),
  ];
  const names = new Map(
    (
      await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
    ).map((u) => [u.id, u.name]),
  );
  const isAdmin = user.orgRole === "ADMIN" || user.orgRole === "SUPER_ADMIN";
  return {
    more: rows.length > PAGE,
    rows: rows.slice(0, PAGE).map((r) => ({
      id: r.id,
      at: r.createdAt.toISOString(),
      actor: r.actorId ? (names.get(r.actorId) ?? "Someone") : null,
      type: historyType(r.action),
      text: describeEvent(
        r.action,
        r.changes as Record<string, unknown> | null,
        (id) => names.get(id) ?? "someone",
      ),
      source: r.source,
      ...(isAdmin ? { ip: r.ip, device: r.userAgent } : {}),
    })),
  };
}

export interface DescriptionVersion {
  id: string;
  at: string;
  author: string | null;
  text: string;
  current: boolean;
}

export async function descriptionHistory(
  user: CurrentUser,
  taskId: string,
): Promise<DescriptionVersion[] | null> {
  const t = await loadTaskContext(user, taskId);
  if (!t) return null;
  const revs = await prisma.descriptionRevision.findMany({
    where: { taskId },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  const names = new Map(
    (
      await prisma.user.findMany({
        where: { id: { in: revs.map((r) => r.authorId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      })
    ).map((u) => [u.id, u.name]),
  );
  return revs.map((r, i) => ({
    id: r.id,
    at: r.createdAt.toISOString(),
    author: r.authorId ? (names.get(r.authorId) ?? "Someone") : null,
    text: r.text,
    current: i === 0 && r.text === t.descriptionText,
  }));
}

/** Restore an earlier description. It becomes a new version; nothing is lost. */
export async function restoreDescription(
  user: CurrentUser,
  taskId: string,
  revisionId: string,
  expectedVersion: number,
) {
  const t = await loadTaskContext(user, taskId);
  if (!t) return { ok: false as const, error: "This task doesn’t exist or you can’t see it." };
  const rev = await prisma.descriptionRevision.findFirst({ where: { id: revisionId, taskId } });
  if (!rev) return { ok: false as const, error: "That version no longer exists." };
  const r = await updateTask(user, taskId, expectedVersion, { description: rev.doc ?? null });
  if (!r.ok) return r;
  await prisma.$transaction((tx) =>
    recordEvent(tx, {
      orgId: t.orgId,
      workspaceId: t.project.workspaceId,
      actorId: user.id,
      action: "task.description_restore",
      entityType: "task",
      entityId: taskId,
      changes: { revisionAt: rev.createdAt.toISOString() },
      source: "WEB",
    }),
  );
  return r;
}
