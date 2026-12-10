/**
 * What the person's own attendance screens show (SPEC.md §15.1, §15.3, §15.9): today, whether
 * they have accepted the notice, their phone, and whether a field permit covers today.
 */
import { localDate } from "@/lib/domain/timer";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { myDevices } from "./devices";
import { hasPermit } from "./permits";
import { attendanceToday, type TodayView } from "./punch";
import type { AttendanceResult } from "./scope";

export interface PhoneView {
  id: string;
  label: string;
  state: "ACTIVE" | "PENDING";
  synced: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface MyAttendance {
  today: TodayView;
  timezone: string;
  noticeAccepted: boolean;
  /** How long punch photos are kept, for the notice. */
  photoDays: number;
  active: PhoneView | null;
  pending: PhoneView | null;
  /** A field permit covers today, or the shift that is still open. */
  fieldToday: boolean;
}

export async function myAttendance(
  user: CurrentUser,
  now = new Date(),
): Promise<AttendanceResult<{ me: MyAttendance }>> {
  const today = await attendanceToday(user, now);
  if (!today.ok) return today;
  const open = today.day?.state === "OPEN" ? [today.day.date] : [];
  const [person, devices, fieldToday] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { attendanceNoticeAt: true, org: { select: { attendancePhotoDays: true } } },
    }),
    myDevices(user),
    hasPermit(prisma, user.id, [localDate(now, user.timezone), ...open]),
  ]);
  const phone = (state: "ACTIVE" | "PENDING"): PhoneView | null => {
    const d = devices.find((x) => x.state === state);
    return d
      ? {
          id: d.id,
          label: d.label,
          state,
          synced: d.synced,
          createdAt: d.createdAt.toISOString(),
          lastUsedAt: d.lastUsedAt?.toISOString() ?? null,
        }
      : null;
  };
  return {
    ok: true,
    me: {
      today,
      timezone: user.timezone,
      noticeAccepted: person.attendanceNoticeAt !== null,
      photoDays: person.org.attendancePhotoDays,
      active: phone("ACTIVE"),
      pending: phone("PENDING"),
      fieldToday,
    },
  };
}
