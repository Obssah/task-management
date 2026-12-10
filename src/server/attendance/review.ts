/**
 * The review list (SPEC.md §15.6): flagged punches, correction requests and phones waiting
 * for the viewer's decision. A flag never blocks a punch; a rejected punch stops counting.
 */
import { isUuid } from "../access";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { listCorrections } from "./corrections";
import { recountDay } from "./days";
import { pendingDevices } from "./devices";
import {
  attendanceGate,
  canManageAttendance,
  managedPeople,
  refuse,
  type AttendanceResult,
} from "./scope";

/** Flagged punches of the people the viewer manages, oldest first. Never the viewer's own. */
export async function flaggedPunches(viewer: CurrentUser, now = new Date()) {
  if (await attendanceGate(viewer)) return [];
  const people = await managedPeople(viewer);
  const names = new Map(people.filter((p) => p.id !== viewer.id).map((p) => [p.id, p.name]));
  if (names.size === 0) return [];
  const rows = await prisma.attendancePunch.findMany({
    where: {
      orgId: viewer.orgId,
      reviewState: "PENDING",
      supersededById: null,
      userId: { in: [...names.keys()] },
    },
    select: {
      id: true,
      userId: true,
      type: true,
      at: true,
      source: true,
      officeId: true,
      latitude: true,
      longitude: true,
      accuracyM: true,
      distanceM: true,
      flags: true,
      day: { select: { date: true } },
    },
    orderBy: { at: "asc" },
    take: 200,
  });
  const photos = await prisma.attendancePhoto.findMany({
    where: { punchId: { in: rows.map((r) => r.id) }, expiresAt: { gt: now } },
    select: { punchId: true },
  });
  const withPhoto = new Set(photos.map((p) => p.punchId));
  return rows.map(({ day, ...r }) => ({
    ...r,
    date: day.date,
    person: names.get(r.userId)!,
    hasPhoto: withPhoto.has(r.id),
  }));
}

/** Everything waiting for this viewer, for one screen. */
export async function reviewQueue(viewer: CurrentUser, now = new Date()) {
  const [punches, corrections, devices] = await Promise.all([
    flaggedPunches(viewer, now),
    listCorrections(viewer),
    pendingDevices(viewer),
  ]);
  return {
    punches,
    corrections: corrections.toDecide,
    // A phone is decided by someone else too.
    devices: devices.filter((d) => d.userId !== viewer.id || viewer.orgRole === "SUPER_ADMIN"),
  };
}

/** Accept a flagged punch, or reject it so it no longer counts towards the day. */
export async function reviewPunch(
  viewer: CurrentUser,
  punchId: string,
  accept: boolean,
  now = new Date(),
): Promise<AttendanceResult> {
  const gate = await attendanceGate(viewer);
  if (gate) return gate;
  const punch = isUuid(punchId)
    ? await prisma.attendancePunch.findFirst({ where: { id: punchId, orgId: viewer.orgId } })
    : null;
  if (!punch) return refuse("Punch not found.", "NOT_FOUND");
  if (punch.userId === viewer.id)
    return refuse("Someone else has to review your punch.", "FORBIDDEN");
  if (!(await canManageAttendance(viewer, punch.userId)))
    return refuse("Punch not found.", "NOT_FOUND");

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"attendance:" + punch.userId}))`;
    const done = await tx.attendancePunch.updateMany({
      where: { id: punchId, reviewState: "PENDING", supersededById: null },
      data: {
        reviewState: accept ? "ACCEPTED" : "REJECTED",
        reviewedById: viewer.id,
        reviewedAt: now,
      },
    });
    if (done.count === 0) return refuse("This punch has already been reviewed.", "CONFLICT");
    if (!accept) {
      const rules = await tx.organization.findUniqueOrThrow({
        where: { id: viewer.orgId },
        select: { attendanceGraceMin: true },
      });
      await recountDay(tx, punch.dayId, rules.attendanceGraceMin);
    }
    await recordEvent(tx, {
      orgId: viewer.orgId,
      actorId: viewer.id,
      action: accept ? "attendance.punch_accept" : "attendance.punch_reject",
      entityType: "attendance_day",
      entityId: punch.dayId,
      changes: { punchId, userId: punch.userId, type: punch.type, flags: punch.flags },
      source: "WEB",
      notify: [punch.userId],
    });
    return { ok: true as const };
  });
}
