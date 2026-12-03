import { describe, expect, it } from "vitest";
import {
  describeEvent,
  historyType,
  staleFlags,
  workingDaysSince,
  type StaleSchedule,
} from "@/lib/domain/activity";

const week: StaleSchedule = {
  timeZone: "Africa/Addis_Ababa",
  days: [1, 2, 3, 4, 5],
  holidays: new Set(),
  leave: [],
};

describe("workingDaysSince §6.1", () => {
  it("counts weekdays after the start day up to today", () => {
    // Monday 1 June 2026 → Monday 8 June: Tue–Fri + Mon = 5.
    expect(
      workingDaysSince(new Date("2026-06-01T07:00:00Z"), new Date("2026-06-08T07:00:00Z"), week),
    ).toBe(5);
  });
  it("a weekend alone never adds days", () => {
    expect(
      workingDaysSince(new Date("2026-06-05T15:00:00Z"), new Date("2026-06-07T15:00:00Z"), week),
    ).toBe(0);
  });
  it("skips holidays and leave", () => {
    const s = {
      ...week,
      holidays: new Set(["2026-06-02"]),
      leave: [{ start: "2026-06-03", end: "2026-06-04" }],
    };
    expect(
      workingDaysSince(new Date("2026-06-01T07:00:00Z"), new Date("2026-06-08T07:00:00Z"), s),
    ).toBe(2);
  });
  it("uses the person's local dates, not UTC", () => {
    // 21:30 UTC Monday is already Tuesday 00:30 in Addis Ababa.
    expect(
      workingDaysSince(new Date("2026-06-01T21:30:00Z"), new Date("2026-06-02T08:00:00Z"), week),
    ).toBe(0);
    expect(
      workingDaysSince(new Date("2026-06-01T20:30:00Z"), new Date("2026-06-02T08:00:00Z"), week),
    ).toBe(1);
  });
  it("respects the person's own working days", () => {
    const sunThu = { ...week, days: [0, 1, 2, 3, 4] };
    // Thu 4 June → Sun 7 June: Fri, Sat off; Sun on = 1.
    expect(
      workingDaysSince(new Date("2026-06-04T07:00:00Z"), new Date("2026-06-07T07:00:00Z"), sunThu),
    ).toBe(1);
  });
});

describe("staleFlags §6.1", () => {
  const created = new Date("2026-06-01T07:00:00Z");
  const now = new Date("2026-06-12T07:00:00Z"); // 9 working days later
  const th = { notOpenedDays: 5, noUpdateDays: 5, noTimeDays: 5 };
  const base = {
    createdAt: created,
    lastOpenedAt: null,
    lastUpdateAt: null,
    lastTimeAt: null,
    trackingOn: true,
    viewTracking: true,
  };

  it("signals that never happened count from creation", () => {
    expect(staleFlags(base, th, week, now).map((f) => f.kind)).toEqual([
      "not-opened",
      "no-update",
      "no-time",
    ]);
  });
  it("recent signals clear their flag", () => {
    const recent = new Date("2026-06-11T07:00:00Z");
    expect(
      staleFlags({ ...base, lastOpenedAt: recent, lastTimeAt: recent }, th, week, now).map(
        (f) => f.kind,
      ),
    ).toEqual(["no-update"]);
  });
  it("no time logged applies only where tracking is on; not opened only with view tracking", () => {
    expect(
      staleFlags({ ...base, trackingOn: false, viewTracking: false }, th, week, now).map(
        (f) => f.kind,
      ),
    ).toEqual(["no-update"]);
  });
  it("a threshold of null switches that flag off", () => {
    expect(
      staleFlags(base, { notOpenedDays: null, noUpdateDays: null, noTimeDays: 5 }, week, now),
    ).toEqual([{ kind: "no-time", days: 9 }]);
  });
});

describe("history wording §6.3", () => {
  it("describes changes in plain words", () => {
    expect(describeEvent("task.update", { priority: { from: "LOW", to: "HIGH" } })).toBe(
      "Changed priority from “LOW” to “HIGH”",
    );
    expect(describeEvent("task.update", { estimateMin: { from: 60, to: 150 } })).toBe(
      "Changed estimate from 1h to 2h 30m",
    );
    expect(describeEvent("task.update", { description: { from: "a", to: "b" } })).toBe(
      "Edited the description",
    );
    expect(describeEvent("task.move", { from: "To do", to: "In progress" })).toBe(
      "Moved from To do to In progress",
    );
    expect(
      describeEvent("task.assign", { assignees: { from: [], to: ["u1"] } }, (id) =>
        id === "u1" ? "Abebe" : "?",
      ),
    ).toBe("Assigned to Abebe");
    expect(describeEvent("approval.reject", { kind: "TASK_COMPLETION", comment: "Tests" })).toBe(
      "Requested changes: complete the task (Tests)",
    );
    expect(describeEvent("something.new", null)).toBe("Something new");
  });
  it("sorts actions into the History filters", () => {
    expect(historyType("comment.create")).toBe("comments");
    expect(historyType("timer.stop")).toBe("time");
    expect(historyType("time.correction")).toBe("time");
    expect(historyType("follow_up.send")).toBe("approvals");
    expect(historyType("task.move")).toBe("status");
    expect(historyType("task.labels")).toBe("changes");
  });
});

describe("workingDaysSince matches a day-by-day count", () => {
  // The reference: walk every local date after `from` up to today.
  const naive = (from: Date, now: Date, s: StaleSchedule) => {
    const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: s.timeZone }).format(d);
    let n = 0;
    const end = day(now);
    for (let d = new Date(`${day(from)}T12:00:00Z`); ;) {
      d = new Date(d.getTime() + 86_400_000);
      const iso = d.toISOString().slice(0, 10);
      if (iso > end) break;
      const off = s.holidays.has(iso) || s.leave.some((l) => iso >= l.start && iso <= l.end);
      if (s.days.includes(d.getUTCDay()) && !off) n++;
    }
    return n;
  };
  it("for random gaps, schedules, holidays and overlapping leave", () => {
    let seed = 7;
    const rnd = (n: number) => (((seed = (seed * 48271) % 2147483647) % n) + n) % n;
    for (let i = 0; i < 300; i++) {
      const from = new Date(Date.UTC(2026, 0, 1) + rnd(400) * 86_400_000 + rnd(86_400_000));
      const now = new Date(from.getTime() + rnd(200) * 86_400_000 + rnd(86_400_000));
      const day = (k: number) =>
        new Date(from.getTime() + k * 86_400_000).toISOString().slice(0, 10);
      const s: StaleSchedule = {
        timeZone: ["UTC", "Africa/Addis_Ababa", "America/Los_Angeles"][rnd(3)]!,
        days: [
          [1, 2, 3, 4, 5],
          [0, 1, 2, 3, 4],
          [1, 3, 5],
          [0, 1, 2, 3, 4, 5, 6],
        ][rnd(4)]!,
        holidays: new Set([day(rnd(60)), day(rnd(60)), day(rnd(200))]),
        leave: [
          { start: day(rnd(30)), end: day(30 + rnd(10)) },
          { start: day(25 + rnd(10)), end: day(40 + rnd(5)) },
        ],
      };
      expect(workingDaysSince(from, now, s)).toBe(naive(from, now, s));
    }
  });
});
