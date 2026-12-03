/**
 * Working time, quiet hours and leave (SPEC.md §7.3, §8.2, §14). All times are evaluated in
 * the person's own timezone; instants are plain Dates.
 */
import { dueInstant } from "./due";

export interface WorkSchedule {
  timeZone: string;
  /** 0 = Sunday … 6 = Saturday. */
  days: readonly number[];
  startMin: number;
  endMin: number;
  /** On leave until this instant. */
  awayUntil?: Date | null;
  /** Organisation holidays, as local dates (YYYY-MM-DD). Not working time. */
  holidays?: ReadonlySet<string>;
}

export interface Local {
  date: string;
  dow: number;
  minutes: number;
}

const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

// Building a formatter is far slower than using one (§12: staleness runs this per task).
const FORMATTERS = new Map<string, Intl.DateTimeFormat>();
const formatter = (timeZone: string) => {
  let f = FORMATTERS.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
    });
    FORMATTERS.set(timeZone, f);
  }
  return f;
};

export function localParts(at: Date, timeZone: string): Local {
  const parts = formatter(timeZone).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    dow: DOW[get("weekday")] ?? 0,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

const hhmm = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** The instant of a local wall-clock time on a local date. */
export function atLocal(date: string, minutes: number, timeZone: string): Date {
  return dueInstant(date, timeZone, hhmm(minutes));
}

function dowOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function isWorkingTime(at: Date, s: WorkSchedule): boolean {
  if (s.awayUntil && at < s.awayUntil) return false;
  const l = localParts(at, s.timeZone);
  if (s.holidays?.has(l.date)) return false;
  return s.days.includes(l.dow) && l.minutes >= s.startMin && l.minutes < s.endMin;
}

/** `at` itself when it is working time, otherwise the start of the next working period. */
export function nextWorkingTime(at: Date, s: WorkSchedule): Date {
  const from = s.awayUntil && at < s.awayUntil ? s.awayUntil : at;
  if (isWorkingTime(from, s)) return from;
  if (s.days.length === 0 || s.endMin <= s.startMin) return from; // no schedule: no deferral
  const start = localParts(from, s.timeZone).date;
  for (let i = 0; i < 400; i++) {
    const date = addDays(start, i);
    if (!s.days.includes(dowOf(date)) || s.holidays?.has(date)) continue;
    const open = atLocal(date, s.startMin, s.timeZone);
    const close = atLocal(date, s.endMin, s.timeZone);
    if (from < open) return open;
    if (from < close) return from;
  }
  return from;
}

/** Add working minutes: the clock only runs during working time (§7.3 response window). */
export function addWorkingMinutes(at: Date, minutes: number, s: WorkSchedule): Date {
  if (s.days.length === 0 || s.endMin <= s.startMin)
    return new Date(at.getTime() + minutes * 60_000);
  let cur = nextWorkingTime(at, s);
  let left = minutes * 60_000;
  for (let i = 0; i < 1000; i++) {
    const l = localParts(cur, s.timeZone);
    const close = atLocal(l.date, s.endMin, s.timeZone);
    const room = close.getTime() - cur.getTime();
    if (left <= room) return new Date(cur.getTime() + left);
    left -= room;
    cur = nextWorkingTime(close, s);
  }
  return cur;
}

/** Quiet hours may wrap past midnight (e.g. 22:00–07:00). Equal bounds = none. */
export function inQuietHours(
  at: Date,
  timeZone: string,
  startMin: number | null | undefined,
  endMin: number | null | undefined,
): boolean {
  if (startMin == null || endMin == null || startMin === endMin) return false;
  const m = localParts(at, timeZone).minutes;
  return startMin < endMin ? m >= startMin && m < endMin : m >= startMin || m < endMin;
}
