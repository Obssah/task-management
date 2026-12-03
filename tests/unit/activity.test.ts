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
