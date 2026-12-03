import { describe, expect, it } from "vitest";
import {
  ESCALATE_AFTER_MISSES,
  nextAskAt,
  nextFollowUpState,
  validateFollowUpReply,
} from "@/lib/domain/follow-up";
import {
  TRIGGERS,
  TRIGGER_KINDS,
  channelsFor,
  collapsedTitle,
  decidePush,
  deviceMessage,
  isTrigger,
  presentation,
} from "@/lib/domain/notifications";
import {
  addDays,
  addWorkingMinutes,
  inQuietHours,
  isWorkingTime,
  localParts,
  nextWorkingTime,
  type WorkSchedule,
} from "@/lib/domain/working-time";

const berlin: WorkSchedule = {
  timeZone: "Europe/Berlin",
  days: [1, 2, 3, 4, 5],
  startMin: 540,
  endMin: 1050,
};
const at = (s: string) => new Date(s);

describe("working time (§7.3, §14)", () => {
  it("reads local parts and adds days across months", () => {
    expect(localParts(at("2026-12-04T08:30:00Z"), "Europe/Berlin")).toEqual({
      date: "2026-12-04",
      dow: 5,
      minutes: 570,
    });
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("knows working time and defers to the next working start", () => {
    expect(isWorkingTime(at("2026-12-04T09:00:00Z"), berlin)).toBe(true); // Fri 10:00
    expect(isWorkingTime(at("2026-12-05T09:00:00Z"), berlin)).toBe(false); // Sat
    // Friday 18:00 local → Monday 09:00 local (08:00Z in winter).
    expect(nextWorkingTime(at("2026-12-04T17:00:00Z"), berlin).toISOString()).toBe(
      "2026-12-07T08:00:00.000Z",
    );
    // Before work on a weekday → 09:00 that day.
    expect(nextWorkingTime(at("2026-12-03T05:00:00Z"), berlin).toISOString()).toBe(
      "2026-12-03T08:00:00.000Z",
    );
    // Inside working time → unchanged.
    expect(nextWorkingTime(at("2026-12-03T10:00:00Z"), berlin).toISOString()).toBe(
      "2026-12-03T10:00:00.000Z",
    );
  });

  it("defers past leave (§14: follow-up during leave)", () => {
    const away = { ...berlin, awayUntil: at("2026-12-09T12:00:00Z") };
    expect(isWorkingTime(at("2026-12-08T10:00:00Z"), away)).toBe(false);
    expect(nextWorkingTime(at("2026-12-08T10:00:00Z"), away).toISOString()).toBe(
      "2026-12-09T12:00:00.000Z",
    );
  });

  it("counts a response window in working minutes, across the weekend", () => {
    // Friday 15:00 local + 4 working hours = Monday 10:30 local (2h30 Friday to 17:30, 1h30 Monday).
    expect(addWorkingMinutes(at("2026-12-04T14:00:00Z"), 240, berlin).toISOString()).toBe(
      "2026-12-07T09:30:00.000Z",
    );
    // No schedule → plain minutes.
    expect(
      addWorkingMinutes(at("2026-12-04T14:00:00Z"), 60, { ...berlin, days: [] }).toISOString(),
    ).toBe("2026-12-04T15:00:00.000Z");
  });

  it("handles a daylight-saving change in the window", () => {
    // Berlin springs forward on 2027-03-28 (Sunday). Friday 16:30 + 120 = Monday 10:00 local (08:00Z, summer time).
    expect(addWorkingMinutes(at("2027-03-26T15:30:00Z"), 120, berlin).toISOString()).toBe(
      "2027-03-29T08:00:00.000Z",
    );
  });

  it("quiet hours, including ones that wrap past midnight", () => {
    expect(inQuietHours(at("2026-12-03T22:30:00Z"), "UTC", 22 * 60, 7 * 60)).toBe(true);
    expect(inQuietHours(at("2026-12-03T06:59:00Z"), "UTC", 22 * 60, 7 * 60)).toBe(true);
    expect(inQuietHours(at("2026-12-03T12:00:00Z"), "UTC", 22 * 60, 7 * 60)).toBe(false);
    expect(inQuietHours(at("2026-12-03T13:00:00Z"), "UTC", 12 * 60, 14 * 60)).toBe(true);
    expect(inQuietHours(at("2026-12-03T13:00:00Z"), "UTC", null, null)).toBe(false);
    expect(inQuietHours(at("2026-12-03T13:00:00Z"), "UTC", 60, 60)).toBe(false);
  });
});

describe("follow-ups (§7.3)", () => {
  it("follows the state machine", () => {
    expect(nextFollowUpState("SCHEDULED", "SEND")).toBe("SENT");
    expect(nextFollowUpState("SENT", "RESPOND")).toBe("RESPONDED");
    expect(nextFollowUpState("SENT", "MISS")).toBe("MISSED");
    expect(nextFollowUpState("MISSED", "RESPOND")).toBe("RESPONDED_LATE");
    for (const s of ["SCHEDULED", "SENT", "MISSED"] as const)
      expect(nextFollowUpState(s, "CANCEL")).toBe("CANCELLED");
    for (const s of ["RESPONDED", "RESPONDED_LATE", "CANCELLED"] as const)
      expect(nextFollowUpState(s, "CANCEL")).toBeNull();
    expect(nextFollowUpState("SCHEDULED", "RESPOND")).toBeNull();
    expect(ESCALATE_AFTER_MISSES).toBe(2);
  });

  it("schedules one-off and recurring asks in the assignee's timezone", () => {
    const once = at("2026-12-04T09:00:00Z");
    expect(nextAskAt({ onceAt: once, timeZone: "UTC" }, at("2026-12-03T00:00:00Z"))).toEqual(once);
    expect(nextAskAt({ onceAt: once, timeZone: "UTC" }, once)).toBeNull();
    // Every working day 09:30 New York, asked on Friday after 09:30 → Monday 09:30 (14:30Z).
    const rec = { recurTimeMin: 570, recurDays: [1, 2, 3, 4, 5], timeZone: "America/New_York" };
    expect(nextAskAt(rec, at("2026-12-04T15:00:00Z"))!.toISOString()).toBe(
      "2026-12-07T14:30:00.000Z",
    );
    expect(nextAskAt({ timeZone: "UTC" }, once)).toBeNull();
  });

  it("validates replies", () => {
    expect(validateFollowUpReply({ progress: 60, notes: " Panel done ", blockers: "" })).toEqual({
      ok: true,
      progress: 60,
      notes: "Panel done",
      blockers: null,
    });
    expect(validateFollowUpReply({ progress: 101, notes: "x" }).ok).toBe(false);
    expect(validateFollowUpReply({ progress: 1.5, notes: "x" }).ok).toBe(false);
    expect(validateFollowUpReply({ progress: 10, notes: "  " }).ok).toBe(false);
    expect(validateFollowUpReply({ progress: 10, notes: "x", blockers: "API down" })).toMatchObject(
      { blockers: "API down" },
    );
  });
});

describe("notifications (§8)", () => {
  it("defines every §8.1 trigger", () => {
    for (const k of [
      "assignment",
      "mention",
      "comment",
      "status",
      "due_soon",
      "overdue",
      "follow_up_due",
      "follow_up_missed",
      "estimate_threshold",
      "approval_requested",
      "approval_decided",
      "timer_auto_paused",
      "reassignment_needed",
      "access_removed",
    ])
      expect(isTrigger(k)).toBe(true);
    expect(isTrigger("nope")).toBe(false);
    expect(TRIGGER_KINDS.length).toBe(Object.keys(TRIGGERS).length);
  });

  it("resolves channels: personal, org default, mandatory", () => {
    expect(channelsFor("mention", null, null)).toEqual({
      push: true,
      email: false,
      mandatory: false,
    });
    expect(channelsFor("mention", { mention: { push: false, email: true } }, null)).toEqual({
      push: false,
      email: true,
      mandatory: false,
    });
    expect(channelsFor("mention", null, { push: false, email: true, mandatory: false })).toEqual({
      push: false,
      email: true,
      mandatory: false,
    });
    // Mandatory by default for approvals; the person can't turn push off.
    expect(
      channelsFor("approval_requested", { approval_requested: { push: false } }, null),
    ).toMatchObject({ push: true, mandatory: true });
    // An Admin can't make a non-mandatory-capable trigger mandatory.
    expect(
      channelsFor("comment", null, { push: false, email: false, mandatory: true }).mandatory,
    ).toBe(false);
    expect(
      channelsFor(
        "follow_up_due",
        { follow_up_due: { push: false } },
        { push: true, email: false, mandatory: true },
      ).push,
    ).toBe(true);
  });

  it("decides push (§8.2)", () => {
    const base = {
      priority: "NORMAL" as const,
      enabled: true,
      anyTabFocused: false,
      quiet: false,
      subscriptions: 1,
    };
    expect(decidePush(base)).toEqual({ send: true });
    expect(decidePush({ ...base, priority: "LOW" })).toEqual({ send: false, reason: "low" });
    expect(decidePush({ ...base, enabled: false })).toEqual({ send: false, reason: "off" });
    expect(decidePush({ ...base, anyTabFocused: true })).toEqual({
      send: false,
      reason: "tab_focused",
    });
    expect(decidePush({ ...base, quiet: true })).toEqual({ send: false, reason: "quiet_hours" });
    expect(decidePush({ ...base, subscriptions: 0 })).toEqual({
      send: false,
      reason: "no_subscription",
    });
  });

  it("presents by priority and keeps restricted items content-free off the app", () => {
    expect([presentation("URGENT"), presentation("NORMAL"), presentation("LOW")]).toEqual([
      "action",
      "toast",
      "inbox",
    ]);
    const n = { title: "Board pack due", body: "x".repeat(300), url: "/tasks/1" };
    expect(deviceMessage(n, true)).toEqual({
      title: "You have an update",
      body: "",
      url: "/tasks/1",
    });
    expect(deviceMessage(n, false).body).toHaveLength(180);
    expect(collapsedTitle(1, "WEB-1", "Hanna commented")).toBe("Hanna commented");
    expect(collapsedTitle(3, "WEB-1", "Hanna commented")).toBe("3 updates on WEB-1");
  });
});
