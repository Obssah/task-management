/**
 * Attendance rules (SPEC.md §15): the order of punches, the office radius, the minutes of a
 * day and the flags a manager reviews. Pure functions; the server supplies the clock.
 */
export type PunchType = "CLOCK_IN" | "LUNCH_OUT" | "LUNCH_IN" | "CLOCK_OUT";

export const PUNCH_TYPES: readonly PunchType[] = ["CLOCK_IN", "LUNCH_OUT", "LUNCH_IN", "CLOCK_OUT"];

export const PUNCH_LABEL: Record<PunchType, string> = {
  CLOCK_IN: "Clock in",
  LUNCH_OUT: "Leave for lunch",
  LUNCH_IN: "Back from lunch",
  CLOCK_OUT: "Clock out",
};

/** §15.1: lunch is optional, everything else is in order. */
const NEXT: Record<PunchType | "NONE", readonly PunchType[]> = {
  NONE: ["CLOCK_IN"],
  CLOCK_IN: ["LUNCH_OUT", "CLOCK_OUT"],
  LUNCH_OUT: ["LUNCH_IN"],
  LUNCH_IN: ["CLOCK_OUT"],
  CLOCK_OUT: [],
};

/** The punches allowed next, given the day's punches so far in the order they were made. */
export function nextPunches(done: readonly PunchType[]): readonly PunchType[] {
  return NEXT[done[done.length - 1] ?? "NONE"];
}

export function canPunch(done: readonly PunchType[], type: PunchType): boolean {
  return nextPunches(done).includes(type);
}

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export function validCoordinates(c: Coordinates): boolean {
  return (
    Number.isFinite(c.latitude) &&
    Number.isFinite(c.longitude) &&
    Math.abs(c.latitude) <= 90 &&
    Math.abs(c.longitude) <= 180
  );
}

const EARTH_M = 6_371_000;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distanceM(a: Coordinates, b: Coordinates): number {
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A reading vaguer than this says nothing about where the phone is (D77). */
export const MAX_ACCURACY_M = 500;

export type PunchFlag =
  | "weak_accuracy"
  | "edge_of_radius"
  | "repeated_coordinates"
  | "impossible_travel"
  | "off_schedule"
  | "long_lunch";

export type Geofence =
  { ok: true; flags: PunchFlag[] } | { ok: false; reason: "OUTSIDE" | "IMPRECISE" };

/**
 * §15.2: clearly outside (distance minus accuracy is more than the radius) is refused; a
 * reading too vague to mean anything is refused so the person tries again; a weak reading or
 * one that is only inside the radius thanks to its uncertainty is accepted and flagged.
 */
export function geofence(
  distance: number,
  accuracy: number,
  radius: number,
  accuracyLimit: number,
): Geofence {
  if (!Number.isFinite(distance) || !Number.isFinite(accuracy) || accuracy < 0)
    return { ok: false, reason: "IMPRECISE" };
  if (accuracy > MAX_ACCURACY_M) return { ok: false, reason: "IMPRECISE" };
  if (distance - accuracy > radius) return { ok: false, reason: "OUTSIDE" };
  const flags: PunchFlag[] = [];
  if (accuracy > accuracyLimit) flags.push("weak_accuracy");
  if (distance > radius) flags.push("edge_of_radius");
  return { ok: true, flags };
}

export interface PunchAt {
  type: PunchType;
  at: Date;
}

export interface DayInput {
  punches: readonly PunchAt[];
  /** Null on a day off (weekend, holiday, leave). */
  scheduledStart: Date | null;
  scheduledEnd: Date | null;
  graceMin: number;
}

export interface DayTotals {
  lateMin: number;
  earlyLeaveMin: number;
  lunchMin: number;
  workedMin: number;
  overtimeMin: number;
  /** Clocked in and out, and any lunch has both its punches. */
  complete: boolean;
}

const minutes = (from: Date, to: Date) =>
  Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));

/**
 * §15.5. Uses instants, so a day across midnight or a daylight-saving change is right.
 * Late counts from the scheduled start once the grace period has passed. On a day off all
 * worked time is overtime.
 */
export function computeDay(d: DayInput): DayTotals {
  const at = (t: PunchType) => d.punches.find((p) => p.type === t)?.at ?? null;
  const [cin, lout, lin, cout] = [at("CLOCK_IN"), at("LUNCH_OUT"), at("LUNCH_IN"), at("CLOCK_OUT")];
  const lunchMin = lout && lin ? minutes(lout, lin) : 0;
  const workedMin = cin && cout ? Math.max(0, minutes(cin, cout) - lunchMin) : 0;
  const scheduled = d.scheduledStart && d.scheduledEnd;
  // Someone who came in after the scheduled end has worked extra only since they came in.
  const extraFrom = cin && scheduled && cin > d.scheduledEnd! ? cin : d.scheduledEnd;
  const late = scheduled && cin ? minutes(d.scheduledStart!, cin) : 0;
  return {
    lateMin: late > d.graceMin ? late : 0,
    earlyLeaveMin: scheduled && cout ? minutes(cout, d.scheduledEnd!) : 0,
    lunchMin,
    workedMin,
    overtimeMin: scheduled ? (cout ? minutes(extraFrom!, cout) : 0) : workedMin,
    complete: !!cin && !!cout && !!lout === !!lin,
  };
}

export interface Reading extends Coordinates {
  at: Date;
}

/** Faster than this between two punches is not a person travelling. */
const MAX_SPEED_KMH = 150;
/** Phones in one building differ by less than this, so shorter hops are never "travel". */
const TRAVEL_MIN_M = 2_000;
/**
 * A satellite fix never repeats to seven decimals, but a Wi-Fi fix indoors can for a while, so
 * this takes more than a full day of identical readings.
 */
const REPEATS = 5;
/** A punch this far outside the scheduled day is worth a look. */
const OFF_SCHEDULE_MIN = 240;

export interface FlagInput {
  type: PunchType;
  reading: Reading;
  /** The person's earlier punches with a location, newest first. */
  earlier: readonly Reading[];
  scheduledStart: Date | null;
  scheduledEnd: Date | null;
  /** For LUNCH_IN: when lunch started. */
  lunchOutAt?: Date | null;
  lunchMaxMin: number;
}

/** §15.6 flags beyond the radius check. They never refuse a punch. */
export function punchFlags(f: FlagInput): PunchFlag[] {
  const flags: PunchFlag[] = [];
  const same = (r: Reading) =>
    r.latitude.toFixed(7) === f.reading.latitude.toFixed(7) &&
    r.longitude.toFixed(7) === f.reading.longitude.toFixed(7);
  if (f.earlier.length >= REPEATS && f.earlier.slice(0, REPEATS).every(same))
    flags.push("repeated_coordinates");

  const last = f.earlier[0];
  if (last) {
    const metres = distanceM(last, f.reading);
    const hours = (f.reading.at.getTime() - last.at.getTime()) / 3_600_000;
    if (metres > TRAVEL_MIN_M && (hours <= 0 || metres / 1000 / hours > MAX_SPEED_KMH))
      flags.push("impossible_travel");
  }

  if (f.scheduledStart && f.scheduledEnd) {
    const early = minutes(f.reading.at, f.scheduledStart);
    const lateBy = minutes(f.scheduledEnd, f.reading.at);
    if (early > OFF_SCHEDULE_MIN || lateBy > OFF_SCHEDULE_MIN) flags.push("off_schedule");
  }

  if (f.type === "LUNCH_IN" && f.lunchOutAt && minutes(f.lunchOutAt, f.reading.at) > f.lunchMaxMin)
    flags.push("long_lunch");
  return flags;
}
