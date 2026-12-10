/**
 * Punching in and out (SPEC.md §15.1 to §15.3). A punch is accepted only when it proves the
 * person (a passkey check on their approved phone, and a photo taken at that moment), the
 * place (the entrance code of an office and a location inside its radius) and the time (the
 * server's clock: the phone never sends one).
 */
import { Prisma, type PunchType as DbPunchType } from "@prisma/client";
import {
  canPunch,
  computeDay,
  distanceM,
  geofence,
  MAX_ACCURACY_M,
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
import { notify } from "../notifications/enqueue";
import { approversFor, identityGate, issueChallenge, takeChallenge } from "./devices";
import { assertionOptions, site, verifyAssertion } from "./passkey";
import { hasPermit } from "./permits";
import { attendanceGate, canViewAttendance, refuse, type AttendanceResult } from "./scope";

export interface PunchInput {
  type: string;
  officeId: string;
  code: string;
  latitude: number;
  longitude: number;
  accuracyM: number;
  /** The phone's answer to the challenge from `beginPunch`. */
  assertion: unknown;
  /** A JPEG from the front camera, base64. */
  photo: string;
  /** §15.4 away from the office under a field permit: no entrance code, no radius. */
  field?: boolean;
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
  attendancePhotoDays: true,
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

/** A phone photo scaled to about 480 px is 20 to 80 KB; this leaves room and stops abuse. */
export const PHOTO_BYTES = { min: 1_000, max: 300_000 };

/** The photo's bytes, or null if it is missing, too big or not a JPEG. */
export function decodePhoto(photo: unknown): Buffer | null {
  if (typeof photo !== "string" || photo.length > PHOTO_BYTES.max * 1.4) return null;
  const data = Buffer.from(photo.replace(/^data:image\/jpeg;base64,/, ""), "base64");
  if (data.length < PHOTO_BYTES.min || data.length > PHOTO_BYTES.max) return null;
  const jpeg = data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  return jpeg ? data : null;
}

const activeDevice = (userId: string) =>
  prisma.attendanceDevice.findFirst({ where: { userId, state: "ACTIVE" } });

const NO_PHONE = "Register your attendance phone first, and wait for your manager to approve it.";

/** Step one of a punch: the challenge the person's approved phone must answer. */
export async function beginPunch(
  user: CurrentUser,
  now = new Date(),
): Promise<AttendanceResult<{ options: Awaited<ReturnType<typeof assertionOptions>> }>> {
  const gate = await identityGate(user);
  if (gate) return gate;
  const device = await activeDevice(user.id);
  if (!device) return refuse(NO_PHONE, "IDENTITY");
  const options = await assertionOptions(site(), { ...device, counter: Number(device.counter) });
  await issueChallenge(prisma, user.id, "punch", options.challenge, now);
  return { ok: true, options };
}

/**
 * The photo of a punch, for the person, their reporting manager and Admins (§15.7). Looking
 * at someone else's photo is audited.
 */
export async function punchPhoto(
  viewer: CurrentUser,
  punchId: string,
  now = new Date(),
): Promise<Buffer | null> {
  if ((await attendanceGate(viewer)) || !isUuid(punchId)) return null;
  const photo = await prisma.attendancePhoto.findFirst({
    where: { punchId, orgId: viewer.orgId, expiresAt: { gt: now } },
  });
  if (!photo || !(await canViewAttendance(viewer, photo.userId))) return null;
  if (photo.userId !== viewer.id)
    await prisma.$transaction((tx) =>
      recordEvent(tx, {
        orgId: viewer.orgId,
        actorId: viewer.id,
        action: "attendance.photo_view",
        entityType: "attendance_punch",
        entityId: punchId,
        changes: { userId: photo.userId },
        source: "WEB",
      }),
    );
  return Buffer.from(photo.data);
}

export async function punch(
  user: CurrentUser,
  input: PunchInput,
  meta: PunchMeta = {},
  now = new Date(),
): Promise<AttendanceResult<{ punch: PunchView; next: PunchType[] }>> {
  const gate = await identityGate(user);
  if (gate) return gate;

  const type = input.type as PunchType;
  if (!PUNCH_TYPES.includes(type)) return refuse("Unknown punch.", "INVALID");
  const device = await activeDevice(user.id);
  if (!device) return refuse(NO_PHONE, "IDENTITY");
  const photo = decodePhoto(input.photo);
  if (!photo) return refuse("Take the photo with your phone's front camera.", "PHOTO");
  const position = { latitude: Number(input.latitude), longitude: Number(input.longitude) };
  const accuracy = Number(input.accuracyM);
  if (!validCoordinates(position) || !Number.isFinite(accuracy) || accuracy < 0)
    return refuse("Turn on location on your phone and try again.", "IMPRECISE");

  const rules = await prisma.organization.findUniqueOrThrow({
    where: { id: user.orgId },
    select: RULES,
  });
  const IMPRECISE =
    "Your phone's location is not precise enough. Move near a window or outside and try again.";
  let office: { id: string; name: string } | null = null;
  let distance: number | null = null;
  let placeFlags: PunchFlag[];

  if (input.field === true) {
    // §15.4: a permit for today, or for the date of a shift that is still open, stands in
    // for the entrance code and the radius. The location is still recorded.
    const open = await prisma.attendanceDay.findFirst({
      where: { userId: user.id, state: "OPEN" },
      select: { date: true },
    });
    const dates = [localDate(now, user.timezone), ...(open ? [open.date] : [])];
    if (!(await hasPermit(prisma, user.id, dates)))
      return refuse(
        "You have no field permit for today. Punch at the office, or ask your manager.",
        "FORBIDDEN",
      );
    if (accuracy > MAX_ACCURACY_M) return refuse(IMPRECISE, "IMPRECISE");
    placeFlags = accuracy > rules.attendanceAccuracyM ? ["weak_accuracy"] : [];
  } else {
    // Place, part one: the entrance code. An unknown office and a wrong code look the same.
    const found =
      typeof input.officeId === "string" && isUuid(input.officeId)
        ? await prisma.office.findFirst({
            where: { id: input.officeId, orgId: user.orgId, archivedAt: null },
          })
        : null;
    if (
      !found ||
      typeof input.code !== "string" ||
      !verifyEntranceCode(found.qrSecret, found.id, input.code, now)
    )
      return refuse(
        "That entrance code has expired. Scan the screen at the entrance again.",
        "CODE",
      );

    // Place, part two: the location against the office pin.
    distance = distanceM(found, position);
    const fence = geofence(distance, accuracy, found.radiusM, rules.attendanceAccuracyM);
    if (!fence.ok)
      return fence.reason === "OUTSIDE"
        ? refuse(`Your phone's location is outside ${found.name}.`, "OUTSIDE")
        : refuse(IMPRECISE, "IMPRECISE");
    office = found;
    placeFlags = fence.flags;
  }

  // Person: the approved phone answers the challenge, unlocked by its owner. Checked last so
  // a wrong place never uses up the challenge; the challenge itself is single use.
  const challenge = await takeChallenge(prisma, user.id, "punch", now);
  const proof = challenge
    ? await verifyAssertion(
        site(),
        challenge,
        { ...device, counter: Number(device.counter) },
        input.assertion,
      )
    : null;
  if (!proof)
    return refuse(
      "Your phone could not confirm it is you. Try again with your fingerprint or face.",
      "IDENTITY",
    );

  try {
    return await prisma.$transaction(async (tx) => {
      // One punch at a time per person: two phones or a double tap queue up here.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"attendance:" + user.id}))`;

      // The phone must still be the approved one, and its counter must not have been used.
      const used = await tx.attendanceDevice.updateMany({
        where: { id: device.id, state: "ACTIVE", counter: device.counter },
        data: { counter: proof.counter, lastUsedAt: now },
      });
      if (used.count === 0)
        return refuse("Your phone could not confirm it is you. Try again.", "IDENTITY");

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
        ...placeFlags,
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
          source: office ? "PHONE" : "FIELD",
          officeId: office?.id ?? null,
          deviceId: device.id,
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

      await tx.attendancePhoto.create({
        data: {
          punchId: created.id,
          orgId: user.orgId,
          userId: user.id,
          data: new Uint8Array(photo),
          expiresAt: new Date(now.getTime() + rules.attendancePhotoDays * 86_400_000),
        },
      });

      const totals = computeDay({
        // A punch rejected in review does not count (§15.6).
        punches: [...day.punches, created].filter((p) => p.reviewState !== "REJECTED"),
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
          officeId: office?.id ?? null,
          field: !office,
          distanceM: distance === null ? null : Math.round(distance),
          accuracyM: Math.round(accuracy),
          flags,
        },
        source: "WEB",
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
        // The person's other tabs and their manager's board update live.
        notify: [user.id, ...(person?.reportingManagerId ? [person.reportingManagerId] : [])],
      });

      if (flags.length > 0)
        await notify(tx, {
          orgId: user.orgId,
          kind: "attendance_flag",
          recipients: await approversFor(tx, user.id, user.orgId),
          actorId: user.id,
          title: `${user.name}: ${PUNCH_LABEL[type]} needs a look`,
          body: "The punch was accepted and is waiting in your review list.",
          url: "/attendance/review",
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
