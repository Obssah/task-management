/**
 * Punching in and out (SPEC.md §15.1, §15.2). A punch is accepted only with the entrance code
 * of an office and a location inside its radius; its time is the server's clock. Identity
 * (approved phone, passkey, photo: §15.3) is added in WORKPLAN A2; the feature flag stays off
 * until then.
 */
import { Prisma, type PunchType as DbPunchType } from "@prisma/client";
import {
  canPunch,
  computeDay,
  distanceM,
  geofence,
  nextPunches,
  PUNCH_LABEL,
  PUNCH_TYPES,
  punchFlags,
  validCoordinates,
  type PunchFlag,
  type PunchType,
} from "@/lib/domain/attendance";
import { verifyEntranceCode } from "@/lib/domain/attendance-code";
import { localDate } from "@/lib/domain/timer";
import { isUuid } from "../access";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { closeIncomplete, isForgotten, scheduledWindow } from "./days";
import { attendanceGate, refuse, type AttendanceResult } from "./scope";

export interface PunchInput {
  type: string;
  officeId: string;
  code: string;
  latitude: number;
  longitude: number;
  accuracyM: number;
}

export interface PunchMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export interface PunchView {
  id: string;
  type: PunchType;
  at: string;
  flags: string[];
}

export interface TodayView {
  day: {
    id: string;
    date: string;
    state: string;
    scheduledStart: string | null;
    scheduledEnd: string | null;
    lateMin: number;
    lunchMin: number;
    workedMin: number;
  } | null;
  punches: PunchView[];
  /** The punches the person may make now. */
  next: PunchType[];
  serverNow: string;
}

const RULES = {
  attendanceGraceMin: true,
  attendanceLunchMaxMin: true,
  attendanceAccuracyM: true,
  attendanceAutoCloseMin: true,
} as const;

const LIVE = { where: { supersededById: null }, orderBy: { at: "asc" as const } };

const view = (p: { id: string; type: DbPunchType; at: Date; flags: string[] }): PunchView => ({
  id: p.id,
  type: p.type,
  at: p.at.toISOString(),
  flags: p.flags,
});

/** The person's current day: the open one, else today's if it is already closed. */
export async function attendanceToday(
  user: CurrentUser,
  now = new Date(),
): Promise<AttendanceResult<TodayView>> {
  const gate = await attendanceGate(user);
  if (gate) return gate;
  const day =
    (await prisma.attendanceDay.findFirst({
      where: { userId: user.id, state: "OPEN" },
      orderBy: { createdAt: "desc" },
      include: { punches: LIVE },
    })) ??
    (await prisma.attendanceDay.findUnique({
      where: { userId_date: { userId: user.id, date: localDate(now, user.timezone) } },
      include: { punches: LIVE },
    }));
  const open = day?.state === "OPEN";
  return {
    ok: true,
    day: day
      ? {
          id: day.id,
          date: day.date,
          state: day.state,
          scheduledStart: day.scheduledStart?.toISOString() ?? null,
          scheduledEnd: day.scheduledEnd?.toISOString() ?? null,
          lateMin: day.lateMin,
          lunchMin: day.lunchMin,
          workedMin: day.workedMin,
        }
      : null,
    punches: day?.punches.map(view) ?? [],
    next: day ? (open ? [...nextPunches(day.punches.map((p) => p.type))] : []) : ["CLOCK_IN"],
    serverNow: now.toISOString(),
  };
}

const isDuplicate = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export async function punch(
  user: CurrentUser,
  input: PunchInput,
  meta: PunchMeta = {},
  now = new Date(),
): Promise<AttendanceResult<{ punch: PunchView; next: PunchType[] }>> {
  const gate = await attendanceGate(user);
  if (gate) return gate;

  const type = input.type as PunchType;
  if (!PUNCH_TYPES.includes(type)) return refuse("Unknown punch.", "INVALID");
  const position = { latitude: Number(input.latitude), longitude: Number(input.longitude) };
  const accuracy = Number(input.accuracyM);
  if (!validCoordinates(position) || !Number.isFinite(accuracy) || accuracy < 0)
    return refuse("Turn on location on your phone and try again.", "IMPRECISE");

  // Place, part one: the entrance code. An unknown office and a wrong code look the same.
  const office =
    typeof input.officeId === "string" && isUuid(input.officeId)
      ? await prisma.office.findFirst({
          where: { id: input.officeId, orgId: user.orgId, archivedAt: null },
        })
      : null;
  if (
    !office ||
    typeof input.code !== "string" ||
    !verifyEntranceCode(office.qrSecret, office.id, input.code, now)
  )
    return refuse("That entrance code has expired. Scan the screen at the entrance again.", "CODE");

  // Place, part two: the location against the office pin.
  const rules = await prisma.organization.findUniqueOrThrow({
    where: { id: user.orgId },
    select: RULES,
  });
  const distance = distanceM(office, position);
  const fence = geofence(distance, accuracy, office.radiusM, rules.attendanceAccuracyM);
  if (!fence.ok)
    return fence.reason === "OUTSIDE"
      ? refuse(`Your phone's location is outside ${office.name}.`, "OUTSIDE")
      : refuse(
          "Your phone's location is not precise enough. Move near a window or outside and try again.",
          "IMPRECISE",
        );

  try {
    return await prisma.$transaction(async (tx) => {
      // One punch at a time per person: two phones or a double tap queue up here.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"attendance:" + user.id}))`;

      let day = await tx.attendanceDay.findFirst({
        where: { userId: user.id, state: "OPEN" },
        orderBy: { createdAt: "desc" },
        include: { punches: LIVE },
      });
      if (day && isForgotten(day, rules.attendanceAutoCloseMin, now)) {
        await closeIncomplete(tx, day, rules.attendanceGraceMin);
        day = null;
      }

      if (!day) {
        if (type !== "CLOCK_IN") return refuse("Clock in first.", "CONFLICT");
        const date = localDate(now, user.timezone);
        const closed = await tx.attendanceDay.findUnique({
          where: { userId_date: { userId: user.id, date } },
          select: { id: true },
        });
        if (closed)
          return refuse(
            "Today is already closed. Ask your manager for a correction if that is wrong.",
            "CONFLICT",
          );
        const window = await scheduledWindow(tx, user.orgId, user.id, date, user.timezone);
        day = {
          ...(await tx.attendanceDay.create({
            data: {
              orgId: user.orgId,
              userId: user.id,
              date,
              timezone: user.timezone,
              scheduledStart: window?.start ?? null,
              scheduledEnd: window?.end ?? null,
            },
          })),
          punches: [],
        };
      }

      const done = day.punches.map((p) => p.type);
      if (!canPunch(done, type)) {
        const next = nextPunches(done);
        return refuse(
          next.length > 0
            ? `Next is: ${next.map((t) => PUNCH_LABEL[t]).join(" or ")}.`
            : "You have already clocked out.",
          "CONFLICT",
        );
      }

      const earlier = await tx.attendancePunch.findMany({
        where: { userId: user.id, latitude: { not: null }, longitude: { not: null } },
        orderBy: { at: "desc" },
        take: 5,
        select: { latitude: true, longitude: true, at: true },
      });
      const flags: PunchFlag[] = [
        ...fence.flags,
        ...punchFlags({
          type,
          reading: { ...position, at: now },
          earlier: earlier.map((e) => ({
            latitude: e.latitude!,
            longitude: e.longitude!,
            at: e.at,
          })),
          scheduledStart: day.scheduledStart,
          scheduledEnd: day.scheduledEnd,
          lunchOutAt: day.punches.find((p) => p.type === "LUNCH_OUT")?.at ?? null,
          lunchMaxMin: rules.attendanceLunchMaxMin,
        }),
      ];

      const created = await tx.attendancePunch.create({
        data: {
          orgId: user.orgId,
          dayId: day.id,
          userId: user.id,
          type,
          at: now,
          source: "PHONE",
          officeId: office.id,
          latitude: position.latitude,
          longitude: position.longitude,
          accuracyM: accuracy,
          distanceM: distance,
          ip: meta.ip ?? null,
          userAgent: meta.userAgent?.slice(0, 500) ?? null,
          flags,
          reviewState: flags.length > 0 ? "PENDING" : "NONE",
          createdById: user.id,
        },
      });

      const totals = computeDay({
        punches: [...day.punches, created],
        scheduledStart: day.scheduledStart,
        scheduledEnd: day.scheduledEnd,
        graceMin: rules.attendanceGraceMin,
      });
      await tx.attendanceDay.update({
        where: { id: day.id },
        data: {
          lateMin: totals.lateMin,
          earlyLeaveMin: totals.earlyLeaveMin,
          lunchMin: totals.lunchMin,
          workedMin: totals.workedMin,
          overtimeMin: totals.overtimeMin,
          state: type === "CLOCK_OUT" ? "COMPLETE" : "OPEN",
        },
      });

      const person = await tx.user.findUnique({
        where: { id: user.id },
        select: { reportingManagerId: true },
      });
      await recordEvent(tx, {
        orgId: user.orgId,
        actorId: user.id,
        action: "attendance.punch",
        entityType: "attendance_day",
        entityId: day.id,
        changes: {
          punchId: created.id,
          type,
          officeId: office.id,
          distanceM: Math.round(distance),
          accuracyM: Math.round(accuracy),
          flags,
        },
        source: "WEB",
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
        // The person's other tabs and their manager's board update live.
        notify: [user.id, ...(person?.reportingManagerId ? [person.reportingManagerId] : [])],
      });

      return {
        ok: true as const,
        punch: view(created),
        next: type === "CLOCK_OUT" ? [] : [...nextPunches([...done, type])],
      };
    });
  } catch (e) {
    // The database's one-live-punch-per-kind index won a race the lock did not cover.
    if (isDuplicate(e)) return refuse("That punch is already recorded.", "CONFLICT");
    throw e;
  }
}
