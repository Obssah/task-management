import { describe, expect, it } from "vitest";
import {
  checkTransition,
  DEFAULT_MOVES,
  DEFAULT_STATUSES,
  type TransitionContext,
} from "@/lib/domain/workflow";

const s = (name: string) => {
  const found = DEFAULT_STATUSES.find((x) => x.name === name);
  if (!found) throw new Error(name);
  return found;
};

function ctx(from: string, to: string, extra: Partial<TransitionContext> = {}): TransitionContext {
  return {
    from: s(from),
    to: s(to),
    allowedTargets: DEFAULT_MOVES[from as keyof typeof DEFAULT_MOVES],
    reviewRequired: false,
    trackingApplies: false,
    hasEstimate: false,
    openBlockers: 0,
    openRequiredSubtasks: 0,
    overEstimate: false,
    hasOverrunReason: false,
    ...extra,
  };
}

describe("workflow §4", () => {
  it("allows a default move", () => {
    expect(checkTransition(ctx("To do", "In progress"))).toMatchObject({ ok: true, kind: "MOVE" });
  });

  it("refuses a move not in the table", () => {
    expect(checkTransition(ctx("Backlog", "Done"))).toMatchObject({
      ok: false,
      code: "MOVE_NOT_ALLOWED",
    });
  });

  it("requires an estimate to enter ACTIVE when tracking applies", () => {
    expect(checkTransition(ctx("To do", "In progress", { trackingApplies: true }))).toMatchObject({
      ok: false,
      code: "ESTIMATE_REQUIRED",
    });
    expect(
      checkTransition(ctx("To do", "In progress", { trackingApplies: true, hasEstimate: true })).ok,
    ).toBe(true);
  });

  it("reopen needs a reason and increments the cycle", () => {
    expect(checkTransition(ctx("Done", "To do"))).toMatchObject({
      ok: false,
      code: "REASON_REQUIRED",
    });
    expect(checkTransition(ctx("Done", "To do", { reason: "Bug found" }))).toMatchObject({
      ok: true,
      kind: "REOPEN",
      incrementCycle: true,
    });
  });

  it("restore from Cancelled needs a reason", () => {
    expect(checkTransition(ctx("Cancelled", "Backlog")).ok).toBe(false);
    expect(checkTransition(ctx("Cancelled", "Backlog", { reason: "Back on" }))).toMatchObject({
      kind: "RESTORE",
    });
  });

  it("blocked needs a reason", () => {
    expect(checkTransition(ctx("In progress", "Blocked"))).toMatchObject({
      code: "REASON_REQUIRED",
    });
  });

  it("a paused task returns only to the status it came from", () => {
    expect(
      checkTransition(ctx("Blocked", "To do", { previousStatusName: "In progress" })),
    ).toMatchObject({
      ok: false,
      code: "RESUME_TO_PREVIOUS_ONLY",
    });
    expect(
      checkTransition(ctx("Blocked", "In progress", { previousStatusName: "In progress" })),
    ).toMatchObject({
      ok: true,
      kind: "RESUME",
    });
    expect(checkTransition(ctx("On hold", "Cancelled")).ok).toBe(true);
  });

  it("in progress → done is refused when review is required", () => {
    expect(checkTransition(ctx("In progress", "Done", { reviewRequired: true }))).toMatchObject({
      code: "REVIEW_REQUIRED",
    });
  });

  it("review → done needs approval when review is required", () => {
    expect(checkTransition(ctx("In review", "Done", { reviewRequired: true }))).toMatchObject({
      ok: true,
      requiresApproval: true,
    });
  });

  it("done is refused with open blockers unless a manager overrides with a reason", () => {
    const base = { openBlockers: 1 };
    expect(checkTransition(ctx("In review", "Done", base))).toMatchObject({
      code: "OPEN_DEPENDENCIES",
    });
    expect(
      checkTransition(ctx("In review", "Done", { ...base, managerOverride: true })),
    ).toMatchObject({
      code: "REASON_REQUIRED",
    });
    expect(
      checkTransition(
        ctx("In review", "Done", { ...base, managerOverride: true, reason: "Shipped" }),
      ).ok,
    ).toBe(true);
  });

  it("over-estimate tasks need an overrun reason before review or done", () => {
    expect(checkTransition(ctx("In progress", "In review", { overEstimate: true }))).toMatchObject({
      code: "OVERRUN_REASON_REQUIRED",
    });
    expect(
      checkTransition(
        ctx("In progress", "In review", { overEstimate: true, hasOverrunReason: true }),
      ).ok,
    ).toBe(true);
  });

  it.each([
    ["In progress", "On hold", true],
    ["In progress", "Done", true],
    ["In progress", "Cancelled", true],
    ["To do", "In progress", false],
  ])("%s → %s stops timers: %s", (from, to, stop) => {
    const r = checkTransition(ctx(from, to, { reason: "x" }));
    expect(r.ok && r.stopTimers).toBe(stop);
  });
});
