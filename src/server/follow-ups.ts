/**
 * Follow-ups and check-ins (SPEC.md §7.3).
 *
 * A manager sets a follow-up on a task for one assignee: one-off or recurring, in the
 * assignee's timezone. Each ask is a FollowUpRequest that moves Scheduled → Sent → Responded
 * | Missed (→ Responded late); any open one can be Cancelled. Asks that fall in the assignee's
 * leave, quiet hours or outside working time wait for the next working time (§14). A miss
 * notifies the requester; two misses in a row escalate one level up the requester's line.
 */
import type { FollowUp, Prisma, PrismaClient } from "@prisma/client";
import {
  ESCALATE_AFTER_MISSES,
  nextAskAt,
  nextFollowUpState,
  validateFollowUpReply,
} from "@/lib/domain/follow-up";
import { docFromText } from "@/lib/domain/rich-text";
import {
  addWorkingMinutes,
  inQuietHours,
  nextWorkingTime,
  type WorkSchedule,
} from "@/lib/domain/working-time";
import { recordEvent } from "./audit";
import { prisma } from "./db";
import { notify } from "./notifications/enqueue";
import type { CurrentUser } from "./session";
import { allowed, loadTaskContext } from "./task-context";

type Db = Prisma.TransactionClient | PrismaClient;

export type FollowUpResult<T = object> =
  ({ ok: true } & T) | { ok: false; error: string; code?: string };

export async function scheduleFor(
  db: Db,
  userId: string,
): Promise<WorkSchedule & { quiet: [number | null, number | null] }> {
  const [u, s] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { timezone: true } }),
    db.notificationSettings.findUnique({ where: { userId } }),
  ]);
  return {
    timeZone: u?.timezone ?? "UTC",
    days: s?.workDays ?? [1, 2, 3, 4, 5],
    startMin: s?.workStartMin ?? 540,
    endMin: s?.workEndMin ?? 1050,
    awayUntil: s?.awayUntil ?? null,
    quiet: [s?.quietStartMin ?? null, s?.quietEndMin ?? null],
  };
}

/** The first moment at or after `at` that is working time, not leave, not quiet hours. */
export function deferToWorkingTime(
  at: Date,
  s: WorkSchedule & { quiet: [number | null, number | null] },
): Date {
  let t = nextWorkingTime(at, s);
  for (let i = 0; i < 30 && inQuietHours(t, s.timeZone, s.quiet[0], s.quiet[1]); i++) {
    // Step past the quiet period, then back into working time.
    t = nextWorkingTime(new Date(t.getTime() + 15 * 60_000), s);
  }
  return t;
}

export interface FollowUpInput {
  assigneeId?: string;
  /** ISO instant for a one-off ask, or "now". */
  onceAt?: string | "now";
  recurTime?: string;
  recurDays?: number[];
  windowHours?: number;
  note?: string;
}

export async function createFollowUp(
  user: CurrentUser,
  taskId: string,
  input: FollowUpInput,
  now = new Date(),
): Promise<FollowUpResult<{ id: string; nextAt: string | null }>> {
  const t = await loadTaskContext(user, taskId);
  if (!t || t.deletedAt) return { ok: false, error: "This task doesn’t exist.", code: "NOT_FOUND" };
  if (!allowed(user, "task.manageFollowUps", t))
    return {
      ok: false,
      error: "Only managers can ask for updates on this task.",
      code: "FORBIDDEN",
    };
  if (t.status.category === "DONE" || t.status.category === "CANCELLED")
    return { ok: false, error: "This task is closed, so there is nothing to follow up." };
  const assigneeId = input.assigneeId ?? t.accountableAssigneeId ?? t.assignees[0]?.userId;
  if (!assigneeId || !t.assignees.some((a) => a.userId === assigneeId))
    return { ok: false, error: "Choose one of the task’s assignees." };
  if (assigneeId === user.id) return { ok: false, error: "You can’t follow up with yourself." };

  let onceAt: Date | null = null;
  let recurTimeMin: number | null = null;
  let recurDays: number[] = [];
  if (input.recurTime) {
    const m = /^(\d{2}):(\d{2})$/.exec(input.recurTime);
    recurDays = [
      ...new Set((input.recurDays ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)),
    ];
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59 || !recurDays.length)
      return { ok: false, error: "Choose a time and at least one day." };
    recurTimeMin = Number(m[1]) * 60 + Number(m[2]);
  } else {
    onceAt = input.onceAt === "now" || !input.onceAt ? now : new Date(input.onceAt);
    if (Number.isNaN(onceAt.getTime()) || onceAt.getTime() < now.getTime() - 60_000)
      return { ok: false, error: "Choose a time in the future, or “now”." };
  }
  const windowMin = Math.round((input.windowHours ?? 4) * 60);
  if (!(windowMin >= 15 && windowMin <= 5 * 8 * 60))
    return {
      ok: false,
      error: "The response window must be between 15 minutes and 40 working hours.",
    };

  const sched = await scheduleFor(prisma, assigneeId);
  const firstAsk = onceAt ?? nextAskAt({ recurTimeMin, recurDays, timeZone: sched.timeZone }, now);
  const f = await prisma.$transaction(async (tx) => {
    const created = await tx.followUp.create({
      data: {
        orgId: t.orgId,
        taskId: t.id,
        requesterId: user.id,
        assigneeId,
        onceAt,
        recurTimeMin,
        recurDays,
        windowMin,
        note: input.note?.trim().slice(0, 500) || null,
        nextAt: firstAsk ? deferToWorkingTime(firstAsk, sched) : null,
      },
    });
    await recordEvent(tx, {
      orgId: t.orgId,
      workspaceId: t.project.workspaceId,
      actorId: user.id,
      action: "follow_up.create",
      entityType: "follow_up",
      entityId: created.id,
      changes: { taskId: t.id, assigneeId, onceAt, recurTimeMin, recurDays, windowMin },
      source: "WEB",
    });
    return created;
  });
  // "Now" asks right away instead of waiting for the next worker tick.
  if (f.nextAt && f.nextAt <= now) await runFollowUps(now, prisma, f.id);
  const after = await prisma.followUp.findUniqueOrThrow({ where: { id: f.id } });
  return { ok: true, id: f.id, nextAt: after.nextAt?.toISOString() ?? null };
}

export async function cancelFollowUp(
  user: CurrentUser,
  followUpId: string,
): Promise<FollowUpResult> {
  const f = await prisma.followUp.findUnique({ where: { id: followUpId } });
  const t = f ? await loadTaskContext(user, f.taskId) : null;
  if (!f || !t) return { ok: false, error: "This follow-up doesn’t exist.", code: "NOT_FOUND" };
  if (f.requesterId !== user.id && !allowed(user, "task.manageFollowUps", t))
    return { ok: false, error: "Only managers can cancel follow-ups.", code: "FORBIDDEN" };
  await prisma.$transaction(async (tx) => {
    await cancelOpen(tx, { id: f.id });
    await recordEvent(tx, {
      orgId: f.orgId,
      workspaceId: t.project.workspaceId,
      actorId: user.id,
      action: "follow_up.cancel",
      entityType: "follow_up",
      entityId: f.id,
      changes: { taskId: t.id },
      source: "WEB",
    });
  });
  return { ok: true };
}

/** Cancel follow-ups (and their open asks) matching `where`. */
async function cancelOpen(tx: Prisma.TransactionClient, where: Prisma.FollowUpWhereInput) {
  const ids = (
    await tx.followUp.findMany({ where: { ...where, cancelledAt: null }, select: { id: true } })
  ).map((f) => f.id);
  if (!ids.length) return;
  await tx.followUp.updateMany({
    where: { id: { in: ids } },
    data: { cancelledAt: new Date(), nextAt: null },
  });
  await tx.followUpRequest.updateMany({
    where: { followUpId: { in: ids }, state: { in: ["SCHEDULED", "SENT", "MISSED"] } },
    data: { state: "CANCELLED" },
  });
}

/** §7.3: cancelled automatically when the task is done or cancelled. */
export async function cancelFollowUpsForTask(tx: Prisma.TransactionClient, taskId: string) {
  await cancelOpen(tx, { taskId });
}

/** §7.3 / §14: on reassignment, follow-ups move to the new accountable assignee. */
export async function moveFollowUps(
  tx: Prisma.TransactionClient,
  taskId: string,
  fromUserId: string,
  toUserId: string | null,
) {
  if (!toUserId) return;
  await tx.followUp.updateMany({
    where: { taskId, assigneeId: fromUserId, cancelledAt: null },
    data: { assigneeId: toUserId },
  });
  await tx.followUpRequest.updateMany({
    where: {
      followUp: { taskId },
      assigneeId: fromUserId,
      state: { in: ["SCHEDULED", "SENT", "MISSED"] },
    },
    data: { assigneeId: toUserId },
  });
}

export interface PendingAsk {
  id: string;
  taskId: string;
  taskKey: string;
  taskTitle: string;
  requester: string;
  note: string | null;
  state: "SENT" | "MISSED";
  respondBy: string | null;
}

/** Asks waiting on this person (shown as the mandatory follow-up popup). */
export async function pendingAsks(user: CurrentUser): Promise<PendingAsk[]> {
  const rows = await prisma.followUpRequest.findMany({
    where: { assigneeId: user.id, state: { in: ["SENT", "MISSED"] } },
    include: { followUp: true },
    orderBy: { sentAt: "asc" },
    take: 20,
  });
  const out: PendingAsk[] = [];
  for (const r of rows) {
    const t = await loadTaskContext(user, r.followUp.taskId);
    if (!t) continue;
    const req = await prisma.user.findUnique({
      where: { id: r.followUp.requesterId },
      select: { name: true },
    });
    out.push({
      id: r.id,
      taskId: t.id,
      taskKey: t.key,
      taskTitle: t.title,
      requester: req?.name ?? "Your manager",
      note: r.followUp.note,
      state: r.state as "SENT" | "MISSED",
      respondBy: r.respondBy?.toISOString() ?? null,
    });
  }
  return out;
}

export async function respondToFollowUp(
  user: CurrentUser,
  requestId: string,
  reply: { progress: unknown; notes: unknown; blockers?: unknown },
  now = new Date(),
): Promise<FollowUpResult> {
  const r = await prisma.followUpRequest.findUnique({
    where: { id: requestId },
    include: { followUp: true },
  });
  const t = r ? await loadTaskContext(user, r.followUp.taskId) : null;
  if (!r || !t || r.assigneeId !== user.id)
    return { ok: false, error: "This request doesn’t exist.", code: "NOT_FOUND" };
  const next = nextFollowUpState(r.state, "RESPOND");
  if (!next) return { ok: false, error: "This request is closed." };
  const v = validateFollowUpReply(reply);
  if (!v.ok) return { ok: false, error: v.error, code: "INVALID" };
  await prisma.$transaction(async (tx) => {
    await tx.followUpRequest.update({
      where: { id: r.id },
      data: {
        state: next,
        respondedAt: now,
        progress: v.progress,
        notes: v.notes,
        blockers: v.blockers,
      },
    });
    await tx.followUp.update({ where: { id: r.followUpId }, data: { consecutiveMisses: 0 } });
    // The answer is kept on the task as a comment everyone on it can read.
    const text = `Update: ${v.progress}% — ${v.notes}${v.blockers ? `\nBlockers: ${v.blockers}` : ""}`;
    const doc = docFromText(text)!;
    await tx.comment.create({
      data: {
        orgId: t.orgId,
        taskId: t.id,
        authorId: user.id,
        body: doc as unknown as Prisma.InputJsonValue,
        bodyText: text,
      },
    });
    await recordEvent(tx, {
      orgId: t.orgId,
      workspaceId: t.project.workspaceId,
      actorId: user.id,
      action: "follow_up.respond",
      entityType: "follow_up_request",
      entityId: r.id,
      changes: { state: next, progress: v.progress, late: next === "RESPONDED_LATE" },
      source: "WEB",
    });
    await notify(tx, {
      orgId: t.orgId,
      kind: "follow_up_answered",
      actorId: user.id,
      recipients: [r.followUp.requesterId],
      workspaceId: t.project.workspaceId,
      taskId: t.id,
      followUpRequestId: r.id,
      title: `${user.name} answered your follow-up on ${t.key}${next === "RESPONDED_LATE" ? " (late)" : ""}`,
      body: `${v.progress}% — ${v.notes}`,
      url: `/tasks/${t.id}`,
    });
  });
  return { ok: true };
}

/**
 * Worker job, every minute. Sends asks that are due (or defers them to working time), and
 * marks unanswered asks as missed when their response window closes.
 */
export async function runFollowUps(
  now = new Date(),
  db: PrismaClient = prisma,
  onlyId?: string,
): Promise<number> {
  let n = 0;
  const due = await db.followUp.findMany({
    where: { cancelledAt: null, nextAt: { lte: now }, ...(onlyId ? { id: onlyId } : {}) },
    include: { task: { include: { status: true, project: true } } },
    take: 200,
  });
  for (const f of due) {
    if (["DONE", "CANCELLED"].includes(f.task.status.category) || f.task.deletedAt) {
      await db.$transaction((tx) => cancelOpen(tx, { id: f.id }));
      continue;
    }
    const sched = await scheduleFor(db, f.assigneeId);
    const when = deferToWorkingTime(now, sched);
    if (when.getTime() > now.getTime() + 30_000) {
      await db.followUp.update({ where: { id: f.id }, data: { nextAt: when } });
      continue;
    }
    await sendAsk(db, f, now, sched);
    n++;
  }

  const lapsed = await db.followUpRequest.findMany({
    where: { state: "SENT", respondBy: { lte: now } },
    include: { followUp: { include: { task: { include: { project: true } } } } },
    take: 200,
  });
  for (const r of lapsed) {
    await markMissed(db, r, now);
    n++;
  }
  return n;
}

async function sendAsk(
  db: PrismaClient,
  f: FollowUp & {
    task: {
      id: string;
      orgId: string;
      title: string;
      number: number;
      project: { key: string; workspaceId: string };
    };
  },
  now: Date,
  sched: WorkSchedule,
) {
  const key = `${f.task.project.key}-${f.task.number}`;
  const requester = await db.user.findUnique({
    where: { id: f.requesterId },
    select: { name: true },
  });
  const next = nextAskAt(
    {
      onceAt: f.onceAt,
      recurTimeMin: f.recurTimeMin,
      recurDays: f.recurDays,
      timeZone: sched.timeZone,
    },
    now,
  );
  await db.$transaction(async (tx) => {
    // An earlier ask still open is superseded by the new one.
    await tx.followUpRequest.updateMany({
      where: { followUpId: f.id, state: "SCHEDULED" },
      data: { state: "CANCELLED" },
    });
    const req = await tx.followUpRequest.create({
      data: {
        orgId: f.orgId,
        followUpId: f.id,
        assigneeId: f.assigneeId,
        state: nextFollowUpState("SCHEDULED", "SEND")!,
        dueAt: f.nextAt ?? now,
        sentAt: now,
        respondBy: addWorkingMinutes(now, f.windowMin, sched),
      },
    });
    await tx.followUp.update({ where: { id: f.id }, data: { nextAt: next } });
    await recordEvent(tx, {
      orgId: f.orgId,
      workspaceId: f.task.project.workspaceId,
      action: "follow_up.send",
      entityType: "follow_up_request",
      entityId: req.id,
      changes: { followUpId: f.id, assigneeId: f.assigneeId, respondBy: req.respondBy },
      source: "SYSTEM",
    });
    await notify(tx, {
      orgId: f.orgId,
      kind: "follow_up_due",
      recipients: [f.assigneeId],
      workspaceId: f.task.project.workspaceId,
      taskId: f.task.id,
      followUpRequestId: req.id,
      title: `${requester?.name ?? "Your manager"} asked for an update`,
      body: `${key} ${f.task.title}`,
      url: `/tasks/${f.task.id}`,
    });
  });
}

async function markMissed(
  db: PrismaClient,
  r: {
    id: string;
    orgId: string;
    followUpId: string;
    assigneeId: string;
    followUp: FollowUp & {
      task: {
        id: string;
        title: string;
        number: number;
        project: { key: string; workspaceId: string };
      };
    };
  },
  now: Date,
) {
  const f = r.followUp;
  const key = `${f.task.project.key}-${f.task.number}`;
  const misses = f.consecutiveMisses + 1;
  const assignee = await db.user.findUnique({
    where: { id: r.assigneeId },
    select: { name: true },
  });
  // §7.3: two misses in a row go one level up the requester's reporting line.
  const escalateTo =
    misses % ESCALATE_AFTER_MISSES === 0
      ? ((
          await db.user.findUnique({
            where: { id: f.requesterId },
            select: { reportingManagerId: true },
          })
        )?.reportingManagerId ?? null)
      : null;
  await db.$transaction(async (tx) => {
    const moved = await tx.followUpRequest.updateMany({
      where: { id: r.id, state: "SENT" },
      data: { state: nextFollowUpState("SENT", "MISS")!, escalatedToId: escalateTo },
    });
    if (moved.count !== 1) return;
    await tx.followUp.update({ where: { id: f.id }, data: { consecutiveMisses: misses } });
    await recordEvent(tx, {
      orgId: r.orgId,
      workspaceId: f.task.project.workspaceId,
      action: "follow_up.missed",
      entityType: "follow_up_request",
      entityId: r.id,
      changes: { consecutiveMisses: misses, escalatedTo: escalateTo },
      source: "SYSTEM",
    });
    const base = {
      orgId: r.orgId,
      kind: "follow_up_missed" as const,
      workspaceId: f.task.project.workspaceId,
      taskId: f.task.id,
      followUpRequestId: r.id,
      url: `/tasks/${f.task.id}`,
      body: `${key} ${f.task.title}`,
    };
    await notify(tx, {
      ...base,
      recipients: [f.requesterId],
      title: `${assignee?.name ?? "The assignee"} missed your follow-up`,
    });
    if (escalateTo)
      await notify(tx, {
        ...base,
        recipients: [escalateTo],
        title: `Escalated: ${assignee?.name ?? "The assignee"} missed ${misses} follow-ups in a row`,
      });
  });
  void now;
}

export interface FollowUpView {
  id: string;
  assignee: string;
  requester: string;
  schedule: string;
  nextAt: string | null;
  lastState: string | null;
  canCancel: boolean;
}

export async function listFollowUps(
  user: CurrentUser,
  taskId: string,
): Promise<{ items: FollowUpView[]; canCreate: boolean } | null> {
  const t = await loadTaskContext(user, taskId);
  if (!t) return null;
  const canManage = allowed(user, "task.manageFollowUps", t);
  const rows = await prisma.followUp.findMany({
    where: {
      taskId: t.id,
      cancelledAt: null,
      // Assignees see follow-ups addressed to them; managers see all.
      ...(canManage ? {} : { assigneeId: user.id }),
    },
    include: { requests: { orderBy: { createdAt: "desc" }, take: 1 } },
    orderBy: { createdAt: "asc" },
  });
  const names = new Map(
    (
      await prisma.user.findMany({
        where: { id: { in: rows.flatMap((r) => [r.assigneeId, r.requesterId]) } },
        select: { id: true, name: true },
      })
    ).map((u) => [u.id, u.name]),
  );
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    canCreate: canManage,
    items: rows.map((f) => ({
      id: f.id,
      assignee: names.get(f.assigneeId) ?? "—",
      requester: names.get(f.requesterId) ?? "—",
      schedule:
        f.recurTimeMin != null
          ? `${f.recurDays.length === 5 && [1, 2, 3, 4, 5].every((d) => f.recurDays.includes(d)) ? "Every working day" : f.recurDays.map((d) => DAYS[d]).join(", ")} at ${String(Math.floor(f.recurTimeMin / 60)).padStart(2, "0")}:${String(f.recurTimeMin % 60).padStart(2, "0")}`
          : "Once",
      nextAt: f.nextAt?.toISOString() ?? null,
      lastState: f.requests[0]?.state ?? null,
      canCancel: canManage || f.requesterId === user.id,
    })),
  };
}
