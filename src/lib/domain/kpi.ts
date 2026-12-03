/**
 * KPI maths (SPEC.md §9). Pure functions over facts the server has already scoped to what the
 * viewer may see; nothing here touches the database.
 *
 * Definitions, as the spec words them:
 * - completion rate = completed / (completed + still open), among tasks due in the period
 * - on-time rate = completed on or before due / completed with a due date
 * - cycle time = first ACTIVE → DONE, with and without time PAUSED
 * - lead time = created → DONE
 * - reopen rate = reopened / completed
 * - throughput = done per week
 * - estimate accuracy = logged / baseline, on completed tasks with both
 * - utilisation = logged / scheduled working hours, excluding holidays and leave
 */
import { addDays } from "./working-time";

export type Category = "NOT_STARTED" | "ACTIVE" | "REVIEW" | "PAUSED" | "DONE" | "CANCELLED";

export interface StatusChange {
  at: Date;
  toCategory: Category;
}

const MIN = 60_000;
const minutes = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / MIN));

/**
 * What a task's status history says about it. `changes` in time order, the first being its
 * creation. Cycle time runs from the first move into an active status to the last move into
 * done; `activeMin` leaves out the time paused in between. Time paused (blocked or on hold)
 * counts up to `until` for a task that is still paused.
 */
export function timeline(changes: readonly StatusChange[], until: Date) {
  let firstActive: Date | null = null;
  let lastDone: Date | null = null;
  let reopens = 0;
  let pausedMin = 0;
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i]!;
    const prev = changes[i - 1];
    if (!firstActive && c.toCategory === "ACTIVE") firstActive = c.at;
    if (c.toCategory === "DONE") lastDone = c.at;
    if (prev?.toCategory === "DONE" && c.toCategory !== "DONE") reopens++;
    if (c.toCategory === "PAUSED") pausedMin += minutes(c.at, changes[i + 1]?.at ?? until);
  }
  const done = changes.at(-1)?.toCategory === "DONE" ? lastDone : null;
  let cycleMin: number | null = null;
  let activeMin: number | null = null;
  if (firstActive && done && done >= firstActive) {
    cycleMin = minutes(firstActive, done);
    let pausedInCycle = 0;
    for (let i = 0; i < changes.length; i++) {
      const c = changes[i]!;
      if (c.toCategory !== "PAUSED") continue;
      const start = c.at < firstActive ? firstActive : c.at;
      const endRaw = changes[i + 1]?.at ?? done;
      const end = endRaw > done ? done : endRaw;
      if (end > start) pausedInCycle += minutes(start, end);
    }
    activeMin = Math.max(0, cycleMin - pausedInCycle);
  }
  return { cycleMin, activeMin, reopens, pausedMin };
}

/** A rate as a fraction 0–1, or null when there is nothing to divide by. */
export const rate = (n: number, d: number): number | null => (d > 0 ? n / d : null);

export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** One completed task, as the nightly snapshot records it. */
export interface TaskFact {
  completedAt: Date;
  dueAt: Date | null;
  leadMin: number;
  cycleMin: number | null;
  cycleActiveMin: number | null;
  baselineMin: number | null;
  estimateMin: number | null;
  loggedMin: number;
}

export interface Period {
  /** Local dates, inclusive. */
  from: string;
  to: string;
}

export function daysIn(p: Period): number {
  const a = Date.parse(`${p.from}T00:00:00Z`);
  const b = Date.parse(`${p.to}T00:00:00Z`);
  return Math.max(1, Math.round((b - a) / 86_400_000) + 1);
}

/** The period of the same length just before `p` (for "compare with previous period"). */
export function previousPeriod(p: Period): Period {
  const n = daysIn(p);
  return { from: addDays(p.from, -n), to: addDays(p.from, -1) };
}

export const isOnTime = (f: Pick<TaskFact, "completedAt" | "dueAt">) =>
  f.dueAt !== null && f.completedAt.getTime() <= f.dueAt.getTime();

export interface DeliveryInput {
  facts: readonly TaskFact[];
  /** Tasks due in the period: done (whenever) and still open. */
  dueDone: number;
  dueOpen: number;
  /** Reopens that happened in the period. */
  reopens: number;
  period: Period;
}

export interface DeliveryKpis {
  completed: number;
  completionRate: number | null;
  onTimeRate: number | null;
  cycleMedianMin: number | null;
  cycleActiveMedianMin: number | null;
  leadMedianMin: number | null;
  reopenRate: number | null;
  throughputPerWeek: number;
  estimateAccuracy: number | null;
  overrunCount: number;
  overrunRate: number | null;
}

export function delivery(input: DeliveryInput): DeliveryKpis {
  const { facts } = input;
  const withDue = facts.filter((f) => f.dueAt);
  const withBoth = facts.filter((f) => f.baselineMin && f.loggedMin > 0);
  const baseline = withBoth.reduce((s, f) => s + f.baselineMin!, 0);
  const logged = withBoth.reduce((s, f) => s + f.loggedMin, 0);
  const estimated = facts.filter((f) => f.estimateMin);
  const overruns = estimated.filter((f) => f.loggedMin > f.estimateMin!).length;
  const num = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
  return {
    completed: facts.length,
    completionRate: rate(input.dueDone, input.dueDone + input.dueOpen),
    onTimeRate: rate(withDue.filter(isOnTime).length, withDue.length),
    cycleMedianMin: median(num(facts.map((f) => f.cycleMin))),
    cycleActiveMedianMin: median(num(facts.map((f) => f.cycleActiveMin))),
    leadMedianMin: median(facts.map((f) => f.leadMin)),
    reopenRate: rate(input.reopens, facts.length),
    throughputPerWeek: (facts.length * 7) / daysIn(input.period),
    estimateAccuracy: rate(logged, baseline),
    overrunCount: overruns,
    overrunRate: rate(overruns, estimated.length),
  };
}

/** Scheduled working minutes of one person over a period (§9 utilisation). */
export function scheduledMinutes(
  p: Period,
  s: { days: readonly number[]; startMin: number; endMin: number },
  off: ReadonlySet<string>,
): number {
  const perDay = Math.max(0, s.endMin - s.startMin);
  let total = 0;
  for (let d = p.from; d <= p.to; d = addDays(d, 1)) {
    const [y, m, dd] = d.split("-").map(Number) as [number, number, number];
    const dow = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
    if (s.days.includes(dow) && !off.has(d)) total += perDay;
  }
  return total;
}

/** Monday of the week a local date is in. */
export function weekOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDays(date, -((dow + 6) % 7));
}

/** Count per week (Monday-keyed) over a period, with empty weeks filled in. */
export function perWeek(days: readonly string[], p: Period): { week: string; count: number }[] {
  const counts = new Map<string, number>();
  for (let w = weekOf(p.from); w <= p.to; w = addDays(w, 7)) counts.set(w, 0);
  for (const d of days) {
    const w = weekOf(d);
    if (counts.has(w)) counts.set(w, counts.get(w)! + 1);
  }
  return [...counts].map(([week, count]) => ({ week, count }));
}

/** §9 overdue ageing buckets, in days overdue. */
export const AGEING = [
  { label: "1–3 days", max: 3 },
  { label: "4–7 days", max: 7 },
  { label: "8–14 days", max: 14 },
  { label: "15–30 days", max: 30 },
  { label: "Over 30 days", max: Infinity },
] as const;

export function ageing(dueDates: readonly Date[], now: Date) {
  const out = AGEING.map((b) => ({ label: b.label, count: 0 }));
  for (const due of dueDates) {
    if (due >= now) continue;
    const days = Math.max(1, Math.ceil((now.getTime() - due.getTime()) / 86_400_000));
    const i = AGEING.findIndex((b) => days <= b.max);
    out[i]!.count++;
  }
  return out;
}

// --- Scorecard ---------------------------------------------------------------------------------

export const SCORE_COMPONENTS = [
  "onTime",
  "accuracy",
  "throughput",
  "reopen",
  "responsiveness",
] as const;
export type ScoreComponent = (typeof SCORE_COMPONENTS)[number];
export type Weights = Record<ScoreComponent, number>;

export const COMPONENT_LABEL: Record<ScoreComponent, string> = {
  onTime: "On time",
  accuracy: "Estimate accuracy",
  throughput: "Throughput",
  reopen: "Done right first time",
  responsiveness: "Follow-up responses",
};

export const DEFAULT_WEIGHTS: Weights = {
  onTime: 1,
  accuracy: 1,
  throughput: 1,
  reopen: 1,
  responsiveness: 1,
};

/** Reads stored weights, falling back to the defaults for anything missing or invalid. */
export function parseWeights(raw: unknown): Weights {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const w = { ...DEFAULT_WEIGHTS };
  for (const k of SCORE_COMPONENTS) {
    const v = o[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10) w[k] = v;
  }
  return w;
}

export interface ScoreInput {
  completed: number;
  onTimeRate: number | null;
  estimateAccuracy: number | null;
  throughputPerWeek: number;
  /** The median throughput per person in the same scope and period. */
  peerMedianThroughput: number | null;
  reopenRate: number | null;
  responseRate: number | null;
}

const clamp = (x: number) => Math.max(0, Math.min(100, x));

/**
 * Component scores, 0–100, each null when there is nothing to score it on:
 * - on time: the on-time rate
 * - accuracy: 100 at logged = baseline, losing a point per percent off either way
 * - throughput: 100 at or above the scope's median person, in proportion below it
 * - reopen: 100 minus the reopen rate
 * - responsiveness: the follow-up response rate
 */
export function components(i: ScoreInput): Record<ScoreComponent, number | null> {
  const pct = (r: number | null) => (r === null ? null : clamp(r * 100));
  return {
    onTime: pct(i.onTimeRate),
    accuracy:
      i.estimateAccuracy === null ? null : clamp(100 - Math.abs(i.estimateAccuracy - 1) * 100),
    throughput:
      i.peerMedianThroughput && i.peerMedianThroughput > 0
        ? clamp((i.throughputPerWeek / i.peerMedianThroughput) * 100)
        : null,
    reopen: i.reopenRate === null ? null : clamp(100 - i.reopenRate * 100),
    responsiveness: pct(i.responseRate),
  };
}

export type Score =
  | { shown: false; completed: number; minSample: number }
  | { shown: true; score: number; parts: Record<ScoreComponent, number | null> };

/**
 * §9 scorecard: the weighted mean of the components that have data. Hidden below the minimum
 * sample of completed tasks, so a handful of tasks never produces a verdict.
 */
export function scorecard(i: ScoreInput, weights: Weights, minSample: number): Score {
  if (i.completed < minSample) return { shown: false, completed: i.completed, minSample };
  const parts = components(i);
  let sum = 0;
  let wsum = 0;
  for (const k of SCORE_COMPONENTS) {
    const v = parts[k];
    if (v === null || weights[k] <= 0) continue;
    sum += v * weights[k];
    wsum += weights[k];
  }
  if (wsum === 0) return { shown: false, completed: i.completed, minSample };
  return { shown: true, score: Math.round(sum / wsum), parts };
}

/** Months (YYYY-MM) ending with the month of `to`, oldest first. */
export function monthsBack(to: string, n: number): string[] {
  const [y, m] = to.split("-").map(Number) as [number, number];
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

export function monthPeriod(month: string): Period {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** Change from the previous period, for the KPI tiles; null when either side is missing. */
export function delta(now: number | null, before: number | null): number | null {
  if (now === null || before === null) return null;
  return now - before;
}
