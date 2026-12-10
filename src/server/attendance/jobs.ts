/**
 * Attendance jobs (SPEC.md §15.5, §15.8, §15.9), run by the worker every five minutes. Each
 * is safe to run again: a reminder is sent once a day, a day is closed once, an absence is
 * one row per person and date, and a deleted photo stays deleted.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { localDate } from "@/lib/domain/timer";
import { addDays } from "@/lib/domain/working-time";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import { isEnabled } from "../flags";
import { notify } from "../notifications/enqueue";
import { closeIncomplete, isForgotten, scheduledWindow } from "./days";
import { hasPermit } from "./permits";

/** A reminder that comes hours late is noise: only within this long after the grace period. */
export const REMINDER_WINDOW_MIN = 120;
/** How many past days are checked for absences, so a short worker outage leaves no gap. */
export const ABSENCE_LOOKBACK_DAYS = 3;

interface Org {
  id: string;
  attendanceGraceMin: number;
  attendanceAutoCloseMin: number;
}

const RULES = { id: true, attendanceGraceMin: true, attendanceAutoCloseMin: true } as const;

/** Organisations with attendance switched on; `only` narrows a run to one of them. */
async function orgs(db: PrismaClient, only?: string): Promise<Org[]> {
  const all = await db.organization.findMany({
    where: only ? { id: only } : {},
    select: RULES,
  });
  const on: Org[] = [];
  for (const o of all) if (await isEnabled(o.id, "attendance")) on.push(o);
  return on;
}

/**
 * The people attendance expects: active, not Guests, with an approved phone. Someone who
 * has not set up their phone yet is not chased or marked absent.
 */
async function expected(db: PrismaClient, orgId: string) {
  const phones = await db.attendanceDevice.findMany({
    where: { orgId, state: "ACTIVE" },
    select: { userId: true },
  });
  return db.user.findMany({
    where: {
      id: { in: phones.map((p) => p.userId) },
      orgId,
      deactivatedAt: null,
      orgRole: { not: "GUEST" },
    },
    select: { id: true, timezone: true, createdAt: true, attendanceRemindedOn: true },
  });
}

const failed = (msg: string, id: string, err: unknown) =>
  console.error(JSON.stringify({ level: "error", msg, id, err: String(err) }));

/** §15.8: a reminder once the grace period has passed on a working day with no clock in. */
export async function runClockInReminders(
  now = new Date(),
  db: PrismaClient = prisma,
  only?: string,
) {
  let sent = 0;
  for (const org of await orgs(db, only)) {
    for (const u of await expected(db, org.id)) {
      try {
        const date = localDate(now, u.timezone);
        if (u.attendanceRemindedOn === date) continue;
        const window = await scheduledWindow(db, org.id, u.id, date, u.timezone);
        if (!window) continue;
        const from = window.start.getTime() + org.attendanceGraceMin * 60_000;
        if (now.getTime() <= from || now.getTime() > from + REMINDER_WINDOW_MIN * 60_000) continue;
        const punched = await db.attendanceDay.count({
          where: { userId: u.id, OR: [{ date }, { state: "OPEN" }] },
        });
        if (punched > 0 || (await hasPermit(db, u.id, [date]))) continue;
        await db.$transaction(async (tx) => {
          // Claimed first, so two workers cannot both send it.
          const claimed = await tx.user.updateMany({
            where: {
              id: u.id,
              OR: [{ attendanceRemindedOn: null }, { attendanceRemindedOn: { not: date } }],
            },
            data: { attendanceRemindedOn: date },
          });
          if (claimed.count === 0) return;
          await notify(tx, {
            orgId: org.id,
            kind: "clock_in_reminder",
            recipients: [u.id],
            title: "You have not clocked in today",
            body: "Scan the code at the entrance when you arrive. Not working today? Tell your manager.",
            url: "/attendance",
          });
          sent++;
        });
      } catch (err) {
        failed("clock-in reminder failed", u.id, err);
      }
    }
  }
  return sent;
}

/** §15.5: an open day long past its end is closed as incomplete and the person is told. */
export async function runAttendanceClose(
  now = new Date(),
  db: PrismaClient = prisma,
  only?: string,
) {
  let closed = 0;
  for (const org of await orgs(db, only)) {
    const open = await db.attendanceDay.findMany({
      where: { orgId: org.id, state: "OPEN" },
      include: { punches: { where: { supersededById: null }, orderBy: { at: "asc" } } },
      take: 5000,
    });
    for (const day of open) {
      if (!isForgotten(day, org.attendanceAutoCloseMin, now)) continue;
      try {
        await db.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"attendance:" + day.userId}))`;
          await closeIncomplete(tx, day, org.attendanceGraceMin);
        });
        closed++;
      } catch (err) {
        failed("attendance close failed", day.id, err);
      }
    }
  }
  return closed;
}

const isDuplicate = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** §15.5: a working day that ended with no punch, no leave and no field permit is absent. */
export async function runAbsences(now = new Date(), db: PrismaClient = prisma, only?: string) {
  let marked = 0;
  for (const org of await orgs(db, only)) {
    for (const u of await expected(db, org.id)) {
      const today = localDate(now, u.timezone);
      for (let back = 0; back <= ABSENCE_LOOKBACK_DAYS; back++) {
        const date = addDays(today, -back);
        try {
          const window = await scheduledWindow(db, org.id, u.id, date, u.timezone);
          // Counted once the day could no longer be clocked into and closed normally.
          if (
            !window ||
            now.getTime() <= window.end.getTime() + org.attendanceAutoCloseMin * 60_000
          )
            continue;
          // Not before the person joined.
          if (u.createdAt.getTime() > window.start.getTime()) continue;
          const exists = await db.attendanceDay.count({ where: { userId: u.id, date } });
          if (exists > 0 || (await hasPermit(db, u.id, [date]))) continue;
          await db.$transaction(async (tx) => {
            const day = await tx.attendanceDay.create({
              data: {
                orgId: org.id,
                userId: u.id,
                date,
                timezone: u.timezone,
                state: "ABSENT",
                scheduledStart: window.start,
                scheduledEnd: window.end,
              },
            });
            await recordEvent(tx, {
              orgId: org.id,
              actorId: null,
              action: "attendance.absent",
              entityType: "attendance_day",
              entityId: day.id,
              changes: { userId: u.id, date },
              source: "SYSTEM",
              notify: [u.id],
            });
          });
          marked++;
        } catch (err) {
          // The person punched, or another worker marked it, in the same moment.
          if (!isDuplicate(err)) failed("absence marking failed", u.id, err);
        }
      }
    }
  }
  return marked;
}

/** §15.9: photos past their retention are deleted; the punches stay. Old challenges go too. */
export async function runPhotoRetention(now = new Date(), db: PrismaClient = prisma) {
  const photos = await db.attendancePhoto.deleteMany({ where: { expiresAt: { lte: now } } });
  await db.attendanceChallenge.deleteMany({
    where: { expiresAt: { lt: new Date(now.getTime() - 3_600_000) } },
  });
  return photos.count;
}

export async function runAttendanceJobs(
  now = new Date(),
  db: PrismaClient = prisma,
  only?: string,
) {
  return {
    reminders: await runClockInReminders(now, db, only),
    closed: await runAttendanceClose(now, db, only),
    absent: await runAbsences(now, db, only),
    photos: await runPhotoRetention(now, db),
  };
}
