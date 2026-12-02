/** Timer state machine (SPEC.md §5.3). The server owns state; durations use server time only. */
export type TimerState = "IDLE" | "RUNNING" | "PAUSED" | "STOPPED";
export type TimerEvent = "START" | "PAUSE" | "RESUME" | "STOP";

const TABLE: Record<TimerState, Partial<Record<TimerEvent, TimerState>>> = {
  IDLE: { START: "RUNNING" },
  RUNNING: { PAUSE: "PAUSED", STOP: "STOPPED" },
  PAUSED: { RESUME: "RUNNING", STOP: "STOPPED" },
  STOPPED: {},
};

export function nextTimerState(state: TimerState, event: TimerEvent): TimerState | null {
  return TABLE[state][event] ?? null;
}

export interface Segment {
  startedAt: Date;
  endedAt: Date | null;
}

/** Real elapsed milliseconds across segments (DST-safe: uses instants, not wall clock). */
export function elapsedMs(segments: readonly Segment[], now: Date): number {
  return segments.reduce(
    (sum, s) => sum + ((s.endedAt ?? now).getTime() - s.startedAt.getTime()),
    0,
  );
}

/**
 * Split a segment into per-local-day durations for reporting, using the timezone stored on
 * the segment. Returns { "YYYY-MM-DD": ms }.
 */
export function allocateByLocalDay(
  start: Date,
  end: Date,
  timeZone: string,
): Record<string, number> {
  const out: Record<string, number> = {};
  let cursor = start.getTime();
  const stop = end.getTime();
  while (cursor < stop) {
    const day = localDate(new Date(cursor), timeZone);
    const nextMidnight = nextLocalMidnight(new Date(cursor), timeZone).getTime();
    const sliceEnd = Math.min(nextMidnight, stop);
    out[day] = (out[day] ?? 0) + (sliceEnd - cursor);
    cursor = sliceEnd;
  }
  return out;
}

export function localDate(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/** First instant strictly after `d` whose local date differs from d's local date. */
function nextLocalMidnight(d: Date, timeZone: string): Date {
  const today = localDate(d, timeZone);
  // Step forward by hours until the local date changes, then binary-search the minute.
  let lo = d.getTime();
  let hi = lo + 3_600_000;
  while (localDate(new Date(hi), timeZone) === today) {
    lo = hi;
    hi += 3_600_000;
  }
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    if (localDate(new Date(mid), timeZone) === today) lo = mid;
    else hi = mid;
  }
  return new Date(hi - (hi % 1000));
}
