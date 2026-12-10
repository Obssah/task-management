/**
 * The monthly attendance export (SPEC.md §15.7): Admins only. A summary line per person and
 * a line per day, with times in the timezone the day was worked in.
 */
import type { PdfSection } from "@/lib/pdf";
import { localParts } from "@/lib/domain/working-time";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { attendanceGate, isAdmin } from "./scope";

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const STATE: Record<string, string> = {
  OPEN: "Open",
  COMPLETE: "Complete",
  INCOMPLETE: "Incomplete",
  ABSENT: "Absent",
  LEAVE: "Leave",
  HOLIDAY: "Holiday",
};

const hhmm = (at: Date | undefined, timeZone: string) => {
  if (!at) return "";
  const m = localParts(at, timeZone).minutes;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

const hours = (min: number) => Math.round((min / 60) * 100) / 100;

export interface AttendanceExport {
  title: string;
  subtitle: string;
  sections: PdfSection[];
}

/** Null when the viewer may not have it: not an Admin, feature off, or no such month. */
export async function attendanceExport(
  viewer: CurrentUser,
  month: string,
): Promise<AttendanceExport | null> {
  if ((await attendanceGate(viewer)) || !isAdmin(viewer) || !MONTH.test(month)) return null;
  const days = await prisma.attendanceDay.findMany({
    where: { orgId: viewer.orgId, date: { startsWith: `${month}-` } },
    include: {
      punches: {
        where: { supersededById: null, reviewState: { not: "REJECTED" } },
        orderBy: { at: "asc" },
        select: { type: true, at: true, source: true, flags: true },
      },
    },
    orderBy: [{ date: "asc" }],
  });
  const people = await prisma.user.findMany({
    where: { id: { in: [...new Set(days.map((d) => d.userId))] } },
    select: { id: true, name: true },
  });
  const names = new Map(people.map((p) => [p.id, p.name]));
  const byName = (a: string, b: string) => (names.get(a) ?? "").localeCompare(names.get(b) ?? "");

  const totals = new Map<string, number[]>();
  const detail: (string | number | null)[][] = [];
  for (const d of [...days].sort(
    (a, b) => byName(a.userId, b.userId) || a.date.localeCompare(b.date),
  )) {
    const at = (t: string) => d.punches.find((p) => p.type === t)?.at;
    const field = d.punches.some((p) => p.source === "FIELD");
    const corrected = d.punches.some((p) => p.source === "CORRECTION");
    const notes = [field && "field", corrected && "corrected"].filter(Boolean).join(", ");
    detail.push([
      names.get(d.userId) ?? "",
      d.date,
      STATE[d.state] ?? d.state,
      hhmm(at("CLOCK_IN"), d.timezone),
      hhmm(at("LUNCH_OUT"), d.timezone),
      hhmm(at("LUNCH_IN"), d.timezone),
      hhmm(at("CLOCK_OUT"), d.timezone),
      d.lateMin,
      hours(d.workedMin),
      d.overtimeMin,
      notes,
    ]);
    const t = totals.get(d.userId) ?? [0, 0, 0, 0, 0, 0, 0, 0, 0];
    t[0]! += d.state === "COMPLETE" ? 1 : 0;
    t[1]! += d.state === "INCOMPLETE" ? 1 : 0;
    t[2]! += d.state === "ABSENT" ? 1 : 0;
    t[3]! += d.lateMin > 0 ? 1 : 0;
    t[4]! += d.lateMin;
    t[5]! += d.earlyLeaveMin;
    t[6]! += d.workedMin;
    t[7]! += d.overtimeMin;
    t[8]! += field ? 1 : 0;
    totals.set(d.userId, t);
  }

  const summary = [...totals.keys()].sort(byName).map((id) => {
    const t = totals.get(id)!;
    return [
      names.get(id) ?? "",
      t[0]!,
      t[1]!,
      t[2]!,
      t[3]!,
      t[4]!,
      t[5]!,
      hours(t[6]!),
      t[7]!,
      t[8]!,
    ];
  });

  return {
    title: `Attendance: ${month}`,
    subtitle: `${summary.length} people · ${days.length} days · rejected and replaced punches are left out`,
    sections: [
      {
        heading: "Summary by person",
        header: true,
        rows: [
          [
            "Person",
            "Complete days",
            "Incomplete",
            "Absent",
            "Late days",
            "Late min",
            "Early-leave min",
            "Worked hours",
            "Overtime min",
            "Field days",
          ],
          ...summary,
        ],
      },
      {
        heading: "Days",
        header: true,
        note: "Times are in the timezone of the person on that day.",
        rows: [
          [
            "Person",
            "Date",
            "Day",
            "In",
            "Lunch out",
            "Lunch back",
            "Out",
            "Late min",
            "Worked hours",
            "Overtime min",
            "Notes",
          ],
          ...detail,
        ],
      },
    ],
  };
}
