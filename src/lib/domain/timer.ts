/** Timer state machine (SPEC.md §5.3). The server owns state; durations use server time only. */
import { localParts } from "./working-time";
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

// ------------------------------------------------------------------ forgotten timers (§5.4)

export type TimerPromptKind = "LONG_RUN" | "END_OF_DAY";
export type AutoPause = "IDLE" | "LONG_RUN" | "END_OF_DAY" | "MAX_RUN";

/** Minutes a "Still working?" or end-of-day popup waits for an answer before pausing. */
export const PROMPT_GRACE_MIN = 10;

export interface RunningTimerFacts {
  /** Start of the current continuous run. */
  runStartedAt: Date;
  /** Last explicit confirmation: start, resume or an answered prompt. */
  lastConfirmedAt: Date;
  promptKind: TimerPromptKind | null;
  promptAt: Date | null;
  /** Local date the end-of-day prompt was last shown. */
  eodPromptDate: string | null;
}

export interface ForgottenTimerRules {
  now: Date;
  /** Last heartbeat from any of the person's tabs or devices; null if none recorded. */
  lastHeartbeat: Date | null;
  idleMin: number;
  longRunMin: number;
  maxRunMin: number;
  /** The person's working day, in their timezone. */
  timeZone: string;
  workDays: readonly number[];
  workEndMin: number;
  /** True when a tab is open (prompts are shown only while the app is open). */
  appOpen: boolean;
}

export type ForgottenTimerAction =
  | { type: "none" }
  | { type: "prompt"; kind: TimerPromptKind; at: Date }
  | { type: "pause"; reason: AutoPause; at: Date };

const MIN = 60_000;

/**
 * What the worker should do about one running timer right now. Order matters: the hard cap
 * first, then idleness, then an unanswered prompt, then new prompts.
 */
export function forgottenTimerAction(
  t: RunningTimerFacts,
  r: ForgottenTimerRules,
): ForgottenTimerAction {
  const now = r.now.getTime();
  const cap = t.runStartedAt.getTime() + r.maxRunMin * MIN;
  if (now >= cap) return { type: "pause", reason: "MAX_RUN", at: new Date(cap) };

  // Idle: nothing from any tab or device for N minutes. The time stops at the last sign of
  // life (or the last confirmation, if no heartbeat was ever seen in this run).
  const lastSeen = Math.max(r.lastHeartbeat?.getTime() ?? 0, t.lastConfirmedAt.getTime());
  if (now - lastSeen >= r.idleMin * MIN)
    return { type: "pause", reason: "IDLE", at: new Date(lastSeen) };

  if (t.promptKind && t.promptAt) {
    if (now - t.promptAt.getTime() >= PROMPT_GRACE_MIN * MIN)
      return { type: "pause", reason: t.promptKind, at: t.promptAt };
    return { type: "none" };
  }
  if (!r.appOpen) return { type: "none" };

  const local = localParts(r.now, r.timeZone);
  if (
    r.workDays.includes(local.dow) &&
    local.minutes >= r.workEndMin &&
    t.eodPromptDate !== local.date &&
    localDate(t.runStartedAt, r.timeZone) <= local.date
  )
    return { type: "prompt", kind: "END_OF_DAY", at: r.now };

  if (now - t.lastConfirmedAt.getTime() >= r.longRunMin * MIN)
    return { type: "prompt", kind: "LONG_RUN", at: r.now };
  return { type: "none" };
}

/**
 * After an automatic pause the person keeps or discards the time since their last confirmed
 * activity. Discarding ends the segment there (never before it started).
 */
export function discardEnd(segmentStart: Date, lastConfirmedAt: Date, pausedAt: Date): Date {
  const t = Math.min(
    pausedAt.getTime(),
    Math.max(segmentStart.getTime(), lastConfirmedAt.getTime()),
  );
  return new Date(t);
}

// ------------------------------------------------------------------ estimates (§5.5)

/** Thresholds crossed between two logged totals (ms), for an estimate in minutes. */
export function crossedThresholds(
  beforeMs: number,
  afterMs: number,
  estimateMin: number | null,
): (80 | 100)[] {
  if (!estimateMin || estimateMin <= 0) return [];
  const est = estimateMin * MIN;
  const out: (80 | 100)[] = [];
  for (const p of [80, 100] as const) {
    const line = (est * p) / 100;
    if (beforeMs < line && afterMs >= line) out.push(p);
  }
  return out;
}

export interface EstimateFigures {
  estimateMs: number | null;
  loggedMs: number;
  remainingMs: number | null;
  /** Rounded percent of the estimate used; null without an estimate. */
  percent: number | null;
  over: boolean;
}

export function estimateFigures(estimateMin: number | null, loggedMs: number): EstimateFigures {
  if (!estimateMin)
    return { estimateMs: null, loggedMs, remainingMs: null, percent: null, over: false };
  const estimateMs = estimateMin * MIN;
  return {
    estimateMs,
    loggedMs,
    remainingMs: estimateMs - loggedMs,
    percent: Math.round((loggedMs / estimateMs) * 100),
    over: loggedMs > estimateMs,
  };
}
