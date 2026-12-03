/**
 * Weekly timesheets (SPEC.md §5.6, §2.3). A person sees their own; their reporting manager and
 * Admins see theirs too. Tasks the viewer can't see appear as one "Restricted work" line with
 * duration only. When the organisation turns the flow on, people submit a week, and their
 * reporting manager (else an Admin) approves or declines it; a submitted week is locked.
 */
import type { TimesheetState } from "@prisma/client";
import {
  summarizeWeek,
  weekBounds,
  weekDates,
  weekStartOf,
  type SheetEntry,
  type SheetRow,
} from "@/lib/domain/time-entries";
import { addDays } from "@/lib/domain/working-time";
import { taskWhere } from "../access";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import { scheduleFor } from "../follow-ups";
import { notify } from "../notifications/enqueue";
import type { CurrentUser } from "../session";

const isAdmin = (u: CurrentUser) => u.orgRole === "ADMIN" || u.orgRole === "SUPER_ADMIN";
const WEEK = /^\d{4}-\d{2}-\d{2}$/;

export type SheetResult<T = object> =
  | ({ ok: true } & T)
  | { ok: false; error: string; code?: "NOT_FOUND" | "FORBIDDEN" | "INVALID" | "CONFLICT" };

/** People whose timesheets this viewer may open: themselves, direct reports, everyone for Admins. */
export async function sheetPeople(viewer: CurrentUser) {
  const rows = await prisma.user.findMany({
    where: {
      orgId: viewer.orgId,
      deactivatedAt: null,
      ...(isAdmin(viewer) ? {} : { OR: [{ id: viewer.id }, { reportingManagerId: viewer.id }] }),
    },
    select: { id: true, name: true, timezone: true, reportingManagerId: true },
    orderBy: { name: "asc" },
  });
  return rows;
}

async function canView(viewer: CurrentUser, userId: string) {
  if (userId === viewer.id) return true;
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { orgId: true, reportingManagerId: true },
  });
  if (!u || u.orgId !== viewer.orgId) return false;
  return isAdmin(viewer) || u.reportingManagerId === viewer.id;
}

export interface WeekView {
  person: { id: string; name: string; timezone: string };
  weekStart: string;
  dates: string[];
  rows: SheetRow[];
  perDay: Record<string, number>;
  total: number;
  /** Minutes still waiting for approval (manual entries). */
  pendingMin: number;
  /** Working minutes in the person's schedule this week, holidays excluded. */
  scheduledMin: number;
  /** Today in the person's timezone, if it falls in this week. */
  today: string | null;
  approvalOn: boolean;
  sheet: {
    id: string;
    state: TimesheetState;
    submittedAt: string;
    decidedBy: string | null;
    comment: string | null;
  } | null;
  canSubmit: boolean;
  canDecide: boolean;
  people: { id: string; name: string }[];
}

/** One person's week, as this viewer may see it. */
export async function getWeek(
  viewer: CurrentUser,
  userId: string | null,
  weekStartIn: string | null,
  now = new Date(),
): Promise<SheetResult<{ week: WeekView }>> {
  const id = userId ?? viewer.id;
  if (!(await canView(viewer, id)))
    return { ok: false, error: "You can’t see this person’s timesheet.", code: "FORBIDDEN" };
  const person = await prisma.user.findUniqueOrThrow({
    where: { id },
    select: { id: true, name: true, timezone: true, reportingManagerId: true },
  });
  const tz = person.timezone || "UTC";
  const weekStart =
    weekStartIn && WEEK.test(weekStartIn)
      ? weekStartOf(new Date(`${weekStartIn}T12:00:00Z`), "UTC")
      : weekStartOf(now, tz);
  const { start, end } = weekBounds(weekStart, tz);
  // Entries touching the week (a segment from Sunday night still counts its Monday part).
  const entries = await prisma.timeEntry.findMany({
    where: {
      userId: id,
      deletedAt: null,
      state: { not: "REJECTED" },
      startedAt: { lt: end },
      OR: [{ endedAt: null }, { endedAt: { gt: start } }],
    },
    include: {
      task: { select: { id: true, number: true, title: true, project: { select: { key: true } } } },
    },
    orderBy: { startedAt: "asc" },
  });
  // Access to the task's project decides visibility; a trashed task's time still shows by name.
  const visible = new Set(
    (
      await prisma.task.findMany({
        where: {
          ...taskWhere(viewer.actor),
          deletedAt: undefined,
          id: { in: [...new Set(entries.map((e) => e.taskId))] },
        },
        select: { id: true },
      })
    ).map((t) => t.id),
  );
  const sheetEntries: SheetEntry[] = entries.map((e) => ({
    start: e.startedAt < start ? start : e.startedAt,
    end: e.endedAt && e.endedAt > end ? end : e.endedAt,
    timeZone: e.timezone,
    taskId: e.taskId,
    taskKey: `${e.task.project.key}-${e.task.number}`,
    taskTitle: e.task.title,
    hidden: !visible.has(e.taskId),
    pending: e.state === "PENDING",
  }));
  const sum = summarizeWeek(sheetEntries, weekStart, now > end ? end : now);
  const pendingMin = Math.round(
    entries
      .filter((e) => e.state === "PENDING")
      .reduce((s, e) => s + ((e.endedAt ?? now).getTime() - e.startedAt.getTime()), 0) / 60_000,
  );
  const [org, sheet, people] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: viewer.orgId },
      select: { timesheetApproval: true },
    }),
    prisma.timesheet.findUnique({ where: { userId_weekStart: { userId: id, weekStart } } }),
    sheetPeople(viewer),
  ]);
  const decider = sheet?.decidedById
    ? await prisma.user.findUnique({ where: { id: sheet.decidedById }, select: { name: true } })
    : null;
  const approvalOn = !!org?.timesheetApproval;
  const [sched, holidays] = await Promise.all([
    scheduleFor(prisma, id),
    prisma.holiday.findMany({ where: { orgId: viewer.orgId }, select: { date: true } }),
  ]);
  const off = new Set(holidays.map((x) => x.date));
  const dates = weekDates(weekStart);
  const scheduledMin = dates
    .filter((d) => sched.days.includes(new Date(`${d}T12:00:00Z`).getUTCDay()) && !off.has(d))
    .reduce((m) => m + Math.max(0, sched.endMin - sched.startMin), 0);
  const todayLocal = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(now);
  return {
    ok: true,
    week: {
      person: { id: person.id, name: person.name, timezone: tz },
      weekStart,
      dates,
      ...sum,
      pendingMin,
      scheduledMin,
      today: dates.includes(todayLocal) ? todayLocal : null,
      approvalOn,
      sheet: sheet
        ? {
            id: sheet.id,
            state: sheet.state,
            submittedAt: sheet.submittedAt.toISOString(),
            decidedBy: decider?.name ?? null,
            comment: sheet.comment,
          }
        : null,
      canSubmit:
        approvalOn &&
        id === viewer.id &&
        (!sheet || sheet.state === "REJECTED") &&
        // A week can be submitted from its last day on.
        addDays(weekStart, 6) <= new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(now),
      canDecide:
        approvalOn &&
        !!sheet &&
        sheet.state === "SUBMITTED" &&
        id !== viewer.id &&
        sheet.approverIds.includes(viewer.id),
      people: people.map((p) => ({ id: p.id, name: p.name })),
    },
  };
}

async function approversFor(user: {
  id: string;
  orgId: string;
  reportingManagerId: string | null;
}) {
  if (user.reportingManagerId) {
    const m = await prisma.user.findFirst({
      where: { id: user.reportingManagerId, deactivatedAt: null },
      select: { id: true },
    });
    if (m) return [m.id];
  }
  const admins = await prisma.user.findMany({
    where: {
      orgId: user.orgId,
      deactivatedAt: null,
      orgRole: { in: ["ADMIN", "SUPER_ADMIN"] },
      id: { not: user.id },
    },
    select: { id: true },
  });
  return admins.map((a) => a.id);
}

export async function submitWeek(
  user: CurrentUser,
  weekStart: string,
  now = new Date(),
): Promise<SheetResult> {
  const r = await getWeek(user, user.id, weekStart, now);
  if (!r.ok) return r;
  const w = r.week;
  if (!w.approvalOn)
    return { ok: false, error: "Timesheet approval isn’t turned on.", code: "INVALID" };
  if (!w.canSubmit)
    return {
      ok: false,
      error:
        w.sheet && w.sheet.state !== "REJECTED"
          ? "This week is already submitted."
          : "A week can be submitted from its last day.",
      code: "CONFLICT",
    };
  if (await prisma.timer.count({ where: { userId: user.id, state: "RUNNING" } }))
    return { ok: false, error: "Stop your running timer before submitting.", code: "CONFLICT" };
  const me = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { id: true, orgId: true, reportingManagerId: true },
  });
  const approverIds = await approversFor(me);
  await prisma.$transaction(async (tx) => {
    const s = await tx.timesheet.upsert({
      where: { userId_weekStart: { userId: user.id, weekStart: w.weekStart } },
      create: {
        orgId: user.orgId,
        userId: user.id,
        weekStart: w.weekStart,
        state: "SUBMITTED",
        approverIds,
        totalMin: w.total,
      },
      update: {
        state: "SUBMITTED",
        approverIds,
        totalMin: w.total,
        submittedAt: now,
        decidedAt: null,
        decidedById: null,
        comment: null,
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "timesheet.submit",
      entityType: "timesheet",
      entityId: s.id,
      changes: { weekStart: w.weekStart, totalMin: w.total, approverIds },
      source: "WEB",
      notify: [user.id, ...approverIds],
    });
    await notify(tx, {
      orgId: user.orgId,
      kind: "approval_requested",
      actorId: user.id,
      recipients: approverIds,
      title: `Approval needed: ${user.name}’s timesheet`,
      body: `Week of ${w.weekStart}`,
      url: `/timesheet?user=${user.id}&week=${w.weekStart}`,
      noRecheck: true,
    });
  });
  return { ok: true };
}

export async function decideWeek(
  user: CurrentUser,
  timesheetId: string,
  approve: boolean,
  commentIn: string | null,
  now = new Date(),
): Promise<SheetResult> {
  const s = await prisma.timesheet.findUnique({ where: { id: timesheetId } });
  if (!s || s.orgId !== user.orgId)
    return { ok: false, error: "This timesheet doesn’t exist.", code: "NOT_FOUND" };
  if (s.userId === user.id)
    return { ok: false, error: "Nobody approves their own timesheet.", code: "FORBIDDEN" };
  if (!s.approverIds.includes(user.id))
    return { ok: false, error: "This timesheet is waiting on someone else.", code: "FORBIDDEN" };
  const comment = commentIn?.trim().slice(0, 2000) || null;
  if (!approve && !comment)
    return { ok: false, error: "Say what needs to change.", code: "INVALID" };
  const done = await prisma.$transaction(async (tx) => {
    const n = await tx.timesheet.updateMany({
      where: { id: s.id, state: "SUBMITTED" },
      data: {
        state: approve ? "APPROVED" : "REJECTED",
        decidedById: user.id,
        decidedAt: now,
        comment,
      },
    });
    if (n.count !== 1) return false;
    await recordEvent(tx, {
      orgId: s.orgId,
      actorId: user.id,
      action: approve ? "timesheet.approve" : "timesheet.reject",
      entityType: "timesheet",
      entityId: s.id,
      changes: { userId: s.userId, weekStart: s.weekStart, comment },
      source: "WEB",
      notify: [s.userId, user.id],
    });
    await notify(tx, {
      orgId: s.orgId,
      kind: "approval_decided",
      actorId: user.id,
      recipients: [s.userId],
      title: `${user.name} ${approve ? "approved" : "declined"} your timesheet`,
      body: comment ?? `Week of ${s.weekStart}`,
      url: `/timesheet?week=${s.weekStart}`,
      noRecheck: true,
    });
    return true;
  });
  if (!done) return { ok: false, error: "This timesheet was already decided.", code: "CONFLICT" };
  return { ok: true };
}

/** Rows for CSV/XLSX export of one week, as the viewer sees it (restricted lines merged). */
export function exportRows(w: WeekView): (string | number | null)[][] {
  const head = ["Task", "Title", ...w.dates, "Total (h)"];
  const h = (m: number) => Math.round((m / 60) * 100) / 100;
  return [
    [`Timesheet: ${w.person.name}`, `Week of ${w.weekStart}`],
    [],
    head,
    ...w.rows.map((r) => [
      r.key ?? "",
      r.title,
      ...w.dates.map((d) => (r.days[d] ? h(r.days[d]!) : null)),
      h(r.total),
    ]),
    ["", "Total", ...w.dates.map((d) => h(w.perDay[d] ?? 0)), h(w.total)],
  ];
}
