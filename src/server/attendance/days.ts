/**
 * Attendance days (SPEC.md §15.5): the schedule a day is measured against, and closing a day
 * that never got its clock out.
 */
import type { AttendanceDay, Prisma, PrismaClient } from "@prisma/client";
import { computeDay, type PunchAt } from "@/lib/domain/attendance";
import { addDays, atLocal } from "@/lib/domain/working-time";
import { recordEvent } from "../audit";
import { scheduleFor } from "../follow-ups";
import { notify } from "../notifications/enqueue";

type Db = Prisma.TransactionClient | PrismaClient;

export interface Window {
  start: Date;
  end: Date;
}

const dowOf = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

/**
 * The person's working hours on a local date, or null on a day off: not one of their working
 * days, an organisation holiday, or leave. An end before the start is the next morning.
 */
export async function scheduledWindow(
  db: Db,
  orgId: string,
  userId: string,
  date: string,
  timeZone: string,
): Promise<Window | null> {
  const s = await scheduleFor(db, userId);
  if (!s.days.includes(dowOf(date))) return null;
  const [holiday, leave] = await Promise.all([
    db.holiday.findUnique({ where: { orgId_date: { orgId, date } }, select: { id: true } }),
    db.leave.findFirst({
      where: { userId, startDate: { lte: date }, endDate: { gte: date } },
      select: { id: true },
    }),
  ]);
  if (holiday || leave) return null;
  return {
    start: atLocal(date, s.startMin, timeZone),
    end: atLocal(s.endMin > s.startMin ? date : addDays(date, 1), s.endMin, timeZone),
  };
}

/** A day off has no scheduled end, so it is measured from its clock in. */
const DAY_OFF_SHIFT_MS = 8 * 3_600_000;

/** §15.5: still open this long after the scheduled end means the clock out was forgotten. */
export function isForgotten(
  day: Pick<AttendanceDay, "scheduledEnd" | "createdAt"> & { punches: readonly PunchAt[] },
  autoCloseMin: number,
  now: Date,
): boolean {
  // The clock in, not the row's creation time: the punch carries the server's clock.
  const began = day.punches[0]?.at ?? day.createdAt;
  const end = day.scheduledEnd ?? new Date(began.getTime() + DAY_OFF_SHIFT_MS);
  return now.getTime() > end.getTime() + autoCloseMin * 60_000;
}

/** Close an open day as incomplete. No punch is invented: the person asks for a correction. */
export async function closeIncomplete(
  tx: Prisma.TransactionClient,
  day: AttendanceDay & { punches: PunchAt[] },
  graceMin: number,
): Promise<void> {
  const totals = computeDay({
    punches: day.punches,
    scheduledStart: day.scheduledStart,
    scheduledEnd: day.scheduledEnd,
    graceMin,
  });
  const done = await tx.attendanceDay.updateMany({
    where: { id: day.id, state: "OPEN" },
    data: {
      state: "INCOMPLETE",
      lateMin: totals.lateMin,
      lunchMin: totals.lunchMin,
      // No clock out, so worked, early-leave and overtime minutes are unknown, not zero work.
      workedMin: 0,
      earlyLeaveMin: 0,
      overtimeMin: 0,
    },
  });
  if (done.count === 0) return;
  await recordEvent(tx, {
    orgId: day.orgId,
    actorId: null,
    action: "attendance.day_incomplete",
    entityType: "attendance_day",
    entityId: day.id,
    changes: { userId: day.userId, date: day.date },
    source: "SYSTEM",
    notify: [day.userId],
  });
  await notify(tx, {
    orgId: day.orgId,
    kind: "clock_out_missing",
    recipients: [day.userId],
    title: `You did not clock out on ${day.date}`,
    body: "The day is marked incomplete. Ask for a correction with the time you left.",
    url: "/attendance",
  });
}

/**
 * Work the day out again from the punches that count: not replaced by a correction and not
 * rejected in review (§15.6). A day that is no longer whole stops being complete.
 */
export async function recountDay(
  tx: Prisma.TransactionClient,
  dayId: string,
  graceMin: number,
): Promise<void> {
  const day = await tx.attendanceDay.findUniqueOrThrow({
    where: { id: dayId },
    include: { punches: { where: { supersededById: null }, orderBy: { at: "asc" } } },
  });
  const totals = computeDay({
    punches: day.punches.filter((p) => p.reviewState !== "REJECTED"),
    scheduledStart: day.scheduledStart,
    scheduledEnd: day.scheduledEnd,
    graceMin,
  });
  await tx.attendanceDay.update({
    where: { id: dayId },
    data: {
      lateMin: totals.lateMin,
      earlyLeaveMin: totals.earlyLeaveMin,
      lunchMin: totals.lunchMin,
      workedMin: totals.workedMin,
      overtimeMin: totals.overtimeMin,
      state: totals.complete ? "COMPLETE" : day.state === "OPEN" ? "OPEN" : "INCOMPLETE",
    },
  });
}
