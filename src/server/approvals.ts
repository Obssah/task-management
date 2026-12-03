/**
 * Approvals (SPEC.md §7.4) for task completion and estimate changes (manual time entries and
 * timesheets use the same engine from phase 5).
 *
 * Nobody approves their own request. Level 0 is the Workspace Manager (or reporter / reporting
 * manager, by kind and workspace setting); if that leaves nobody, or the request waits too
 * long, it moves one level up the requester's reporting line, then to an Admin. Approvers must
 * be able to see the task, and deactivated people are skipped.
 */
import type { ApprovalKind, Approval, Prisma, PrismaClient } from "@prisma/client";
import { canSeeTask } from "./access";
import { recordEvent } from "./audit";
import { prisma } from "./db";
import { notify } from "./notifications/enqueue";
import type { CurrentUser } from "./session";
import { loadTaskContext } from "./task-context";

type Db = Prisma.TransactionClient | PrismaClient;

export const KIND_LABEL: Record<ApprovalKind, string> = {
  TASK_COMPLETION: "mark as done",
  ESTIMATE_CHANGE: "change the estimate",
  MANUAL_TIME: "add time manually",
  TIMESHEET: "submit a timesheet",
};

interface RouteInput {
  orgId: string;
  workspaceId: string;
  taskId: string;
  requesterId: string;
  kind: ApprovalKind;
  /** People who may not approve (the requester always; assignees for completion). */
  exclude: string[];
}

async function active(db: Db, ids: (string | null | undefined)[]): Promise<string[]> {
  const clean = [...new Set(ids.filter((x): x is string => !!x))];
  if (!clean.length) return [];
  const rows = await db.user.findMany({
    where: { id: { in: clean }, deactivatedAt: null },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

async function managerOf(db: Db, userId: string | null | undefined) {
  if (!userId) return null;
  return (await db.user.findUnique({ where: { id: userId }, select: { reportingManagerId: true } }))
    ?.reportingManagerId;
}

/** Approvers at a given level; empty when that level has nobody eligible. */
export async function approversAt(db: Db, r: RouteInput, level: number): Promise<string[]> {
  let candidates: string[] = [];
  if (level === 0) {
    const ws = await db.workspace.findUniqueOrThrow({ where: { id: r.workspaceId } });
    const managers = (
      await db.workspaceMembership.findMany({
        where: { workspaceId: r.workspaceId, role: "MANAGER" },
        select: { userId: true },
      })
    ).map((m) => m.userId);
    if (r.kind === "TASK_COMPLETION") {
      const task = await db.task.findUniqueOrThrow({ where: { id: r.taskId } });
      candidates =
        ws.approverMode === "REPORTER"
          ? [task.reporterId]
          : ws.approverMode === "MANAGER"
            ? managers
            : [task.reporterId, ...managers];
    } else {
      // Estimates, time and timesheets: the Workspace Manager or the reporting manager.
      candidates = [...managers, (await managerOf(db, r.requesterId)) ?? ""];
    }
  } else if (level === 1) {
    // One level up the requester's reporting line (the manager's manager).
    const m = await managerOf(db, r.requesterId);
    candidates = [m ?? "", (await managerOf(db, m)) ?? ""];
  } else {
    candidates = (
      await db.user.findMany({
        where: { orgId: r.orgId, orgRole: { in: ["ADMIN", "SUPER_ADMIN"] } },
        select: { id: true },
      })
    ).map((u) => u.id);
  }
  const live = (await active(db, candidates)).filter((id) => !r.exclude.includes(id));
  const visible: string[] = [];
  for (const id of live) if (await canSeeTask(db as PrismaClient, id, r.taskId)) visible.push(id);
  return visible;
}

/** First level from `from` that has someone eligible. */
export async function route(
  db: Db,
  r: RouteInput,
  from = 0,
): Promise<{ level: number; approverIds: string[] }> {
  for (let level = from; level <= 2; level++) {
    const ids = await approversAt(db, r, level);
    if (ids.length) return { level, approverIds: ids };
  }
  return { level: 2, approverIds: [] };
}

export async function requestApproval(
  tx: Prisma.TransactionClient,
  input: RouteInput & {
    payload: Prisma.InputJsonValue;
    note?: string | null;
    title: string;
    taskKey: string;
  },
): Promise<Approval> {
  // One open request per task and kind, except manual time: each entry is its own request.
  const existing =
    input.kind === "MANUAL_TIME"
      ? null
      : await tx.approval.findFirst({
          where: { taskId: input.taskId, kind: input.kind, state: "PENDING" },
        });
  if (existing) {
    return tx.approval.update({
      where: { id: existing.id },
      data: { payload: input.payload, note: input.note ?? existing.note },
    });
  }
  const { level, approverIds } = await route(tx, input);
  const a = await tx.approval.create({
    data: {
      orgId: input.orgId,
      workspaceId: input.workspaceId,
      taskId: input.taskId,
      kind: input.kind,
      requesterId: input.requesterId,
      approverIds,
      level,
      payload: input.payload,
      note: input.note ?? null,
    },
  });
  await recordEvent(tx, {
    orgId: input.orgId,
    workspaceId: input.workspaceId,
    actorId: input.requesterId,
    action: "approval.request",
    entityType: "approval",
    entityId: a.id,
    changes: { kind: input.kind, taskId: input.taskId, approverIds, level, payload: input.payload },
    source: "WEB",
  });
  await notify(tx, {
    orgId: input.orgId,
    kind: "approval_requested",
    actorId: input.requesterId,
    recipients: approverIds,
    workspaceId: input.workspaceId,
    taskId: input.taskId,
    approvalId: a.id,
    title: `Approval needed: ${input.title}`,
    body: input.taskKey,
    url: `/attention#approval-${a.id}`,
  });
  return a;
}

export interface ApprovalView {
  id: string;
  kind: ApprovalKind;
  label: string;
  taskId: string | null;
  taskKey: string;
  taskTitle: string;
  requester: string;
  payload: Record<string, unknown>;
  note: string | null;
  createdAt: string;
  canDecide: boolean;
}

/** Pending approvals waiting on this person (or, with taskId, on one task they can see). */
export async function pendingApprovals(
  user: CurrentUser,
  opts: { taskId?: string; mine?: boolean } = {},
): Promise<ApprovalView[]> {
  const rows = await prisma.approval.findMany({
    where: {
      state: "PENDING",
      orgId: user.orgId,
      ...(opts.taskId ? { taskId: opts.taskId } : {}),
      ...(opts.mine !== false ? { approverIds: { has: user.id } } : {}),
    },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  const out: ApprovalView[] = [];
  for (const a of rows) {
    const t = a.taskId ? await loadTaskContext(user, a.taskId) : null;
    if (!t) continue; // the task (or access to it) is gone
    const req = await prisma.user.findUnique({
      where: { id: a.requesterId },
      select: { name: true },
    });
    out.push({
      id: a.id,
      kind: a.kind,
      label: KIND_LABEL[a.kind],
      taskId: a.taskId,
      taskKey: t.key,
      taskTitle: t.title,
      requester: req?.name ?? "Former member",
      payload: a.payload as Record<string, unknown>,
      note: a.note,
      createdAt: a.createdAt.toISOString(),
      canDecide: a.approverIds.includes(user.id) && a.requesterId !== user.id,
    });
  }
  return out;
}

export type DecideResult = { ok: true } | { ok: false; error: string; code?: string };

/**
 * Decide an approval. `apply` performs the approved change inside the same transaction (the
 * caller provides it, e.g. moving the task to Done), so a decision and its effect never split.
 */
export async function decideApproval(
  user: CurrentUser,
  approvalId: string,
  approve: boolean,
  comment: string | null,
  apply: (tx: Prisma.TransactionClient, a: Approval) => Promise<void>,
): Promise<DecideResult> {
  const a = await prisma.approval.findUnique({ where: { id: approvalId } });
  if (!a || a.orgId !== user.orgId || !a.taskId || !(await loadTaskContext(user, a.taskId)))
    return { ok: false, error: "This approval doesn’t exist.", code: "NOT_FOUND" };
  if (a.state !== "PENDING") return { ok: false, error: "This approval was already decided." };
  if (a.requesterId === user.id) return { ok: false, error: "Nobody approves their own request." };
  if (!a.approverIds.includes(user.id))
    return { ok: false, error: "This approval is waiting on someone else." };
  try {
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.approval.updateMany({
        where: { id: a.id, state: "PENDING" },
        data: {
          state: approve ? "APPROVED" : "REJECTED",
          decidedById: user.id,
          decidedAt: new Date(),
          decisionComment: comment?.trim().slice(0, 2000) || null,
        },
      });
      if (claimed.count !== 1) throw new Error("ALREADY_DECIDED");
      if (approve) await apply(tx, a);
      else if (a.kind === "MANUAL_TIME")
        // §5.6: a declined manual entry stays on record but never counts.
        await tx.timeEntry.updateMany({
          where: { approvalId: a.id, state: "PENDING" },
          data: { state: "REJECTED" },
        });
      await recordEvent(tx, {
        orgId: a.orgId,
        workspaceId: a.workspaceId,
        actorId: user.id,
        action: approve ? "approval.approve" : "approval.reject",
        entityType: "approval",
        entityId: a.id,
        changes: { kind: a.kind, taskId: a.taskId, comment: comment?.trim() || null },
        source: "WEB",
      });
      const t = await tx.task.findUnique({
        where: { id: a.taskId! },
        select: { number: true, project: { select: { key: true } } },
      });
      await notify(tx, {
        orgId: a.orgId,
        kind: "approval_decided",
        actorId: user.id,
        recipients: [a.requesterId],
        workspaceId: a.workspaceId,
        taskId: a.taskId,
        approvalId: a.id,
        title: `${user.name} ${approve ? "approved" : "declined"}: ${KIND_LABEL[a.kind]} on ${t ? `${t.project.key}-${t.number}` : "a task"}`,
        body: comment?.trim() ?? "",
        url: `/tasks/${a.taskId}`,
      });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "ALREADY_DECIDED")
      return { ok: false, error: "This approval was already decided." };
    if (e instanceof Error && e.message.startsWith("REFUSED:"))
      return { ok: false, error: e.message.slice("REFUSED:".length) };
    throw e;
  }
  return { ok: true };
}

export async function cancelApprovals(
  tx: Prisma.TransactionClient,
  taskId: string,
  kind?: ApprovalKind,
): Promise<void> {
  await tx.approval.updateMany({
    where: { taskId, state: "PENDING", ...(kind ? { kind } : {}) },
    data: { state: "CANCELLED", decidedAt: new Date() },
  });
}

/**
 * Worker job (§7.4): approvals pending for N days remind their approvers; after 2N days
 * (and every further N) they escalate one level, adding the next approvers.
 */
export async function runApprovalEscalations(now = new Date(), db: PrismaClient = prisma) {
  const rows = await db.approval.findMany({ where: { state: "PENDING" }, take: 500 });
  let changed = 0;
  for (const a of rows) {
    if (!a.taskId || !a.workspaceId) continue;
    const org = await db.organization.findUnique({ where: { id: a.orgId } });
    const days = (org?.approvalReminderDays ?? 2) * 86_400_000;
    const since = (a.escalatedAt ?? a.createdAt).getTime();
    const task = await db.task.findUnique({
      where: { id: a.taskId },
      select: { title: true, number: true, assignees: true, project: { select: { key: true } } },
    });
    if (!task) continue;
    const key = `${task.project.key}-${task.number}`;
    if (now.getTime() - since >= 2 * days && a.level < 2) {
      const r = {
        orgId: a.orgId,
        workspaceId: a.workspaceId,
        taskId: a.taskId,
        requesterId: a.requesterId,
        kind: a.kind,
        exclude: [
          a.requesterId,
          ...(a.kind === "TASK_COMPLETION" ? task.assignees.map((x) => x.userId) : []),
        ],
      };
      const next = await route(db, r, a.level + 1);
      const added = next.approverIds.filter((id) => !a.approverIds.includes(id));
      await db.$transaction(async (tx) => {
        await tx.approval.update({
          where: { id: a.id },
          data: {
            level: next.level,
            approverIds: [...new Set([...a.approverIds, ...next.approverIds])],
            escalatedAt: now,
            remindedAt: null,
          },
        });
        await recordEvent(tx, {
          orgId: a.orgId,
          workspaceId: a.workspaceId,
          action: "approval.escalate",
          entityType: "approval",
          entityId: a.id,
          changes: { level: next.level, added },
          source: "SYSTEM",
        });
        await notify(tx, {
          orgId: a.orgId,
          kind: "approval_requested",
          recipients: added,
          workspaceId: a.workspaceId,
          taskId: a.taskId,
          approvalId: a.id,
          title: `Approval waiting (escalated): ${KIND_LABEL[a.kind]} on ${key}`,
          body: task.title,
          url: `/attention#approval-${a.id}`,
        });
      });
      changed++;
    } else if (now.getTime() - since >= days && !a.remindedAt) {
      await db.$transaction(async (tx) => {
        await tx.approval.update({ where: { id: a.id }, data: { remindedAt: now } });
        await notify(tx, {
          orgId: a.orgId,
          kind: "approval_requested",
          recipients: a.approverIds,
          workspaceId: a.workspaceId,
          taskId: a.taskId,
          approvalId: a.id,
          title: `Reminder: approval waiting on ${key}`,
          body: task.title,
          url: `/attention#approval-${a.id}`,
        });
      });
      changed++;
    }
  }
  return changed;
}
