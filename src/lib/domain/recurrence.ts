/**
 * Recurrence (SPEC.md §3.4). Dates are local calendar dates (YYYY-MM-DD) in the workspace
 * timezone; the scheduler converts them to instants.
 */
export type Freq = "DAILY" | "WEEKLY" | "MONTHLY";

export interface RecurrenceRule {
  freq: Freq;
  /** Every n days / weeks / months. 1–365. */
  interval: number;
  /** WEEKLY only: ISO weekdays 1 (Mon) – 7 (Sun). Empty = same weekday as the first date. */
  weekdays?: readonly number[];
  /** MONTHLY only: day of month 1–31, clamped to the month’s length. */
  monthDay?: number;
}

export function parseRule(raw: unknown): RecurrenceRule | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.freq !== "DAILY" && r.freq !== "WEEKLY" && r.freq !== "MONTHLY") return null;
  const interval = Number(r.interval ?? 1);
  if (!Number.isInteger(interval) || interval < 1 || interval > 365) return null;
  const rule: RecurrenceRule = { freq: r.freq, interval };
  if (r.freq === "WEEKLY" && Array.isArray(r.weekdays)) {
    const days = [...new Set(r.weekdays.map(Number))]
      .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
      .sort();
    if (days.length) rule.weekdays = days;
  }
  if (r.freq === "MONTHLY" && r.monthDay != null) {
    const d = Number(r.monthDay);
    if (!Number.isInteger(d) || d < 1 || d > 31) return null;
    rule.monthDay = d;
  }
  return rule;
}

const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const isoWeekday = (d: Date) => ((d.getUTCDay() + 6) % 7) + 1;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** The first occurrence date strictly after `from`. */
export function nextOccurrence(from: string, rule: RecurrenceRule): string {
  const d = toDate(from);
  if (rule.freq === "DAILY") {
    d.setUTCDate(d.getUTCDate() + rule.interval);
    return fmt(d);
  }
  if (rule.freq === "WEEKLY") {
    const days = rule.weekdays?.length ? rule.weekdays : [isoWeekday(d)];
    const today = isoWeekday(d);
    // Later weekday in the same week, if any.
    const later = days.find((w) => w > today);
    if (later) {
      d.setUTCDate(d.getUTCDate() + (later - today));
      return fmt(d);
    }
    // Otherwise the first listed weekday, `interval` weeks on from this week’s Monday.
    d.setUTCDate(d.getUTCDate() - (today - 1) + 7 * rule.interval + (days[0]! - 1));
    return fmt(d);
  }
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + rule.interval;
  const target = new Date(Date.UTC(y, m, 1));
  const day = Math.min(
    rule.monthDay ?? d.getUTCDate(),
    daysInMonth(target.getUTCFullYear(), target.getUTCMonth()),
  );
  target.setUTCDate(day);
  return fmt(target);
}

export function describeRule(rule: RecurrenceRule): string {
  const names = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const every = (unit: string) =>
    rule.interval === 1 ? `Every ${unit}` : `Every ${rule.interval} ${unit}s`;
  if (rule.freq === "DAILY") return every("day");
  if (rule.freq === "WEEKLY")
    return `${every("week")}${rule.weekdays?.length ? ` on ${rule.weekdays.map((w) => names[w]).join(", ")}` : ""}`;
  return `${every("month")}${rule.monthDay ? ` on day ${rule.monthDay}` : ""}`;
}
