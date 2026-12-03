/**
 * Manual time entries and corrections (SPEC.md §5.6). People log their own time; Workspace
 * Managers, Admins and reporting managers correct other people's entries with a reason. Every
 * change is audited. Entries lock X days after their date (per workspace) and once their week's
 * timesheet is submitted; only a correction can change them after that.
 */

import {
  isLocked,
  overlaps,
  placeDuration,
  projectedFinish,
  validateManual,
  weekStartOf,
} from "@/lib/domain/time-entries";
import { localDate } from "@/lib/domain/timer";
import { atLocal } from "@/lib/domain/working-time";
import { requestApproval } from "../approvals";
import { updateTask } from "../tasks/service";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import { scheduleFor } from "../follow-ups";
import type { CurrentUser } from "../session";
import { allowed, loadTaskContext } from "../task-context";
import { checkEstimate } from "./timers";
import { trackingForTask } from "./tracking";

const MIN = 60_000;

export type EntryResult<T = object> =
  | ({ ok: true } & T)
  | { ok: false; error: string; code?: "NOT_FOUND" | "FORBIDDEN" | "INVALID" | "CONFLICT" };

const refuse = (error: string, code?: "NOT_FOUND" | "FORBIDDEN" | "INVALID" | "CONFLICT") =>
  ({ ok: false, error, code }) as const;

const hhmm = (d: Date, tz: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d);

function isOverlapError(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  return /23P01|time_entries_no_overlap|exclusion constraint/i.test(msg);
}

/** Counted entries of one person on a local date (for placement and overlap checks). */
async function busyOn(userId: string, date: string, tz: string, exceptId?: string) {
  const from = atLocal(date, 0, tz);
  const to = new Date(from.getTime() + 26 * 3_600_000);
  const rows = await prisma.timeEntry.findMany({
    where: {
      userId,
      deletedAt: null,
      state: { not: "REJECTED" },
      startedAt: { lt: to },
      OR: [{ endedAt: null }, { endedAt: { gt: new Date(from.getTime() - 2 * 3_600_000) } }],
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { startedAt: true, endedAt: true },
  });
  return rows.map((r) => ({ start: r.startedAt, end: r.endedAt ?? new Date() }));
}

/** Is the week containing this instant in a submitted or approved timesheet? */
async function weekSubmitted(userId: string, at: Date, tz: string) {
  const sheet = await prisma.timesheet.findUnique({
    where: { userId_weekStart: { userId, weekStart: weekStartOf(at, tz) } },
    select: { state: true },
  });
  return sheet?.state === "SUBMITTED" || sheet?.state === "APPROVED";
}

export interface ManualEntryInput {
  date: unknown;
  start?: unknown;
  end?: unknown;
  durationMin?: unknown;
  note?: unknown;
}

/** Log time by hand on a task: a start and end, or a duration placed in a free slot. */
export async function addManualEntry(
  user: CurrentUser,
  taskId: string,
  input: ManualEntryInput,
  now = new Date(),
): Promise<EntryResult<{ id: string; pending: boolean; minutes: number }>> {
  const t = await loadTaskContext(user, taskId);
  if (!t) return refuse("This task doesn’t exist or you can’t see it.", "NOT_FOUND");
  if (!allowed(user, "task.trackTime", t))
    return refuse("You can’t log time on this task.", "FORBIDDEN");
  if (!(await trackingForTask(prisma, t.id)))
    return refuse("Time tracking is off for this task.", "INVALID");
  const tz = user.timezone || "UTC";
  const v = validateManual(input, tz, now);
  if (!v.ok) return refuse(v.error, "INVALID");

  const busy = await busyOn(user.id, v.date, tz);
  let span: { start: Date; end: Date } | null;
  if (v.start && v.end) {
    span = { start: v.start, end: v.end };
    const clash = busy.find((b) => overlaps(span!, b));
    if (clash)
      return refuse(
        `This overlaps time you already logged (${hhmm(clash.start, tz)}–${hhmm(clash.end, tz)}).`,
        "CONFLICT",
      );
  } else {
    const sched = await scheduleFor(prisma, user.id);
    span = placeDuration(v.date, v.durationMin, busy, tz, sched.startMin, now);
    if (!span)
      return refuse("There’s no free time left on that day for this duration.", "CONFLICT");
  }
  const ws = t.project.workspace;
  if (isLocked(span.start, tz, ws.manualLockDays, now))
    return refuse(
      `Time older than ${ws.manualLockDays} days is locked. Ask a manager to add it.`,
      "FORBIDDEN",
    );
  if (await weekSubmitted(user.id, span.start, tz))
    return refuse("That week’s timesheet is already submitted.", "FORBIDDEN");

  const pending = ws.manualApproval && !(user.actor.memberships.get(ws.id) === "MANAGER");
  try {
    const id = await prisma.$transaction(async (tx) => {
      const e = await tx.timeEntry.create({
        data: {
          orgId: user.orgId,
          userId: user.id,
          taskId: t.id,
          startedAt: span!.start,
          endedAt: span!.end,
          source: "MANUAL",
          timezone: tz,
          note: v.note,
          state: pending ? "PENDING" : "APPROVED",
          createdById: user.id,
        },
      });
      if (pending) {
        const a = await requestApproval(tx, {
          orgId: user.orgId,
          workspaceId: ws.id,
          taskId: t.id,
          requesterId: user.id,
          kind: "MANUAL_TIME",
          exclude: [user.id],
          payload: {
            entryId: e.id,
            date: v.date,
            from: hhmm(span!.start, tz),
            to: hhmm(span!.end, tz),
            minutes: v.durationMin,
          },
          note: v.note,
          title: `${user.name} logged ${v.durationMin} min by hand`,
          taskKey: t.key,
        });
        await tx.timeEntry.update({ where: { id: e.id }, data: { approvalId: a.id } });
      }
      await recordEvent(tx, {
        orgId: user.orgId,
        workspaceId: ws.id,
        actorId: user.id,
        action: "time.manual_add",
        entityType: "time_entry",
        entityId: e.id,
        changes: {
          taskId: t.id,
          start: span!.start.toISOString(),
          end: span!.end.toISOString(),
          pending,
        },
        source: "WEB",
        notify: [user.id],
      });
      if (!pending) await checkEstimate(tx, t.id, now);
      return e.id;
    });
    return { ok: true, id, pending, minutes: v.durationMin };
  } catch (e) {
    if (isOverlapError(e)) return refuse("This overlaps time you already logged.", "CONFLICT");
    throw e;
  }
}

/** Who may change an entry, and whether it's the owner (locks apply) or a correction. */
async function entryAccess(user: CurrentUser, entryId: string) {
  const e = await prisma.timeEntry.findUnique({ where: { id: entryId } });
  if (!e || e.orgId !== user.orgId || e.deletedAt) return null;
  const t = await loadTaskContext(user, e.taskId);
  if (!t) return null;
  const own = e.userId === user.id;
  const corrector = !own && allowed(user, "task.correctTime", t);
  return { e, t, own, corrector };
}

export interface EntryEdit {
  date?: unknown;
  start?: unknown;
  end?: unknown;
  note?: unknown;
  /** Required for a correction of someone else's entry. */
  reason?: unknown;
}

export async function editEntry(
  user: CurrentUser,
  entryId: string,
  edit: EntryEdit,
  now = new Date(),
): Promise<EntryResult> {
  const a = await entryAccess(user, entryId);
  if (!a) return refuse("This entry doesn’t exist.", "NOT_FOUND");
  const { e, t, own, corrector } = a;
  if (!own && !corrector) return refuse("You can’t change this entry.", "FORBIDDEN");
  if (!e.endedAt) return refuse("Stop the timer before editing this entry.", "INVALID");
  const reason = typeof edit.reason === "string" ? edit.reason.trim().slice(0, 500) : "";
  if (corrector && !reason) return refuse("Give a reason for the correction.", "INVALID");
  const tz = e.timezone;
  if (own) {
    if (isLocked(e.startedAt, tz, t.project.workspace.manualLockDays, now))
      return refuse("This entry is locked. Ask a manager to correct it.", "FORBIDDEN");
    if (await weekSubmitted(e.userId, e.startedAt, tz))
      return refuse("That week’s timesheet is already submitted.", "FORBIDDEN");
  }
  let start = e.startedAt;
  let end = e.endedAt;
  if (edit.start !== undefined || edit.end !== undefined || edit.date !== undefined) {
    const v = validateManual(
      {
        date: edit.date ?? localDate(e.startedAt, tz),
        start: edit.start ?? hhmm(e.startedAt, tz),
        end: edit.end ?? hhmm(e.endedAt, tz),
      },
      tz,
      now,
    );
    if (!v.ok) return refuse(v.error, "INVALID");
    start = v.start!;
    end = v.end!;
    if (own && (await weekSubmitted(e.userId, start, tz)))
      return refuse("That week’s timesheet is already submitted.", "FORBIDDEN");
    const clash = (await busyOn(e.userId, v.date, tz, e.id)).find((b) =>
      overlaps({ start, end }, b),
    );
    if (clash) return refuse("This overlaps other time logged that day.", "CONFLICT");
  }
  const note =
    edit.note === undefined
      ? e.note
      : typeof edit.note === "string" && edit.note.trim()
        ? edit.note.trim().slice(0, 500)
        : null;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.timeEntry.update({
        where: { id: e.id },
        data: { startedAt: start, endedAt: end, note },
      });
      await recordEvent(tx, {
        orgId: e.orgId,
        workspaceId: t.project.workspaceId,
        actorId: user.id,
        action: corrector ? "time.correction" : "time.edit",
        entityType: "time_entry",
        entityId: e.id,
        changes: {
          taskId: e.taskId,
          userId: e.userId,
          from: { start: e.startedAt.toISOString(), end: e.endedAt!.toISOString(), note: e.note },
          to: { start: start.toISOString(), end: end.toISOString(), note },
          reason: reason || null,
        },
        source: "WEB",
        notify: [e.userId, user.id],
      });
      await checkEstimate(tx, e.taskId, now);
    });
  } catch (err) {
    if (isOverlapError(err)) return refuse("This overlaps other time logged that day.", "CONFLICT");
    throw err;
  }
  return { ok: true };
}

export async function deleteEntry(
  user: CurrentUser,
  entryId: string,
  reasonIn?: unknown,
  now = new Date(),
): Promise<EntryResult> {
  const a = await entryAccess(user, entryId);
  if (!a) return refuse("This entry doesn’t exist.", "NOT_FOUND");
  const { e, t, own, corrector } = a;
  if (!own && !corrector) return refuse("You can’t remove this entry.", "FORBIDDEN");
  if (!e.endedAt) return refuse("Stop the timer before removing this entry.", "INVALID");
  const reason = typeof reasonIn === "string" ? reasonIn.trim().slice(0, 500) : "";
  if (corrector && !reason) return refuse("Give a reason for the correction.", "INVALID");
  if (own) {
    if (isLocked(e.startedAt, e.timezone, t.project.workspace.manualLockDays, now))
      return refuse("This entry is locked. Ask a manager to correct it.", "FORBIDDEN");
    if (await weekSubmitted(e.userId, e.startedAt, e.timezone))
      return refuse("That week’s timesheet is already submitted.", "FORBIDDEN");
  }
  await prisma.$transaction(async (tx) => {
    await tx.timeEntry.update({ where: { id: e.id }, data: { deletedAt: now } });
    if (e.approvalId)
      await tx.approval.updateMany({
        where: { id: e.approvalId, state: "PENDING" },
        data: { state: "CANCELLED", decidedAt: now },
      });
    await recordEvent(tx, {
      orgId: e.orgId,
      workspaceId: t.project.workspaceId,
      actorId: user.id,
      action: corrector ? "time.correction" : "time.delete",
      entityType: "time_entry",
      entityId: e.id,
      changes: {
        taskId: e.taskId,
        userId: e.userId,
        removed: { start: e.startedAt.toISOString(), end: e.endedAt!.toISOString() },
        reason: reason || null,
      },
      source: "WEB",
      notify: [e.userId, user.id],
    });
  });
  return { ok: true };
}

export interface TaskTimeView {
  trackingOn: boolean;
  estimateMin: number | null;
  baselineMin: number | null;
  estimateLocked: boolean;
  loggedMs: number;
  overrunReason: string | null;
  entries: {
    id: string;
    person: string;
    userId: string;
    start: string;
    end: string | null;
    minutes: number;
    source: "TIMER" | "MANUAL";
    state: "APPROVED" | "PENDING" | "REJECTED";
    note: string | null;
    canEdit: boolean;
    needsReason: boolean;
  }[];
  history: { at: string; fromMin: number | null; toMin: number | null; by: string }[];
  /** Assignee's projected finish in working time, ISO, or null. */
  projectedFinish: string | null;
  canTrack: boolean;
  canCorrect: boolean;
  canLockEstimate: boolean;
}

/** The time panel of a task: estimate, logged time, entries, estimate history. */
export async function taskTime(
  user: CurrentUser,
  taskId: string,
  now = new Date(),
): Promise<TaskTimeView | null> {
  const t = await loadTaskContext(user, taskId);
  if (!t) return null;
  const [rows, changes, trackingOn] = await Promise.all([
    prisma.timeEntry.findMany({
      where: { taskId, deletedAt: null },
      orderBy: { startedAt: "desc" },
      take: 200,
      include: { user: { select: { name: true } } },
    }),
    prisma.estimateChange.findMany({ where: { taskId }, orderBy: { createdAt: "desc" }, take: 50 }),
    trackingForTask(prisma, taskId),
  ]);
  const actorNames = new Map(
    (
      await prisma.user.findMany({
        where: { id: { in: changes.map((c) => c.actorId).filter((x): x is string => !!x) } },
        select: { id: true, name: true },
      })
    ).map((u) => [u.id, u.name]),
  );
  const canCorrect = allowed(user, "task.correctTime", t);
  const lockDays = t.project.workspace.manualLockDays;
  const loggedMs = rows
    .filter((r) => r.state !== "REJECTED")
    .reduce((s, r) => s + Math.max(0, (r.endedAt ?? now).getTime() - r.startedAt.getTime()), 0);

  const projected = await projectFinish(t, loggedMs, now);

  return {
    trackingOn,
    estimateMin: t.estimateCurrentMin,
    baselineMin: t.estimateBaselineMin,
    estimateLocked: t.estimateLocked,
    loggedMs,
    overrunReason: t.overrunReason,
    entries: rows.map((r) => {
      const own = r.userId === user.id;
      const ownEditable = own && !!r.endedAt && !isLocked(r.startedAt, r.timezone, lockDays, now);
      return {
        id: r.id,
        person: r.user.name,
        userId: r.userId,
        start: r.startedAt.toISOString(),
        end: r.endedAt?.toISOString() ?? null,
        minutes: Math.round(((r.endedAt ?? now).getTime() - r.startedAt.getTime()) / MIN),
        source: r.source === "MANUAL" ? "MANUAL" : "TIMER",
        state: r.state,
        note: r.note,
        canEdit: !!r.endedAt && (ownEditable || (!own && canCorrect)),
        needsReason: !own,
      };
    }),
    history: changes.map((c) => ({
      at: c.createdAt.toISOString(),
      fromMin: c.fromMin,
      toMin: c.toMin,
      by: (c.actorId && actorNames.get(c.actorId)) || "Former member",
    })),
    projectedFinish: projected,
    canTrack: trackingOn && allowed(user, "task.trackTime", t),
    canCorrect,
    canLockEstimate: user.actor.memberships.get(t.project.workspaceId) === "MANAGER",
  };
}

/** §5.5: the reason asked for right after a timer takes a task over its estimate. */
export async function setOverrunReason(
  user: CurrentUser,
  taskId: string,
  reasonIn: unknown,
): Promise<EntryResult> {
  const reason = typeof reasonIn === "string" ? reasonIn.trim().slice(0, 1000) : "";
  if (!reason) return refuse("Say why it’s taking longer.", "INVALID");
  const t = await loadTaskContext(user, taskId);
  if (!t) return refuse("This task doesn’t exist or you can’t see it.", "NOT_FOUND");
  const r = await updateTask(user, t.id, t.version, { overrunReason: reason });
  return r.ok ? { ok: true } : refuse(r.error, "CONFLICT");
}

/**
 * §5.5: when the remaining estimate runs out, at the accountable assignee's working hours,
 * skipping holidays and leave. Null without an estimate, an assignee or time remaining.
 */
export async function projectFinish(
  t: { orgId: string; estimateCurrentMin: number | null; accountableAssigneeId: string | null },
  loggedMs: number,
  now = new Date(),
): Promise<string | null> {
  if (!t.estimateCurrentMin || !t.accountableAssigneeId) return null;
  const remainingMin = Math.ceil((t.estimateCurrentMin * MIN - loggedMs) / MIN);
  if (remainingMin <= 0) return null;
  const [sched, holidays] = await Promise.all([
    scheduleFor(prisma, t.accountableAssigneeId),
    prisma.holiday.findMany({ where: { orgId: t.orgId }, select: { date: true } }),
  ]);
  return (
    projectedFinish(remainingMin, now, {
      ...sched,
      holidays: new Set(holidays.map((h) => h.date)),
    })?.toISOString() ?? null
  );
}
