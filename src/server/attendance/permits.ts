/**
 * Field permits (SPEC.md §15.4): a reporting manager or an Admin lets a person punch away
 * from the office on a range of dates. The passkey, the photo and the recorded location are
 * still required; only the entrance code and the office radius are left out.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { localDate } from "@/lib/domain/timer";
import { addDays } from "@/lib/domain/working-time";
import { isUuid } from "../access";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import {
  attendanceGate,
  canManageAttendance,
  daysBetween,
  isDate,
  managedPeople,
  refuse,
  type AttendanceResult,
} from "./scope";

type Db = Prisma.TransactionClient | PrismaClient;

/** One permit covers at most this many days, so field work is looked at again each month. */
export const PERMIT_MAX_DAYS = 31;

export interface PermitInput {
  userId: string;
  startDate: string;
  endDate: string;
  reason: string;
}

const PERMIT = {
  id: true,
  userId: true,
  startDate: true,
  endDate: true,
  reason: true,
  grantedById: true,
  createdAt: true,
} as const;

/** Does a permit that is still in force cover one of these local dates? */
export async function hasPermit(db: Db, userId: string, dates: readonly string[]) {
  if (dates.length === 0) return false;
  const found = await db.fieldPermit.findFirst({
    where: {
      userId,
      revokedAt: null,
      OR: dates.map((d) => ({ startDate: { lte: d }, endDate: { gte: d } })),
    },
    select: { id: true },
  });
  return found !== null;
}

/**
 * Grant a permit. Nobody grants their own, except the Super Admin, who has nobody above
 * them; it is in the audit log either way.
 */
export async function grantPermit(
  viewer: CurrentUser,
  input: PermitInput,
  now = new Date(),
): Promise<AttendanceResult<{ id: string }>> {
  const gate = await attendanceGate(viewer);
  if (gate) return gate;
  if (typeof input.userId !== "string" || !isUuid(input.userId))
    return refuse("Person not found.", "NOT_FOUND");
  const own = input.userId === viewer.id;
  if (own ? viewer.orgRole !== "SUPER_ADMIN" : !(await canManageAttendance(viewer, input.userId)))
    return refuse(
      own ? "Someone else has to grant your field permit." : "Person not found.",
      own ? "FORBIDDEN" : "NOT_FOUND",
    );
  const person = await prisma.user.findUniqueOrThrow({
    where: { id: input.userId },
    select: { timezone: true, orgRole: true, deactivatedAt: true },
  });
  if (person.orgRole === "GUEST" || person.deactivatedAt)
    return refuse("Person not found.", "NOT_FOUND");

  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500)
    return refuse("Say where the person will be working, in a few words.", "INVALID");
  if (!isDate(input.startDate) || !isDate(input.endDate) || input.endDate < input.startDate)
    return refuse("Choose a first and a last day.", "INVALID");
  if (daysBetween(input.startDate, input.endDate) >= PERMIT_MAX_DAYS)
    return refuse(`A permit covers at most ${PERMIT_MAX_DAYS} days.`, "INVALID");
  // Yesterday is allowed for a night shift that is still open; older days need a correction.
  if (input.endDate < addDays(localDate(now, person.timezone), -1))
    return refuse("Those days have passed. Use a correction instead.", "INVALID");

  return prisma.$transaction(async (tx) => {
    const permit = await tx.fieldPermit.create({
      data: {
        orgId: viewer.orgId,
        userId: input.userId,
        startDate: input.startDate,
        endDate: input.endDate,
        reason,
        grantedById: viewer.id,
      },
    });
    await recordEvent(tx, {
      orgId: viewer.orgId,
      actorId: viewer.id,
      action: "attendance.permit_grant",
      entityType: "field_permit",
      entityId: permit.id,
      changes: {
        userId: input.userId,
        startDate: input.startDate,
        endDate: input.endDate,
        reason,
      },
      source: "WEB",
      notify: [input.userId],
    });
    return { ok: true as const, id: permit.id };
  });
}

/** End a permit now. Punches already made under it stay. */
export async function revokePermit(
  viewer: CurrentUser,
  permitId: string,
  now = new Date(),
): Promise<AttendanceResult> {
  const gate = await attendanceGate(viewer);
  if (gate) return gate;
  const permit = isUuid(permitId)
    ? await prisma.fieldPermit.findFirst({ where: { id: permitId, orgId: viewer.orgId } })
    : null;
  if (!permit || permit.userId === viewer.id || !(await canManageAttendance(viewer, permit.userId)))
    return refuse("Permit not found.", "NOT_FOUND");
  return prisma.$transaction(async (tx) => {
    const done = await tx.fieldPermit.updateMany({
      where: { id: permitId, revokedAt: null },
      data: { revokedAt: now, revokedById: viewer.id },
    });
    if (done.count === 0) return refuse("This permit has already ended.", "CONFLICT");
    await recordEvent(tx, {
      orgId: viewer.orgId,
      actorId: viewer.id,
      action: "attendance.permit_revoke",
      entityType: "field_permit",
      entityId: permitId,
      changes: { userId: permit.userId, startDate: permit.startDate, endDate: permit.endDate },
      source: "WEB",
      notify: [permit.userId],
    });
    return { ok: true as const };
  });
}

/** Permits that have not ended: the viewer's own, and those of the people they manage. */
export async function listPermits(viewer: CurrentUser, now = new Date()) {
  if (await attendanceGate(viewer)) return { mine: [], team: [] };
  const people = await managedPeople(viewer);
  const names = new Map(people.map((p) => [p.id, p.name]));
  // A day behind the server's date, so no timezone's "today" is cut off.
  const from = addDays(now.toISOString().slice(0, 10), -1);
  const rows = await prisma.fieldPermit.findMany({
    where: {
      orgId: viewer.orgId,
      revokedAt: null,
      endDate: { gte: from },
      userId: { in: [viewer.id, ...names.keys()] },
    },
    select: PERMIT,
    orderBy: [{ startDate: "asc" }, { createdAt: "asc" }],
  });
  return {
    mine: rows.filter((r) => r.userId === viewer.id),
    team: rows
      .filter((r) => r.userId !== viewer.id && names.has(r.userId))
      .map((r) => ({ ...r, person: names.get(r.userId)! })),
  };
}
