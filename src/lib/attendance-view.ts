/** Words and times for the attendance screens (SPEC.md §15). No server code: used in the browser. */
import type { PunchFlag, PunchType } from "@/lib/domain/attendance";
import { addDays, atLocal, localParts } from "@/lib/domain/working-time";
import { formatDuration } from "@/lib/utils";

/** "08:57" in the given time zone. */
export function clock(at: string | Date, timeZone: string): string {
  const m = localParts(new Date(at), timeZone).minutes;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

const dayFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
/** "2026-12-14" → "Mon, Dec 14". */
export const dayLabel = (date: string) => dayFmt.format(new Date(`${date}T00:00:00Z`));

const monthFmt = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
/** "2026-12" → "December 2026". */
export const monthLabel = (month: string) => monthFmt.format(new Date(`${month}-01T00:00:00Z`));

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Minutes as "7h 45m"; nothing for zero, so tables stay quiet. */
export const mins = (min: number) => (min > 0 ? formatDuration(min * 60_000) : "");

/**
 * A wall-clock time on a day, as the instant the server expects. `nextDay` is for a shift that
 * ended after midnight: the day belongs to the date of its clock in (§15.1).
 */
export function instantOn(date: string, hhmm: string, nextDay: boolean, timeZone: string): string {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return atLocal(nextDay ? addDays(date, 1) : date, h * 60 + m, timeZone).toISOString();
}

export const DAY_STATE: Record<string, string> = {
  OPEN: "Open",
  COMPLETE: "Complete",
  INCOMPLETE: "Incomplete",
  ABSENT: "Absent",
  LEAVE: "Leave",
  HOLIDAY: "Holiday",
};

/** Short names for table columns and timelines. */
export const PUNCH_SHORT: Record<PunchType, string> = {
  CLOCK_IN: "In",
  LUNCH_OUT: "Lunch",
  LUNCH_IN: "Back",
  CLOCK_OUT: "Out",
};

export const FLAG_TEXT: Record<PunchFlag, string> = {
  weak_accuracy: "Weak location reading",
  edge_of_radius: "At the edge of the office radius",
  repeated_coordinates: "Exactly the same location many times",
  impossible_travel: "Too far from the last punch for the time between",
  off_schedule: "Far outside the working hours",
  long_lunch: "Long lunch",
};
/** What a phone was registered from, from its browser's own description. */
export function deviceKind(userAgent: string | null): { name: string; phone: boolean } {
  const ua = userAgent ?? "";
  if (/iPhone/.test(ua)) return { name: "iPhone", phone: true };
  if (/Android/.test(ua)) return { name: "Android phone", phone: true };
  if (/iPad/.test(ua)) return { name: "iPad", phone: false };
  if (/Windows/.test(ua)) return { name: "Windows computer", phone: false };
  if (/Mac OS/.test(ua)) return { name: "Mac", phone: false };
  return { name: "Unknown device", phone: false };
}

export const flagText = (f: string) => FLAG_TEXT[f as PunchFlag] ?? f;
