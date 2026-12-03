import { describe, expect, it } from "vitest";
import {
  isLocked,
  placeDuration,
  projectedFinish,
  summarizeWeek,
  validateManual,
  weekStartOf,
  type SheetEntry,
} from "@/lib/domain/time-entries";
import {
  allocateByLocalDay,
  crossedThresholds,
  discardEnd,
  estimateFigures,
  forgottenTimerAction,
  type ForgottenTimerRules,
  type RunningTimerFacts,
} from "@/lib/domain/timer";

const T = (iso: string) => new Date(iso);
const ADDIS = "Africa/Addis_Ababa"; // UTC+3, no DST

describe("forgotten timers §5.4", () => {
  const base: RunningTimerFacts = {
    runStartedAt: T("2026-12-01T06:00:00Z"), // 09:00 local
    lastConfirmedAt: T("2026-12-01T06:00:00Z"),
    promptKind: null,
    promptAt: null,
    eodPromptDate: null,
  };
  const rules = (now: string, extra: Partial<ForgottenTimerRules> = {}): ForgottenTimerRules => ({
    now: T(now),
    lastHeartbeat: T(now),
    idleMin: 15,
    longRunMin: 120,
    maxRunMin: 600,
    timeZone: ADDIS,
    workDays: [1, 2, 3, 4, 5],
    workEndMin: 17 * 60 + 30,
    appOpen: true,
    ...extra,
  });

  it("does nothing while active and within limits", () => {
    expect(forgottenTimerAction(base, rules("2026-12-01T07:00:00Z"))).toEqual({ type: "none" });
  });

  it("asks 'Still working?' after M minutes since the last confirmation", () => {
    const a = forgottenTimerAction(base, rules("2026-12-01T08:00:00Z"));
    expect(a).toEqual({ type: "prompt", kind: "LONG_RUN", at: T("2026-12-01T08:00:00Z") });
  });

  it("asks only while the app is open", () => {
    expect(forgottenTimerAction(base, rules("2026-12-01T08:00:00Z", { appOpen: false }))).toEqual({
      type: "none",
    });
  });

  it("an unanswered prompt pauses at the prompt time after 10 minutes", () => {
    const t = { ...base, promptKind: "LONG_RUN" as const, promptAt: T("2026-12-01T08:00:00Z") };
    expect(forgottenTimerAction(t, rules("2026-12-01T08:09:00Z"))).toEqual({ type: "none" });
    expect(forgottenTimerAction(t, rules("2026-12-01T08:10:00Z"))).toEqual({
      type: "pause",
      reason: "LONG_RUN",
      at: T("2026-12-01T08:00:00Z"),
    });
  });

  it("idle: no heartbeat for N minutes pauses at the last sign of life", () => {
    const a = forgottenTimerAction(
      { ...base, lastConfirmedAt: T("2026-12-01T06:30:00Z") },
      rules("2026-12-01T07:00:00Z", { lastHeartbeat: T("2026-12-01T06:40:00Z") }),
    );
    expect(a).toEqual({ type: "pause", reason: "IDLE", at: T("2026-12-01T06:40:00Z") });
  });

  it("end of the working day asks once a day", () => {
    const t = { ...base, lastConfirmedAt: T("2026-12-01T14:00:00Z") };
    const eod = rules("2026-12-01T14:31:00Z"); // 17:31 local, Tuesday
    expect(forgottenTimerAction(t, eod)).toEqual({
      type: "prompt",
      kind: "END_OF_DAY",
      at: eod.now,
    });
    expect(forgottenTimerAction({ ...t, eodPromptDate: "2026-12-01" }, eod)).toEqual({
      type: "none",
    });
  });

  it("hard cap: 10 hours of continuous running pauses at the cap, even with heartbeats", () => {
    const t = { ...base, lastConfirmedAt: T("2026-12-01T15:00:00Z") };
    expect(forgottenTimerAction(t, rules("2026-12-01T16:30:00Z"))).toEqual({
      type: "pause",
      reason: "MAX_RUN",
      at: T("2026-12-01T16:00:00Z"),
    });
  });

  it("discard ends the segment at the last confirmation, never before it started", () => {
    const start = T("2026-12-01T06:00:00Z");
    expect(discardEnd(start, T("2026-12-01T07:00:00Z"), T("2026-12-01T08:00:00Z"))).toEqual(
      T("2026-12-01T07:00:00Z"),
    );
    expect(discardEnd(start, T("2026-12-01T05:00:00Z"), T("2026-12-01T08:00:00Z"))).toEqual(start);
  });
});

describe("estimates §5.5", () => {
  it("crosses 80% and 100% once each", () => {
    expect(crossedThresholds(0, 47 * 60_000, 60)).toEqual([]);
    expect(crossedThresholds(47 * 60_000, 49 * 60_000, 60)).toEqual([80]);
    expect(crossedThresholds(49 * 60_000, 61 * 60_000, 60)).toEqual([100]);
    expect(crossedThresholds(0, 61 * 60_000, 60)).toEqual([80, 100]);
    expect(crossedThresholds(61 * 60_000, 90 * 60_000, 60)).toEqual([]);
    expect(crossedThresholds(0, 90 * 60_000, null)).toEqual([]);
  });

  it("remaining goes negative over the estimate", () => {
    expect(estimateFigures(60, 90 * 60_000)).toMatchObject({
      remainingMs: -30 * 60_000,
      percent: 150,
      over: true,
    });
  });

  it("projected finish counts only working time and skips holidays", () => {
    const s = {
      timeZone: ADDIS,
      days: [1, 2, 3, 4, 5],
      startMin: 9 * 60,
      endMin: 17 * 60,
      holidays: new Set(["2026-12-02"]),
    };
    // Tuesday 16:00 local + 3 h: 1 h Tuesday, Wednesday is a holiday, 2 h Thursday → 11:00.
    expect(projectedFinish(180, T("2026-12-01T13:00:00Z"), s)).toEqual(T("2026-12-03T08:00:00Z"));
    expect(projectedFinish(0, T("2026-12-01T13:00:00Z"), s)).toBeNull();
  });
});

describe("manual entries §5.6", () => {
  const now = T("2026-12-03T12:00:00Z"); // 15:00 local Thursday

  it("refuses future dates and times", () => {
    expect(validateManual({ date: "2026-12-04", durationMin: 30 }, ADDIS, now).ok).toBe(false);
    expect(
      validateManual({ date: "2026-12-03", start: "15:00", end: "16:00" }, ADDIS, now).ok,
    ).toBe(false);
  });

  it("needs an end after the start", () => {
    const r = validateManual({ date: "2026-12-02", start: "10:00", end: "09:00" }, ADDIS, now);
    expect(r).toEqual({ ok: false, error: "The end must be after the start." });
  });

  it("start and end become instants in the person's timezone", () => {
    const r = validateManual({ date: "2026-12-02", start: "09:00", end: "10:30" }, ADDIS, now);
    expect(r).toMatchObject({
      ok: true,
      start: T("2026-12-02T06:00:00Z"),
      end: T("2026-12-02T07:30:00Z"),
      durationMin: 90,
    });
  });

  it("a duration goes into the first free slot of the day", () => {
    const busy = [{ start: T("2026-12-02T06:00:00Z"), end: T("2026-12-02T07:00:00Z") }];
    expect(placeDuration("2026-12-02", 30, busy, ADDIS, 9 * 60, now)).toEqual({
      start: T("2026-12-02T07:00:00Z"),
      end: T("2026-12-02T07:30:00Z"),
    });
  });

  it("locks X days after the entry's date", () => {
    const entry = T("2026-11-20T08:00:00Z");
    expect(isLocked(entry, ADDIS, 14, now)).toBe(false);
    expect(isLocked(entry, ADDIS, 7, now)).toBe(true);
    expect(isLocked(entry, ADDIS, null, now)).toBe(false);
  });
});

describe("timesheets §5.6, §2.3", () => {
  it("weeks start on Monday in the person's timezone", () => {
    // Sunday 23:30 UTC is already Monday in Addis Ababa.
    expect(weekStartOf(T("2026-12-06T23:30:00Z"), ADDIS)).toBe("2026-12-07");
    expect(weekStartOf(T("2026-12-06T20:00:00Z"), ADDIS)).toBe("2026-11-30");
  });

  const entry = (p: Partial<SheetEntry>): SheetEntry => ({
    start: T("2026-12-01T06:00:00Z"),
    end: T("2026-12-01T07:00:00Z"),
    timeZone: ADDIS,
    taskId: "t1",
    taskKey: "WEB-1",
    taskTitle: "One",
    hidden: false,
    ...p,
  });

  it("restricted tasks merge into one 'Restricted work' line with duration only", () => {
    const sheet = summarizeWeek(
      [
        entry({}),
        entry({ taskId: "r1", taskKey: "BRD-1", taskTitle: "Secret", hidden: true }),
        entry({
          taskId: "r2",
          taskKey: "BRD-2",
          taskTitle: "Other secret",
          hidden: true,
          start: T("2026-12-02T06:00:00Z"),
          end: T("2026-12-02T06:30:00Z"),
        }),
      ],
      "2026-11-30",
      T("2026-12-05T00:00:00Z"),
    );
    expect(sheet.rows.map((r) => r.title)).toEqual(["One", "Restricted work"]);
    const r = sheet.rows[1]!;
    expect(r).toMatchObject({ key: null, total: 90 });
    expect(JSON.stringify(sheet)).not.toMatch(/Secret|BRD/);
    expect(sheet.total).toBe(150);
  });

  it("splits at local midnight and counts a running timer up to now", () => {
    const sheet = summarizeWeek(
      [entry({ start: T("2026-12-01T20:00:00Z"), end: null })], // 23:00 local, running
      "2026-11-30",
      T("2026-12-01T22:00:00Z"),
    );
    expect(sheet.rows[0]!.days).toEqual({ "2026-12-01": 60, "2026-12-02": 60 });
  });

  it("autumn daylight-saving day: real elapsed time, 25 hours in the local day", () => {
    // US fall back 2026-11-01: midnight to midnight is 25 real hours in Chicago.
    const r = allocateByLocalDay(
      T("2026-11-01T05:00:00Z"),
      T("2026-11-02T06:00:00Z"),
      "America/Chicago",
    );
    expect(r).toEqual({ "2026-11-01": 25 * 3_600_000 });
  });
});
