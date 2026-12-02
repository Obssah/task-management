import { describe, expect, it } from "vitest";
import { dueInstant, isOverdue } from "@/lib/domain/due";

describe("due dates §3.1", () => {
  it("date-only is end of day in the workspace timezone", () => {
    expect(dueInstant("2026-05-04", "Africa/Addis_Ababa").toISOString()).toBe(
      "2026-05-04T20:59:59.999Z",
    );
    expect(dueInstant("2026-05-04", "UTC").toISOString()).toBe("2026-05-04T23:59:59.999Z");
  });
  it("respects an explicit time and DST", () => {
    expect(dueInstant("2026-07-01", "America/New_York", "09:30").toISOString()).toBe(
      "2026-07-01T13:30:00.000Z",
    );
    expect(dueInstant("2026-01-01", "America/New_York", "09:30").toISOString()).toBe(
      "2026-01-01T14:30:00.000Z",
    );
  });
  it("is not overdue until the day has ended", () => {
    const due = dueInstant("2026-05-04", "Africa/Addis_Ababa");
    expect(isOverdue(due, new Date("2026-05-04T20:00:00Z"))).toBe(false);
    expect(isOverdue(due, new Date("2026-05-04T21:00:00Z"))).toBe(true);
  });
});
