/**
 * Corrections (SPEC.md §15.6). A person asks to add or change one punch of a day, with a
 * time and a reason; their reporting manager, else an Admin, decides. A manager may also
 * record a punch for a report whose phone was lost or dead. Either way the old punch is
 * kept and pointed at the new one, and nobody decides their own.
 */
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { PUNCH_LABEL, PUNCH_TYPES, type PunchType } from "@/lib/domain/attendance";
import { localDate } from "@/lib/domain/timer";
import { addDays } from "@/lib/domain/working-time";
import { isUuid } from "../access";
import { recordEvent } from "../audit";
import { notify } from "../notifications/enqueue";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { recountDay, scheduledWindow } from "./days";
import { approversFor } from "./devices";
import {
  attendanceGate,
  canManageAttendance,
  daysBetween,
  isDate,
  managedPeople,
  refuse,
  type AttendanceResult,
  type Refusal,
} from "./scope";

/** Older days are closed: the monthly record has been exported and acted on by then. */
export const CORRECTION_MAX_AGE_DAYS = 62;

export interface CorrectionInput {
  /** Left out for the viewer's own day; a report's id when a manager records it. */
  userId?: string;
  date: string;
  type: string;
  /** The time the punch should have had, ISO 8601. */
  at: string;
  reason: string;
}

interface Change {
  orgId: string;
  userId: string;
  date: string;
  type: PunchType;
  at: Date;
}

const CORRECTION = {
  id: true,
  userId: true,
  date: true,
  type: true,
  at: true,
  reason: true,
  state: true,
  requestedById: true,
  decidedById: true,
  decidedAt: true,
  comment: true,
  createdAt: true,
} as const;

/** Thrown inside a transaction so everything done so far is undone. */
class Refused extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.error);
  }
}

const isDuplicate = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** The input as a change, or why it cannot be one. */
async function check(
  orgId: string,
  userId: string,
  input: CorrectionInput,
  now: Date,
): Promise<{ change: Change; reason: string } | Refusal> {
  const type = input.type as PunchType;
  if (!PUNCH_TYPES.includes(type)) return refuse("Unknown punch.", "INVALID");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500)
    return refuse("Say what happened, in a few words.", "INVALID");
  const at = typeof input.at === "string" ? new Date(input.at) : new Date(Number.NaN);
  if (!isDate(input.date) || Number.isNaN(at.getTime()))
    return refuse("Choose the day and the time.", "INVALID");
  if (at.getTime() > now.getTime()) return refuse("That time has not come yet.", "INVALID");
  const person = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { timezone: true },
  });
  // A day belongs to the date of its clock in; a night shift ends on the next date.
  const local = localDate(at, person.timezone);
  if (local !== input.date && local !== addDays(input.date, 1))
    return refuse("That time is not on that day.", "INVALID");
  if (daysBetween(input.date, localDate(now, person.timezone)) > CORRECTION_MAX_AGE_DAYS)
    return refuse("That day is too long ago to correct.", "INVALID");
  return { change: { orgId, userId, date: input.date, type, at }, reason };
}

/**
 * Add the corrected punch and work the day out again. The punch it replaces is pointed at
 * the new one first, so the one-live-punch-per-kind index never sees two.
 */
async function apply(
  tx: Prisma.TransactionClient,
  c: Change,
  actorId: string,
  now: Date,
): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"attendance:" + c.userId}))`;
  const person = await tx.user.findUniqueOrThrow({
    where: { id: c.userId },
    select: { timezone: true },
  });
  const rules = await tx.organization.findUniqueOrThrow({
    where: { id: c.orgId },
    select: { attendanceGraceMin: true },
  });
  const live = { where: { supersededById: null }, orderBy: { at: "asc" as const } };
  let day = await tx.attendanceDay.findUnique({
    where: { userId_date: { userId: c.userId, date: c.date } },
    include: { punches: live },
  });
  if (!day) {
    const window = await scheduledWindow(tx, c.orgId, c.userId, c.date, person.timezone);
    // Today's day stays open so the person can go on punching, unless another day is open.
    const open =
      c.date === localDate(now, person.timezone) &&
      (await tx.attendanceDay.count({ where: { userId: c.userId, state: "OPEN" } })) === 0;
    day = {
      ...(await tx.attendanceDay.create({
        data: {
          orgId: c.orgId,
          userId: c.userId,
          date: c.date,
          timezone: person.timezone,
          state: open ? "OPEN" : "INCOMPLETE",
          scheduledStart: window?.start ?? null,
          scheduledEnd: window?.end ?? null,
        },
      })),
      punches: [],
    };
  }

  // The day must still read in order: in, lunch out, lunch back, out.
  const after = [
    ...day.punches.filter((p) => p.type !== c.type && p.reviewState !== "REJECTED"),
    { type: c.type, at: c.at },
  ].sort((a, b) => PUNCH_TYPES.indexOf(a.type) - PUNCH_TYPES.indexOf(b.type));
  if (after.some((p, i) => i > 0 && p.at.getTime() <= after[i - 1]!.at.getTime()))
    throw new Refused(refuse("That time does not fit between the day's other punches.", "INVALID"));

  const id = randomUUID();
  const old = day.punches.find((p) => p.type === c.type);
  if (old) await tx.attendancePunch.update({ where: { id: old.id }, data: { supersededById: id } });
  await tx.attendancePunch.create({
    data: {
      id,
      orgId: c.orgId,
      dayId: day.id,
      userId: c.userId,
      type: c.type,
      at: c.at,
      source: "CORRECTION",
      createdById: actorId,
    },
  });
  await recountDay(tx, day.id, rules.attendanceGraceMin);
  return id;
}

/**
 * Ask for a correction to your own day, or (reporting manager, Admin) record one for a
 * report, which takes effect at once.
 */
export async function requestCorrection(
  viewer: CurrentUser,
  input: CorrectionInput,
  now = new Date(),
): Promise<AttendanceResult<{ id: string; state: "PENDING" | "APPROVED" }>> {
  const gate = await attendanceGate(viewer);
  if (gate) return gate;
  const userId = input.userId ?? viewer.id;
  const own = userId === viewer.id;
  if (!own && (!isUuid(userId) || !(await canManageAttendance(viewer, userId))))
    return refuse("Person not found.", "NOT_FOUND");
  const checked = await check(viewer.orgId, userId, input, now);
  if ("ok" in checked) return checked;
  const { change, reason } = checked;

  try {
    return await prisma.$transaction(async (tx) => {
      if (own) {
        const waiting = await tx.attendanceCorrection.count({
          where: { userId, date: change.date, type: change.type, state: "PENDING" },
        });
        if (waiting > 0)
          throw new Refused(
            refuse(
              `A request for that ${PUNCH_LABEL[change.type]} is already waiting.`,
              "CONFLICT",
            ),
          );
      }
      const punchId = own ? null : await apply(tx, change, viewer.id, now);
      const row = await tx.attendanceCorrection.create({
        data: {
          orgId: viewer.orgId,
          userId,
          date: change.date,
          type: change.type,
          at: change.at,
          reason,
          requestedById: viewer.id,
          ...(own
            ? {}
            : { state: "APPROVED" as const, decidedById: viewer.id, decidedAt: now, punchId }),
        },
      });
      await recordEvent(tx, {
        orgId: viewer.orgId,
        actorId: viewer.id,
        action: own ? "attendance.correction_request" : "attendance.correction_record",
        entityType: "attendance_correction",
        entityId: row.id,
        changes: {
          userId,
          date: change.date,
          type: change.type,
          at: change.at.toISOString(),
          reason,
          ...(punchId ? { punchId } : {}),
        },
        source: "WEB",
        notify: own ? [userId, ...(await approversFor(tx, userId, viewer.orgId))] : [userId],
      });
      await notify(tx, {
        orgId: viewer.orgId,
        kind: "attendance_correction",
        recipients: own ? await approversFor(tx, userId, viewer.orgId) : [userId],
        actorId: viewer.id,
        title: own
          ? `${viewer.name} asks to correct ${PUNCH_LABEL[change.type]} on ${change.date}`
          : `${viewer.name} recorded your ${PUNCH_LABEL[change.type]} on ${change.date}`,
        body: reason,
        url: own ? "/attendance/review" : "/attendance",
      });
      return { ok: true as const, id: row.id, state: row.state as "PENDING" | "APPROVED" };
    });
  } catch (e) {
    if (e instanceof Refused) return e.refusal;
    if (isDuplicate(e)) return refuse("That punch was changed just now. Try again.", "CONFLICT");
    throw e;
  }
}

/** Approve or reject a waiting request. Never your own. */
export async function decideCorrection(
  viewer: CurrentUser,
  correctionId: string,
  approve: boolean,
  comment: string | null = null,
  now = new Date(),
): Promise<AttendanceResult> {
  const gate = await attendanceGate(viewer);
  if (gate) return gate;
  const row = isUuid(correctionId)
    ? await prisma.attendanceCorrection.findFirst({
        where: { id: correctionId, orgId: viewer.orgId },
      })
    : null;
  if (!row) return refuse("Request not found.", "NOT_FOUND");
  if (row.userId === viewer.id)
    return refuse("Someone else has to decide your request.", "FORBIDDEN");
  if (!(await canManageAttendance(viewer, row.userId)))
    return refuse("Request not found.", "NOT_FOUND");
  const note = typeof comment === "string" ? comment.trim().slice(0, 500) : "";
  if (!approve && note.length < 3)
    return refuse("Say why, so the person knows what to do next.", "INVALID");

  try {
    return await prisma.$transaction(async (tx) => {
      const taken = await tx.attendanceCorrection.updateMany({
        where: { id: row.id, state: "PENDING" },
        data: {
          state: approve ? "APPROVED" : "REJECTED",
          decidedById: viewer.id,
          decidedAt: now,
          comment: note || null,
        },
      });
      if (taken.count === 0)
        throw new Refused(refuse("This request has already been decided.", "CONFLICT"));
      const punchId = approve ? await apply(tx, row, viewer.id, now) : null;
      if (punchId)
        await tx.attendanceCorrection.update({ where: { id: row.id }, data: { punchId } });
      await recordEvent(tx, {
        orgId: viewer.orgId,
        actorId: viewer.id,
        action: approve ? "attendance.correction_approve" : "attendance.correction_reject",
        entityType: "attendance_correction",
        entityId: row.id,
        changes: {
          userId: row.userId,
          date: row.date,
          type: row.type,
          at: row.at.toISOString(),
          ...(note ? { comment: note } : {}),
          ...(punchId ? { punchId } : {}),
        },
        source: "WEB",
        notify: [row.userId],
      });
      await notify(tx, {
        orgId: viewer.orgId,
        kind: "attendance_correction",
        recipients: [row.userId],
        actorId: viewer.id,
        title: `Your correction for ${row.date} was ${approve ? "approved" : "rejected"}`,
        body: note,
        url: "/attendance",
      });
      return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof Refused) return e.refusal;
    if (isDuplicate(e)) return refuse("That punch was changed just now. Try again.", "CONFLICT");
    throw e;
  }
}

/** The viewer's own requests, and the waiting ones of the people they manage. */
export async function listCorrections(viewer: CurrentUser) {
  if (await attendanceGate(viewer)) return { mine: [], toDecide: [] };
  const people = await managedPeople(viewer);
  const names = new Map(people.filter((p) => p.id !== viewer.id).map((p) => [p.id, p]));
  const [mine, waiting] = await Promise.all([
    prisma.attendanceCorrection.findMany({
      where: { userId: viewer.id },
      select: CORRECTION,
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.attendanceCorrection.findMany({
      where: { orgId: viewer.orgId, state: "PENDING", userId: { in: [...names.keys()] } },
      select: CORRECTION,
      orderBy: { createdAt: "asc" },
    }),
  ]);
  return {
    mine,
    toDecide: waiting.map((r) => ({
      ...r,
      person: names.get(r.userId)!.name,
      timezone: names.get(r.userId)!.timezone,
    })),
  };
}
