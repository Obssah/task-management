/**
 * Task workflow (SPEC.md §4). Rules refer to categories, never to status names.
 */
export const STATUS_CATEGORIES = [
  "NOT_STARTED",
  "ACTIVE",
  "REVIEW",
  "PAUSED",
  "DONE",
  "CANCELLED",
] as const;
export type StatusCategory = (typeof STATUS_CATEGORIES)[number];

export type DefaultStatus =
  "Backlog" | "To do" | "In progress" | "In review" | "Blocked" | "On hold" | "Done" | "Cancelled";

export const DEFAULT_STATUSES: ReadonlyArray<{ name: DefaultStatus; category: StatusCategory }> = [
  { name: "Backlog", category: "NOT_STARTED" },
  { name: "To do", category: "NOT_STARTED" },
  { name: "In progress", category: "ACTIVE" },
  { name: "In review", category: "REVIEW" },
  { name: "Blocked", category: "PAUSED" },
  { name: "On hold", category: "PAUSED" },
  { name: "Done", category: "DONE" },
  { name: "Cancelled", category: "CANCELLED" },
];

/** §4.2 default allowed moves. "Blocked"/"On hold" return to the stored previous status. */
export const DEFAULT_MOVES: Readonly<Record<DefaultStatus, readonly DefaultStatus[]>> = {
  Backlog: ["To do", "Cancelled"],
  "To do": ["Backlog", "In progress", "Blocked", "On hold", "Cancelled"],
  "In progress": ["To do", "In review", "Done", "Blocked", "On hold", "Cancelled"],
  "In review": ["In progress", "Done", "Blocked", "On hold", "Cancelled"],
  Blocked: ["Cancelled"],
  "On hold": ["Cancelled"],
  Done: ["To do", "In progress"],
  Cancelled: ["Backlog", "To do"],
};

export interface StatusRef {
  name: string;
  category: StatusCategory;
}

export interface TransitionContext {
  from: StatusRef;
  to: StatusRef;
  /** Allowed target names from `from` in this workspace. */
  allowedTargets: readonly string[];
  /** Status the task was in before entering PAUSED (stored on the task). */
  previousStatusName?: string | null;
  reason?: string | null;
  reviewRequired: boolean;
  trackingApplies: boolean;
  hasEstimate: boolean;
  openBlockers: number;
  openRequiredSubtasks: number;
  overEstimate: boolean;
  hasOverrunReason: boolean;
  /** Workspace Manager or Admin overriding the DONE checks (needs a reason). */
  managerOverride?: boolean;
}

export type TransitionResult =
  | {
      ok: true;
      kind: "MOVE" | "REOPEN" | "RESTORE" | "RESUME";
      stopTimers: boolean;
      incrementCycle: boolean;
      requiresApproval: boolean;
    }
  | { ok: false; code: string; message: string };

const deny = (code: string, message: string): TransitionResult => ({ ok: false, code, message });
const hasText = (s?: string | null) => !!s && s.trim().length > 0;

export function checkTransition(ctx: TransitionContext): TransitionResult {
  const { from, to } = ctx;
  if (from.name === to.name) return deny("SAME_STATUS", "The task is already in this status.");

  let kind: "MOVE" | "REOPEN" | "RESTORE" | "RESUME" = "MOVE";

  if (from.category === "PAUSED" && to.category !== "CANCELLED") {
    if (!ctx.previousStatusName || to.name !== ctx.previousStatusName) {
      return deny(
        "RESUME_TO_PREVIOUS_ONLY",
        `A paused task can only return to "${ctx.previousStatusName ?? "its previous status"}" or be cancelled.`,
      );
    }
    kind = "RESUME";
  } else if (!ctx.allowedTargets.includes(to.name)) {
    return deny("MOVE_NOT_ALLOWED", `Moving from "${from.name}" to "${to.name}" is not allowed.`);
  }

  if (from.category === "DONE") {
    kind = "REOPEN";
    if (!hasText(ctx.reason))
      return deny("REASON_REQUIRED", "Give a reason for reopening this task.");
  }
  if (from.category === "CANCELLED") {
    kind = "RESTORE";
    if (!hasText(ctx.reason))
      return deny("REASON_REQUIRED", "Give a reason for restoring this task.");
  }

  if (to.category === "PAUSED" && to.name === "Blocked" && !hasText(ctx.reason)) {
    return deny("REASON_REQUIRED", "Say what is blocking this task.");
  }

  if (to.category === "ACTIVE" && ctx.trackingApplies && !ctx.hasEstimate) {
    return deny("ESTIMATE_REQUIRED", "Add an estimate before starting this task.");
  }

  if (
    (to.category === "REVIEW" || to.category === "DONE") &&
    ctx.overEstimate &&
    !ctx.hasOverrunReason
  ) {
    return deny(
      "OVERRUN_REASON_REQUIRED",
      "This task is over its estimate. Add an overrun reason first.",
    );
  }

  if (to.category === "DONE") {
    if (from.category === "ACTIVE" && ctx.reviewRequired) {
      return deny("REVIEW_REQUIRED", "This workspace requires review before a task is done.");
    }
    if (ctx.openBlockers > 0 || ctx.openRequiredSubtasks > 0) {
      if (!ctx.managerOverride) {
        return deny(
          "OPEN_DEPENDENCIES",
          `Finish ${ctx.openBlockers} blocking task(s) and ${ctx.openRequiredSubtasks} required subtask(s) first.`,
        );
      }
      if (!hasText(ctx.reason)) return deny("REASON_REQUIRED", "Give a reason for the override.");
    }
  }

  return {
    ok: true,
    kind,
    stopTimers: to.category === "PAUSED" || to.category === "DONE" || to.category === "CANCELLED",
    incrementCycle: kind === "REOPEN",
    requiresApproval: from.category === "REVIEW" && to.category === "DONE" && ctx.reviewRequired,
  };
}
