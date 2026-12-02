import { describe, expect, it } from "vitest";
import { allocateByLocalDay, elapsedMs, nextTimerState } from "@/lib/domain/timer";

describe("timer state machine §5.3", () => {
  it.each([
    ["IDLE", "START", "RUNNING"],
    ["RUNNING", "PAUSE", "PAUSED"],
    ["PAUSED", "RESUME", "RUNNING"],
    ["RUNNING", "STOP", "STOPPED"],
    ["PAUSED", "STOP", "STOPPED"],
  ] as const)("%s + %s → %s", (s, e, n) => {
    expect(nextTimerState(s, e)).toBe(n);
  });

  it.each([
    ["IDLE", "PAUSE"],
    ["IDLE", "STOP"],
    ["STOPPED", "START"],
    ["PAUSED", "PAUSE"],
    ["RUNNING", "START"],
  ] as const)("refuses %s + %s", (s, e) => {
    expect(nextTimerState(s, e)).toBeNull();
  });
});

describe("time maths", () => {
  it("sums segments, open segment runs to now", () => {
    const now = new Date("2026-01-01T12:00:00Z");
    expect(
      elapsedMs(
        [
          {
            startedAt: new Date("2026-01-01T10:00:00Z"),
            endedAt: new Date("2026-01-01T10:30:00Z"),
          },
          { startedAt: new Date("2026-01-01T11:30:00Z"), endedAt: null },
        ],
        now,
      ),
    ).toBe(60 * 60_000);
  });

  it("splits a segment across local midnight", () => {
    // 23:00 → 01:00 in Addis Ababa (UTC+3)
    const r = allocateByLocalDay(
      new Date("2026-03-10T20:00:00Z"),
      new Date("2026-03-10T22:00:00Z"),
      "Africa/Addis_Ababa",
    );
    expect(r).toEqual({ "2026-03-10": 3_600_000, "2026-03-11": 3_600_000 });
  });

  it("uses real elapsed time across a daylight-saving change", () => {
    // US spring forward 2026-03-08 02:00 local. 01:00 → 04:00 local is 2 real hours.
    const start = new Date("2026-03-08T06:00:00Z"); // 01:00 CST
    const end = new Date("2026-03-08T08:00:00Z"); // 04:00 CDT
    const r = allocateByLocalDay(start, end, "America/Chicago");
    expect(r).toEqual({ "2026-03-08": 2 * 3_600_000 });
  });
});
