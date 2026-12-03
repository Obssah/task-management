import { describe, expect, it } from "vitest";
import {
  ageing,
  components,
  DEFAULT_WEIGHTS,
  delivery,
  median,
  monthPeriod,
  monthsBack,
  parseWeights,
  perWeek,
  previousPeriod,
  scheduledMinutes,
  scorecard,
  timeline,
  weekOf,
  type ScoreInput,
  type StatusChange,
  type TaskFact,
} from "@/lib/domain/kpi";

const at = (h: number) => new Date(Date.UTC(2026, 10, 2, h));
const ch = (h: number, toCategory: StatusChange["toCategory"]): StatusChange => ({
  at: at(h),
  toCategory,
});

describe("timeline (§9 cycle time, reopens, paused time)", () => {
  it("cycle runs from first active to done, with and without paused time", () => {
    const t = timeline(
      [ch(0, "NOT_STARTED"), ch(2, "ACTIVE"), ch(4, "PAUSED"), ch(5, "ACTIVE"), ch(8, "DONE")],
      at(20),
    );
    expect(t.cycleMin).toBe(6 * 60);
    expect(t.activeMin).toBe(5 * 60);
    expect(t.pausedMin).toBe(60);
    expect(t.reopens).toBe(0);
  });

  it("a reopened task counts the reopen and is timed to its last completion", () => {
    const t = timeline(
      [ch(0, "NOT_STARTED"), ch(1, "ACTIVE"), ch(3, "DONE"), ch(5, "ACTIVE"), ch(7, "DONE")],
      at(20),
    );
    expect(t.reopens).toBe(1);
    expect(t.cycleMin).toBe(6 * 60);
  });

  it("an open task has no cycle time; a paused one accrues paused time up to now", () => {
    const t = timeline([ch(0, "NOT_STARTED"), ch(1, "ACTIVE"), ch(2, "PAUSED")], at(6));
    expect(t.cycleMin).toBeNull();
    expect(t.pausedMin).toBe(4 * 60);
  });

  it("a task done without ever being active has no cycle time", () => {
    expect(timeline([ch(0, "NOT_STARTED"), ch(1, "DONE")], at(2)).cycleMin).toBeNull();
  });
});

const fact = (over: Partial<TaskFact> = {}): TaskFact => ({
  completedAt: at(10),
  dueAt: at(12),
  leadMin: 600,
  cycleMin: 300,
  cycleActiveMin: 240,
  baselineMin: 120,
  estimateMin: 120,
  loggedMin: 120,
  ...over,
});

describe("delivery KPIs (§9 definitions)", () => {
  const period = { from: "2026-11-01", to: "2026-11-14" };

  it("follows the spec's formulas", () => {
    const k = delivery({
      facts: [
        fact(),
        fact({ dueAt: at(8), loggedMin: 180, leadMin: 200, cycleMin: 100, cycleActiveMin: 100 }),
        fact({ dueAt: null, baselineMin: null, estimateMin: null, loggedMin: 0, leadMin: 400 }),
      ],
      dueDone: 3,
      dueOpen: 1,
      reopens: 1,
      period,
    });
    expect(k.completed).toBe(3);
    expect(k.completionRate).toBe(0.75);
    expect(k.onTimeRate).toBe(0.5); // one of the two with a due date
    expect(k.leadMedianMin).toBe(400);
    expect(k.cycleMedianMin).toBe(300); // 300, 100, 300
    expect(k.reopenRate).toBeCloseTo(1 / 3);
    expect(k.throughputPerWeek).toBe(1.5); // 3 in two weeks
    expect(k.estimateAccuracy).toBe(300 / 240);
    expect(k.overrunCount).toBe(1);
    expect(k.overrunRate).toBe(0.5);
  });

  it("rates are null, not zero, when there is nothing to divide by", () => {
    const k = delivery({ facts: [], dueDone: 0, dueOpen: 0, reopens: 0, period });
    expect(k.completionRate).toBeNull();
    expect(k.onTimeRate).toBeNull();
    expect(k.estimateAccuracy).toBeNull();
    expect(k.throughputPerWeek).toBe(0);
  });

  it("completed exactly at the due instant is on time", () => {
    const k = delivery({
      facts: [fact({ dueAt: at(10) })],
      dueDone: 1,
      dueOpen: 0,
      reopens: 0,
      period,
    });
    expect(k.onTimeRate).toBe(1);
  });
});

describe("periods and buckets", () => {
  it("the previous period has the same length and ends the day before", () => {
    expect(previousPeriod({ from: "2026-11-01", to: "2026-11-30" })).toEqual({
      from: "2026-10-02",
      to: "2026-10-31",
    });
  });

  it("weeks start on Monday and empty weeks are filled", () => {
    expect(weekOf("2026-11-08")).toBe("2026-11-02"); // a Sunday
    expect(
      perWeek(["2026-11-03", "2026-11-04", "2026-11-17"], { from: "2026-11-02", to: "2026-11-22" }),
    ).toEqual([
      { week: "2026-11-02", count: 2 },
      { week: "2026-11-09", count: 0 },
      { week: "2026-11-16", count: 1 },
    ]);
  });

  it("scheduled hours skip non-working days, holidays and leave", () => {
    const s = { days: [1, 2, 3, 4, 5], startMin: 9 * 60, endMin: 17 * 60 };
    const week = { from: "2026-11-02", to: "2026-11-08" };
    expect(scheduledMinutes(week, s, new Set())).toBe(5 * 480);
    expect(scheduledMinutes(week, s, new Set(["2026-11-03", "2026-11-07"]))).toBe(4 * 480);
  });

  it("overdue ageing buckets by whole days overdue", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
    const b = ageing([days(0.5), days(5), days(40), new Date("2026-12-05")], now);
    expect(b.map((x) => x.count)).toEqual([1, 1, 0, 0, 1]);
  });

  it("months and median", () => {
    expect(monthsBack("2026-02-10", 3)).toEqual(["2025-12", "2026-01", "2026-02"]);
    expect(monthPeriod("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(median([3, 1, 2, 10])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("scorecard (§9)", () => {
  const input: ScoreInput = {
    completed: 8,
    onTimeRate: 0.75,
    estimateAccuracy: 1.2,
    throughputPerWeek: 2,
    peerMedianThroughput: 4,
    reopenRate: 0.1,
    responseRate: 1,
  };

  it("component scores", () => {
    const c = components(input);
    expect(c.onTime).toBe(75);
    expect(c.accuracy).toBeCloseTo(80);
    expect(c.throughput).toBe(50);
    expect(c.reopen).toBe(90);
    expect(c.responsiveness).toBe(100);
    expect(components({ ...input, estimateAccuracy: 0.5 }).accuracy).toBe(50);
    expect(components({ ...input, estimateAccuracy: 3 }).accuracy).toBe(0);
  });

  it("is the weighted mean of components with data", () => {
    const s = scorecard(input, DEFAULT_WEIGHTS, 5);
    expect(s).toMatchObject({ shown: true, score: 79 });
    const onlyOnTime = scorecard(
      input,
      { ...DEFAULT_WEIGHTS, accuracy: 0, throughput: 0, reopen: 0, responsiveness: 0 },
      5,
    );
    expect(onlyOnTime).toMatchObject({ score: 75 });
    const noResponses = scorecard({ ...input, responseRate: null }, DEFAULT_WEIGHTS, 5);
    expect(noResponses).toMatchObject({ score: 74 });
  });

  it("is hidden below the minimum sample", () => {
    expect(scorecard({ ...input, completed: 4 }, DEFAULT_WEIGHTS, 5)).toEqual({
      shown: false,
      completed: 4,
      minSample: 5,
    });
  });

  it("stored weights are validated", () => {
    expect(parseWeights({ onTime: 3, accuracy: -1, throughput: "x", reopen: 99 })).toEqual({
      ...DEFAULT_WEIGHTS,
      onTime: 3,
    });
    expect(parseWeights(null)).toEqual(DEFAULT_WEIGHTS);
  });
});

describe("PDF export writer", () => {
  it("writes a valid PDF whose cross-reference table points at each object", async () => {
    const { pdf } = await import("@/lib/pdf");
    const rows = Array.from({ length: 120 }, (_, i) => [`Row (${i}) – “quoted”`, i, "12 h"]);
    const buf = pdf({
      title: "Dashboard: Team",
      subtitle: "1 Nov – 30 Nov",
      sections: [
        { heading: "Summary", header: true, rows: [["Measure", "Now", "Before"], ...rows] },
      ],
    });
    const s = buf.toString("latin1");
    expect(s.startsWith("%PDF-1.4")).toBe(true);
    expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
    const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((off, i) => expect(s.startsWith(`${i + 1} 0 obj\n`, off)).toBe(true));
    // Long tables run onto more pages; brackets are escaped.
    expect(Number(/\/Count (\d+)/.exec(s)![1])).toBeGreaterThan(1);
    expect(s).toContain("Row \\(0\\)");
  });
});
