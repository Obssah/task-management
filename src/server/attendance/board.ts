/**
 * The live board and the monthly record (SPEC.md §15.7). The board shows a reporting
 * manager their direct reports and an Admin everyone: in, at lunch, out, late, absent, in
 * the field. The record is a person's days and punches for one month.
 */
import type { PunchType } from "@/lib/domain/attendance";
import { localDate } from "@/lib/domain/timer";
import { isUuid } from "../access";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { scheduledWindow } from "./days";
import {
  attendanceGate,
  canViewAttendance,
  managedPeople,
  refuse,
  type AttendanceResult,
} from "./scope";

export type BoardStatus =
  /** Working. */
  | "in"
  | "lunch"
  /** Clocked out for the day. */
  | "out"
  /** A working day that has not started yet, or is inside the grace period. */
  | "expected"
  /** Past the grace period with no clock in. */
  | "late"
  /** The working day ended with no clock in. */
  | "absent"
  /** Day off, holiday or leave. */
  | "off";

export interface BoardRow {
  userId: string;
  name: string;
  status: BoardStatus;
  /** Clocked in after the grace period today. */
  late: boolean;
  /** Punched under a field permit today. */
  field: boolean;
  /** When the current status began, if a punch began it. */
  since: string | null;
  lateMin: number;
  /** The day was closed without a clock out. */
  incomplete: boolean;
}

const AFTER: Record<PunchType, BoardStatus> = {
  CLOCK_IN: "in",
  LUNCH_OUT: "lunch",
  LUNCH_IN: "in",
  CLOCK_OUT: "out",
};

export async function attendanceBoard(
  viewer: CurrentUser,
  now = new Date(),
): Promise<AttendanceResult<{ people: BoardRow[]; serverNow: string }>> {
  const gate = await attendanceGate(viewer);
  if (gate) return gate;
  const people = await managedPeople(viewer);
  const today = new Map(people.map((p) => [p.id, localDate(now, p.timezone)]));
  const days = await prisma.attendanceDay.findMany({
    where: {
      userId: { in: people.map((p) => p.id) },
      OR: [{ state: "OPEN" }, { date: { in: [...new Set(today.values())] } }],
    },
    include: {
      punches: {
        where: { supersededById: null, reviewState: { not: "REJECTED" } },
        orderBy: { at: "asc" },
        select: { type: true, at: true, source: true },
      },
    },
    orderBy: { createdAt: "asc" },
  });
  const rules = await prisma.organization.findUniqueOrThrow({
    where: { id: viewer.orgId },
    select: { attendanceGraceMin: true },
  });

  const rows: BoardRow[] = [];
  for (const p of people) {
    const mine = days.filter((d) => d.userId === p.id);
    // An open day wins (a night shift began yesterday); otherwise the day dated today.
    const day =
      mine.findLast((d) => d.state === "OPEN") ?? mine.find((d) => d.date === today.get(p.id));
    const last = day?.punches[day.punches.length - 1];
    let status: BoardStatus;
    if (day && last) status = day.state === "INCOMPLETE" ? "out" : AFTER[last.type];
    else if (day && (day.state === "LEAVE" || day.state === "HOLIDAY")) status = "off";
    else if (day && day.state === "ABSENT") status = "absent";
    else {
      const window = await scheduledWindow(
        prisma,
        viewer.orgId,
        p.id,
        today.get(p.id)!,
        p.timezone,
      );
      if (!window) status = "off";
      else if (now.getTime() <= window.start.getTime() + rules.attendanceGraceMin * 60_000)
        status = "expected";
      else status = now.getTime() <= window.end.getTime() ? "late" : "absent";
    }
    rows.push({
      userId: p.id,
      name: p.name,
      status,
      late: (day?.lateMin ?? 0) > 0,
      field: day?.punches.some((x) => x.source === "FIELD") ?? false,
      since: last?.at.toISOString() ?? null,
      lateMin: day?.lateMin ?? 0,
      incomplete: day?.state === "INCOMPLETE",
    });
  }
  return { ok: true, people: rows, serverNow: now.toISOString() };
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** One person's days and punches for a month: their own, a report's, or anyone's for Admins. */
export async function attendanceRecord(viewer: CurrentUser, userId: string, month: string) {
  const gate = await attendanceGate(viewer);
  if (gate) return gate;
  if (!isUuid(userId) || !(await canViewAttendance(viewer, userId)))
    return refuse("Person not found.", "NOT_FOUND");
  if (!MONTH.test(month)) return refuse("Choose a month.", "INVALID");
  const days = await prisma.attendanceDay.findMany({
    where: { userId, date: { startsWith: `${month}-` } },
    select: {
      id: true,
      date: true,
      timezone: true,
      state: true,
      scheduledStart: true,
      scheduledEnd: true,
      lateMin: true,
      earlyLeaveMin: true,
      lunchMin: true,
      workedMin: true,
      overtimeMin: true,
      punches: {
        where: { supersededById: null },
        orderBy: { at: "asc" },
        select: {
          id: true,
          type: true,
          at: true,
          source: true,
          officeId: true,
          flags: true,
          reviewState: true,
        },
      },
    },
    orderBy: { date: "asc" },
  });
  return { ok: true as const, userId, month, days };
}

/** One day of the monthly record, with its live punches. */
export type RecordDay = Extract<
  Awaited<ReturnType<typeof attendanceRecord>>,
  { ok: true }
>["days"][number];
