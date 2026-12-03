/**
 * Manual entries, locks, projections and timesheets (SPEC.md §2.3, §5.5, §5.6). Pure functions:
 * instants are Dates, local dates are "YYYY-MM-DD" strings in the person's timezone.
 */
import { allocateByLocalDay, localDate } from "./timer";
import { addDays, addWorkingMinutes, atLocal, localParts, type WorkSchedule } from "./working-time";

const MIN = 60_000;

export interface Span {
  start: Date;
  end: Date;
}

export const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;

// ------------------------------------------------------------------ manual entries (§5.6)

export interface ManualInput {
  /** Local date, YYYY-MM-DD. */
  date: unknown;
  /** Local "HH:MM" pair, or a duration in minutes. */
  start?: unknown;
  end?: unknown;
  durationMin?: unknown;
  note?: unknown;
}

export type ManualResult =
  | {
      ok: true;
      date: string;
      start: Date | null;
      end: Date | null;
      durationMin: number;
      note: string | null;
    }
  | { ok: false; error: string };

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/**
 * Validates a manual entry. With start and end, returns the instants; with only a duration,
 * `start`/`end` are null and the caller places it in a free slot (placeDuration).
 */
export function validateManual(input: ManualInput, timeZone: string, now: Date): ManualResult {
  const date = typeof input.date === "string" ? input.date : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)))
    return { ok: false, error: "Choose a date." };
  const today = localDate(now, timeZone);
  if (date > today) return { ok: false, error: "Time can’t be logged for a future date." };
  const note =
    typeof input.note === "string" && input.note.trim() ? input.note.trim().slice(0, 500) : null;

  const s = typeof input.start === "string" ? input.start : "";
  const e = typeof input.end === "string" ? input.end : "";
  if (s || e) {
    if (!HHMM.test(s) || !HHMM.test(e))
      return { ok: false, error: "Enter start and end like 09:30." };
    if (toMin(e) <= toMin(s)) return { ok: false, error: "The end must be after the start." };
    const start = atLocal(date, toMin(s), timeZone);
    const end = atLocal(date, toMin(e), timeZone);
    if (end > now) return { ok: false, error: "Time can’t be logged in the future." };
    return {
      ok: true,
      date,
      start,
      end,
      durationMin: Math.round((end.getTime() - start.getTime()) / MIN),
      note,
    };
  }
  const d = Number(input.durationMin);
  if (!Number.isInteger(d) || d < 1 || d > 24 * 60)
    return { ok: false, error: "Enter a duration between 1 minute and 24 hours." };
  return { ok: true, date, start: null, end: null, durationMin: d, note };
}

/**
 * Earliest free slot of `durationMin` on a local date, from the start of the working day,
 * that overlaps nothing in `busy` and doesn't end in the future. Null when the day is full.
 */
export function placeDuration(
  date: string,
  durationMin: number,
  busy: readonly Span[],
  timeZone: string,
  dayStartMin: number,
  now: Date,
): Span | null {
  const dayEnd = atLocal(addDays(date, 1), 0, timeZone);
  const sorted = [...busy].sort((a, b) => a.start.getTime() - b.start.getTime());
  const tryFrom = [atLocal(date, dayStartMin, timeZone), atLocal(date, 0, timeZone)];
  for (const from of tryFrom) {
    let cursor = from;
    for (let i = 0; i <= sorted.length; i++) {
      const end = new Date(cursor.getTime() + durationMin * MIN);
      if (end > dayEnd || end > now) break;
      const clash = sorted.find((b) => overlaps({ start: cursor, end }, b));
      if (!clash) return { start: cursor, end };
      cursor = clash.end > cursor ? clash.end : cursor;
    }
  }
  return null;
}

/** §5.6: entries lock X days after their local date (null = never). */
export function isLocked(
  entryStart: Date,
  timeZone: string,
  lockDays: number | null,
  now: Date,
): boolean {
  if (lockDays == null) return false;
  return addDays(localDate(entryStart, timeZone), lockDays) < localDate(now, timeZone);
}

// ------------------------------------------------------------------ weeks

/** Monday of the local week containing `at`. */
export function weekStartOf(at: Date, timeZone: string): string {
  const l = localParts(at, timeZone);
  return addDays(l.date, -((l.dow + 6) % 7));
}

export const weekDates = (weekStart: string) =>
  Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

export function weekBounds(weekStart: string, timeZone: string): Span {
  return {
    start: atLocal(weekStart, 0, timeZone),
    end: atLocal(addDays(weekStart, 7), 0, timeZone),
  };
}

// ------------------------------------------------------------------ timesheet rows (§2.3)

export interface SheetEntry {
  start: Date;
  /** Null for a running timer: counted up to `now`. */
  end: Date | null;
  /** The timezone stored on the segment (§5.3: midnight split uses it). */
  timeZone: string;
  taskId: string;
  taskKey: string;
  taskTitle: string;
  /** True when the viewer may not see this task (restricted, not a member). */
  hidden: boolean;
  pending?: boolean;
}

export interface SheetRow {
  /** Task id, or "restricted" for the merged line. */
  id: string;
  key: string | null;
  title: string;
  /** Minutes per local date of the week. */
  days: Record<string, number>;
  total: number;
  pending: boolean;
}

export const RESTRICTED_ROW = "restricted";

/**
 * Minutes per task per day for one week. Tasks the viewer can't see are merged into one
 * "Restricted work" line with duration only (§2.3). Segments crossing midnight are split by
 * the timezone stored on the segment; daylight-saving uses real elapsed time.
 */
export function summarizeWeek(entries: readonly SheetEntry[], weekStart: string, now: Date) {
  const dates = new Set(weekDates(weekStart));
  const rows = new Map<string, SheetRow>();
  for (const e of entries) {
    const id = e.hidden ? RESTRICTED_ROW : e.taskId;
    const row =
      rows.get(id) ??
      ({
        id,
        key: e.hidden ? null : e.taskKey,
        title: e.hidden ? "Restricted work" : e.taskTitle,
        days: {},
        total: 0,
        pending: false,
      } satisfies SheetRow);
    const split = allocateByLocalDay(e.start, e.end ?? now, e.timeZone);
    for (const [day, ms] of Object.entries(split)) {
      if (!dates.has(day)) continue;
      row.days[day] = (row.days[day] ?? 0) + ms / MIN;
      row.total += ms / MIN;
    }
    row.pending ||= !!e.pending;
    if (row.total > 0 || !rows.has(id)) rows.set(id, row);
  }
  const list = [...rows.values()]
    .filter((r) => r.total > 0)
    .map((r) => ({
      ...r,
      total: Math.round(r.total),
      days: Object.fromEntries(Object.entries(r.days).map(([d, m]) => [d, Math.round(m)])),
    }))
    // Restricted work last, then by key.
    .sort((a, b) =>
      a.id === RESTRICTED_ROW
        ? 1
        : b.id === RESTRICTED_ROW
          ? -1
          : (a.key ?? "").localeCompare(b.key ?? ""),
    );
  const perDay: Record<string, number> = {};
  for (const d of dates) perDay[d] = list.reduce((s, r) => s + (r.days[d] ?? 0), 0);
  return { rows: list, perDay, total: list.reduce((s, r) => s + r.total, 0) };
}

// ------------------------------------------------------------------ projection (§5.5)

/**
 * When the remaining estimate would be used up, working only during the assignee's working
 * hours, outside holidays and leave. Null without a positive remaining estimate.
 */
export function projectedFinish(
  remainingMin: number | null,
  from: Date,
  s: WorkSchedule,
): Date | null {
  if (remainingMin == null || remainingMin <= 0) return null;
  return addWorkingMinutes(from, remainingMin, s);
}
