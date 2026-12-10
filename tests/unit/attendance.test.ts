/** SPEC.md §15: punch order, office radius, day minutes, flags and entrance codes. */
import { describe, expect, it } from "vitest";
import {
  canPunch,
  computeDay,
  distanceM,
  geofence,
  MAX_ACCURACY_M,
  nextPunches,
  punchFlags,
  validCoordinates,
  type PunchType,
} from "@/lib/domain/attendance";
import {
  CODE_STEP_MS,
  codeExpiresAt,
  codeStep,
  entranceCode,
  verifyEntranceCode,
} from "@/lib/domain/attendance-code";
import { atLocal } from "@/lib/domain/working-time";

const OFFICE = { latitude: 9.0108, longitude: 38.7613 };
/** About 111 m per 0.001° of latitude. */
const north = (metres: number) => ({
  latitude: OFFICE.latitude + metres / 111_195,
  longitude: OFFICE.longitude,
});

describe("punch order (§15.1)", () => {
  it("starts with clock in and nothing else", () => {
    expect(nextPunches([])).toEqual(["CLOCK_IN"]);
    for (const t of ["LUNCH_OUT", "LUNCH_IN", "CLOCK_OUT"] as PunchType[])
      expect(canPunch([], t)).toBe(false);
  });

  it("allows lunch or going home after clocking in", () => {
    expect(nextPunches(["CLOCK_IN"])).toEqual(["LUNCH_OUT", "CLOCK_OUT"]);
    expect(canPunch(["CLOCK_IN"], "CLOCK_IN")).toBe(false);
    expect(canPunch(["CLOCK_IN"], "LUNCH_IN")).toBe(false);
  });

  it("requires coming back from lunch before clocking out", () => {
    expect(nextPunches(["CLOCK_IN", "LUNCH_OUT"])).toEqual(["LUNCH_IN"]);
    expect(nextPunches(["CLOCK_IN", "LUNCH_OUT", "LUNCH_IN"])).toEqual(["CLOCK_OUT"]);
    expect(canPunch(["CLOCK_IN", "LUNCH_OUT", "LUNCH_IN"], "LUNCH_OUT")).toBe(false);
  });

  it("allows nothing after clocking out", () => {
    expect(nextPunches(["CLOCK_IN", "CLOCK_OUT"])).toEqual([]);
    expect(nextPunches(["CLOCK_IN", "LUNCH_OUT", "LUNCH_IN", "CLOCK_OUT"])).toEqual([]);
  });
});

describe("distance and coordinates", () => {
  it("measures metres between two points", () => {
    expect(distanceM(OFFICE, OFFICE)).toBe(0);
    expect(distanceM(OFFICE, north(100))).toBeCloseTo(100, 0);
    // Addis Ababa to Harar is roughly 360 km in a straight line.
    const km = distanceM(OFFICE, { latitude: 9.312, longitude: 42.118 }) / 1000;
    expect(km).toBeGreaterThan(350);
    expect(km).toBeLessThan(380);
  });

  it("rejects coordinates that are not on Earth", () => {
    expect(validCoordinates(OFFICE)).toBe(true);
    expect(validCoordinates({ latitude: 91, longitude: 0 })).toBe(false);
    expect(validCoordinates({ latitude: 0, longitude: -181 })).toBe(false);
    expect(validCoordinates({ latitude: Number.NaN, longitude: 0 })).toBe(false);
  });
});

describe("office radius (§15.2)", () => {
  const RADIUS = 100;
  const LIMIT = 100;

  it("accepts a good reading inside the radius with no flags", () => {
    expect(geofence(40, 12, RADIUS, LIMIT)).toEqual({ ok: true, flags: [] });
    expect(geofence(100, 0, RADIUS, LIMIT)).toEqual({ ok: true, flags: [] });
  });

  it("refuses a reading that is clearly outside", () => {
    // 300 m away, sure to within 50 m: at best 250 m from the pin.
    expect(geofence(300, 50, RADIUS, LIMIT)).toEqual({ ok: false, reason: "OUTSIDE" });
    expect(geofence(100.1, 0, RADIUS, LIMIT)).toEqual({ ok: false, reason: "OUTSIDE" });
  });

  it("accepts and flags a reading inside only thanks to its uncertainty", () => {
    expect(geofence(130, 40, RADIUS, LIMIT)).toEqual({ ok: true, flags: ["edge_of_radius"] });
  });

  it("accepts and flags weak accuracy", () => {
    expect(geofence(50, 180, RADIUS, LIMIT)).toEqual({ ok: true, flags: ["weak_accuracy"] });
    expect(geofence(200, 180, RADIUS, LIMIT)).toEqual({
      ok: true,
      flags: ["weak_accuracy", "edge_of_radius"],
    });
  });

  it("refuses a reading too vague to mean anything, however far away", () => {
    expect(geofence(10, MAX_ACCURACY_M + 1, RADIUS, LIMIT)).toEqual({
      ok: false,
      reason: "IMPRECISE",
    });
    // Without this a phone 5 km away reporting ±6 km would pass as "weak".
    expect(geofence(5000, 6000, RADIUS, LIMIT)).toEqual({ ok: false, reason: "IMPRECISE" });
    expect(geofence(Number.NaN, 10, RADIUS, LIMIT)).toEqual({ ok: false, reason: "IMPRECISE" });
    expect(geofence(10, -1, RADIUS, LIMIT)).toEqual({ ok: false, reason: "IMPRECISE" });
  });
});

describe("day minutes (§15.5)", () => {
  const TZ = "Africa/Addis_Ababa";
  const at = (date: string, hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number) as [number, number];
    return atLocal(date, h * 60 + m, TZ);
  };
  const day = (
    times: Partial<Record<PunchType, string>>,
    opts: { graceMin?: number; off?: boolean } = {},
  ) =>
    computeDay({
      punches: (Object.entries(times) as [PunchType, string][]).map(([type, t]) => ({
        type,
        at: at("2026-12-14", t),
      })),
      scheduledStart: opts.off ? null : at("2026-12-14", "09:00"),
      scheduledEnd: opts.off ? null : at("2026-12-14", "17:30"),
      graceMin: opts.graceMin ?? 10,
    });

  it("a normal day with lunch", () => {
    expect(
      day({ CLOCK_IN: "08:55", LUNCH_OUT: "12:30", LUNCH_IN: "13:25", CLOCK_OUT: "17:30" }),
    ).toEqual({
      lateMin: 0,
      earlyLeaveMin: 0,
      lunchMin: 55,
      workedMin: 515 - 55,
      overtimeMin: 0,
      complete: true,
    });
  });

  it("inside the grace period is not late; past it, late counts from the scheduled start", () => {
    expect(day({ CLOCK_IN: "09:10", CLOCK_OUT: "17:30" }).lateMin).toBe(0);
    expect(day({ CLOCK_IN: "09:11", CLOCK_OUT: "17:30" }).lateMin).toBe(11);
    expect(day({ CLOCK_IN: "09:05", CLOCK_OUT: "17:30" }, { graceMin: 0 }).lateMin).toBe(5);
  });

  it("early leave and overtime are measured against the scheduled end", () => {
    expect(day({ CLOCK_IN: "09:00", CLOCK_OUT: "16:45" })).toMatchObject({
      earlyLeaveMin: 45,
      overtimeMin: 0,
    });
    expect(day({ CLOCK_IN: "09:00", CLOCK_OUT: "19:00" })).toMatchObject({
      earlyLeaveMin: 0,
      overtimeMin: 90,
    });
  });

  it("a day without lunch is complete; a lunch without a return is not", () => {
    expect(day({ CLOCK_IN: "09:00", CLOCK_OUT: "17:30" })).toMatchObject({
      complete: true,
      lunchMin: 0,
      workedMin: 510,
    });
    expect(day({ CLOCK_IN: "09:00", LUNCH_OUT: "12:00" })).toMatchObject({
      complete: false,
      lunchMin: 0,
      workedMin: 0,
    });
  });

  it("on a day off, nobody is late and all worked time is overtime", () => {
    expect(day({ CLOCK_IN: "11:00", CLOCK_OUT: "14:00" }, { off: true })).toEqual({
      lateMin: 0,
      earlyLeaveMin: 0,
      lunchMin: 0,
      workedMin: 180,
      overtimeMin: 180,
      complete: true,
    });
  });

  it("overtime never exceeds the time worked when someone comes in after hours", () => {
    expect(day({ CLOCK_IN: "19:18", CLOCK_OUT: "20:00" })).toMatchObject({
      workedMin: 42,
      overtimeMin: 42,
    });
  });

  it("a night shift across midnight is one day", () => {
    const t = computeDay({
      punches: [
        { type: "CLOCK_IN", at: at("2026-12-14", "22:00") },
        { type: "CLOCK_OUT", at: at("2026-12-15", "06:00") },
      ],
      scheduledStart: at("2026-12-14", "22:00"),
      scheduledEnd: at("2026-12-15", "06:00"),
      graceMin: 10,
    });
    expect(t).toMatchObject({ workedMin: 480, lateMin: 0, earlyLeaveMin: 0, overtimeMin: 0 });
  });

  it("counts real minutes across a daylight-saving change", () => {
    // Europe/Berlin, 2026-03-29: 02:00 jumps to 03:00, so 01:00 → 05:00 is three hours.
    const berlin = (hhmm: number) => atLocal("2026-03-29", hhmm, "Europe/Berlin");
    const t = computeDay({
      punches: [
        { type: "CLOCK_IN", at: berlin(60) },
        { type: "CLOCK_OUT", at: berlin(300) },
      ],
      scheduledStart: null,
      scheduledEnd: null,
      graceMin: 10,
    });
    expect(t.workedMin).toBe(180);
  });
});

describe("review flags (§15.6)", () => {
  const now = new Date("2026-12-14T06:00:00Z");
  const base = {
    type: "CLOCK_IN" as PunchType,
    reading: { ...OFFICE, at: now },
    earlier: [],
    scheduledStart: new Date("2026-12-14T06:00:00Z"),
    scheduledEnd: new Date("2026-12-14T14:30:00Z"),
    lunchMaxMin: 90,
  };
  const ago = (min: number) => new Date(now.getTime() - min * 60_000);

  it("an ordinary punch has no flags", () => {
    expect(punchFlags(base)).toEqual([]);
    expect(punchFlags({ ...base, earlier: [{ ...north(15), at: ago(600) }] })).toEqual([]);
  });

  it("flags the same coordinates five punches running", () => {
    const same = [1, 2, 3, 4, 5].map((d) => ({ ...OFFICE, at: ago(d * 1440) }));
    expect(punchFlags({ ...base, earlier: same })).toEqual(["repeated_coordinates"]);
    expect(punchFlags({ ...base, earlier: same.slice(0, 4) })).toEqual([]);
    expect(
      punchFlags({
        ...base,
        earlier: [same[0]!, { ...north(3), at: ago(2000) }, ...same.slice(2)],
      }),
    ).toEqual([]);
  });

  it("flags travel no person could make", () => {
    // 20 km in 2 minutes.
    expect(punchFlags({ ...base, earlier: [{ ...north(20_000), at: ago(2) }] })).toEqual([
      "impossible_travel",
    ]);
    // 20 km in an hour is a taxi.
    expect(punchFlags({ ...base, earlier: [{ ...north(20_000), at: ago(60) }] })).toEqual([]);
    // Different corners of one building, seconds apart, are not travel.
    expect(punchFlags({ ...base, earlier: [{ ...north(80), at: ago(0) }] })).toEqual([]);
  });

  it("flags a punch far outside the scheduled day", () => {
    expect(
      punchFlags({ ...base, reading: { ...OFFICE, at: new Date("2026-12-14T01:00:00Z") } }),
    ).toEqual(["off_schedule"]);
    expect(
      punchFlags({
        ...base,
        type: "CLOCK_OUT",
        reading: { ...OFFICE, at: new Date("2026-12-14T19:00:00Z") },
      }),
    ).toEqual(["off_schedule"]);
    expect(
      punchFlags({
        ...base,
        scheduledStart: null,
        scheduledEnd: null,
        reading: { ...OFFICE, at: new Date("2026-12-14T01:00:00Z") },
      }),
    ).toEqual([]);
  });

  it("flags a long lunch on the way back only", () => {
    const back = { ...base, type: "LUNCH_IN" as PunchType, lunchOutAt: ago(91) };
    expect(punchFlags(back)).toEqual(["long_lunch"]);
    expect(punchFlags({ ...back, lunchOutAt: ago(90) })).toEqual([]);
    expect(punchFlags({ ...back, type: "CLOCK_OUT" })).toEqual([]);
  });
});

describe("entrance codes (§15.2)", () => {
  const SECRET = "office-secret";
  const ID = "0f0e0d0c-0b0a-4908-8706-050403020100";
  const t0 = new Date("2026-12-14T06:00:00Z");
  const later = (ms: number) => new Date(t0.getTime() + ms);

  it("changes every 30 seconds and differs by office and secret", () => {
    const code = entranceCode(SECRET, ID, codeStep(t0));
    expect(code).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(entranceCode(SECRET, ID, codeStep(later(CODE_STEP_MS - 1)))).toBe(code);
    expect(entranceCode(SECRET, ID, codeStep(later(CODE_STEP_MS)))).not.toBe(code);
    expect(entranceCode("other", ID, codeStep(t0))).not.toBe(code);
    expect(entranceCode(SECRET, ID.replace("0f", "1f"), codeStep(t0))).not.toBe(code);
    expect(codeExpiresAt(later(1234)).getTime()).toBe(t0.getTime() + CODE_STEP_MS);
  });

  it("accepts the current and the previous code, nothing older and nothing ahead", () => {
    const code = entranceCode(SECRET, ID, codeStep(t0));
    expect(verifyEntranceCode(SECRET, ID, code, t0)).toBe(true);
    expect(verifyEntranceCode(SECRET, ID, code, later(2 * CODE_STEP_MS - 1))).toBe(true);
    expect(verifyEntranceCode(SECRET, ID, code, later(2 * CODE_STEP_MS))).toBe(false);
    expect(verifyEntranceCode(SECRET, ID, code, later(-1))).toBe(false);
  });

  it("refuses a wrong, empty or other office's code", () => {
    const code = entranceCode(SECRET, ID, codeStep(t0));
    expect(verifyEntranceCode(SECRET, ID, "", t0)).toBe(false);
    expect(verifyEntranceCode(SECRET, ID, code.slice(0, -1) + "x", t0)).toBe(false);
    expect(verifyEntranceCode(SECRET, ID, code + "a", t0)).toBe(false);
    expect(verifyEntranceCode("other", ID, code, t0)).toBe(false);
  });
});
