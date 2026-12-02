/** Due dates (SPEC.md §3.1): date-only means end of that day in the workspace timezone. */
export function dueInstant(date: string, timeZone: string, time?: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = time ? (time.split(":").map(Number) as [number, number]) : [23, 59];
  const ss = time ? 0 : 59;
  const ms = time ? 0 : 999;
  // Treat the wall-clock time as UTC, then correct by the zone's offset at that moment.
  const guess = Date.UTC(y, m - 1, d, hh, mm, ss, ms);
  const offset = zoneOffsetMs(new Date(guess), timeZone);
  const first = guess - offset;
  const offset2 = zoneOffsetMs(new Date(first), timeZone);
  return new Date(guess - offset2);
}

export function isOverdue(due: Date, now: Date): boolean {
  return now.getTime() > due.getTime();
}

function zoneOffsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}
