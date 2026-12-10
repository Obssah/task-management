/** The organisation's attendance rules (SPEC.md §15.5): Admins change them, every change is audited. */
import { MAX_ACCURACY_M } from "@/lib/domain/attendance";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { attendanceGate, isAdmin, refuse, type AttendanceResult } from "./scope";

const SELECT = {
  attendanceGraceMin: true,
  attendanceLunchMaxMin: true,
  attendanceAccuracyM: true,
  attendanceAutoCloseMin: true,
  attendancePhotoDays: true,
} as const;

export interface AttendanceRules {
  graceMin: number;
  lunchMaxMin: number;
  accuracyM: number;
  autoCloseMin: number;
  photoDays: number;
}

/** Lowest and highest value of each rule, and how to say it is out of range. */
const RANGE: Record<keyof AttendanceRules, [number, number, string]> = {
  graceMin: [0, 120, "The grace period must be between 0 and 120 minutes."],
  lunchMaxMin: [15, 300, "The longest lunch must be between 15 and 300 minutes."],
  accuracyM: [10, MAX_ACCURACY_M, `Accuracy must be between 10 and ${MAX_ACCURACY_M} metres.`],
  autoCloseMin: [30, 720, "Days must close between 30 and 720 minutes after the scheduled end."],
  photoDays: [1, 365, "Photos must be kept between 1 and 365 days."],
};

/** Null for anyone but an Admin, or when attendance is off. */
export async function attendanceRules(user: CurrentUser): Promise<AttendanceRules | null> {
  if ((await attendanceGate(user)) || !isAdmin(user)) return null;
  const o = await prisma.organization.findUniqueOrThrow({
    where: { id: user.orgId },
    select: SELECT,
  });
  return {
    graceMin: o.attendanceGraceMin,
    lunchMaxMin: o.attendanceLunchMaxMin,
    accuracyM: o.attendanceAccuracyM,
    autoCloseMin: o.attendanceAutoCloseMin,
    photoDays: o.attendancePhotoDays,
  };
}

/** New rules count from the next punch on; days already worked out keep their minutes. */
export async function saveAttendanceRules(
  user: CurrentUser,
  input: AttendanceRules,
): Promise<AttendanceResult> {
  const gate = await attendanceGate(user);
  if (gate) return gate;
  const before = await attendanceRules(user);
  if (!before) return refuse("Only Admins change the attendance rules.", "FORBIDDEN");
  for (const [key, [min, max, problem]] of Object.entries(RANGE)) {
    const v = input[key as keyof AttendanceRules];
    if (!Number.isInteger(v) || v < min || v > max) return refuse(problem, "INVALID");
  }
  await prisma.$transaction(async (tx) => {
    await tx.organization.update({
      where: { id: user.orgId },
      data: {
        attendanceGraceMin: input.graceMin,
        attendanceLunchMaxMin: input.lunchMaxMin,
        attendanceAccuracyM: input.accuracyM,
        attendanceAutoCloseMin: input.autoCloseMin,
        attendancePhotoDays: input.photoDays,
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      actorId: user.id,
      action: "attendance.rules",
      entityType: "organization",
      entityId: user.orgId,
      changes: { from: { ...before }, to: { ...input } },
      source: "WEB",
    });
  });
  return { ok: true };
}
