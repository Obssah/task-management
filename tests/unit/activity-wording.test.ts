import { describe, expect, it } from "vitest";
import { describeEvent, STALE_LABEL } from "@/lib/domain/activity";

const names: Record<string, string> = { u1: "Abebe", u2: "Sara" };
const name = (id: string) => names[id] ?? "someone";

describe("history wording §6.3: every audited action reads as a sentence", () => {
  const cases: [action: string, changes: Record<string, unknown> | null, line: string][] = [
    ["task.create", null, "Created the task"],
    ["task.update", { title: { from: "Old", to: "New" } }, "Changed title from “Old” to “New”"],
    [
      "task.update",
      { title: { from: "x".repeat(81), to: "Short" }, version: 4 },
      `Changed title from “${"x".repeat(77)}…” to “Short”`,
    ],
    [
      "task.update",
      { dueAt: { from: null, to: "2026-12-24T09:00:00.000Z" } },
      "Changed due date from none to 2026-12-24",
    ],
    ["task.update", { startAt: { from: 5, to: null } }, "Changed start date from 5 to none"],
    ["task.update", { estimateMin: { from: 45, to: 120 } }, "Changed estimate from 45m to 2h"],
    [
      "task.update",
      { estimateMin: { from: null, to: 90 } },
      "Changed estimate from none to 1h 30m",
    ],
    [
      "task.update",
      { estimateLocked: { from: false, to: true } },
      "Changed estimate lock from false to true",
    ],
    ["task.update", { colour: { from: "red", to: "" } }, "Changed colour from “red” to “”"],
    ["task.update", { title: "bare value" }, "Changed title"],
    [
      "task.update",
      { title: { from: "a", to: "b" }, priority: { from: "LOW", to: "HIGH" } },
      "Changed title, priority",
    ],
    ["task.update", { version: 2 }, "Changed the task"],
    ["task.update", null, "Changed the task"],
    ["task.status_changed", { from: "To do", to: null }, "Moved from To do to none"],
    [
      "task.move",
      { from: "In progress", to: "Done", reason: "Shipped" },
      "Moved from In progress to Done (Shipped)",
    ],
    [
      "task.move_in",
      { from: { key: "OPS" }, to: { key: "ENG" } },
      "Moved between workspaces: OPS → ENG",
    ],
    ["task.move_out", {}, "Moved between workspaces: none → none"],
    ["task.assign", { assignees: { to: ["u1", "u2", "u9"] } }, "Assigned to Abebe, Sara, someone"],
    ["task.assign", { assignees: { to: [] } }, "Removed all assignees"],
    ["task.assign", {}, "Removed all assignees"],
    ["task.labels", { to: ["bug", "ui"] }, "Set labels to bug, ui"],
    ["task.labels", {}, "Set labels to none"],
    ["task.field", { field: "Budget", from: 10, to: "" }, "Changed Budget from 10 to none"],
    ["task.checklist_add", { text: "Write tests" }, "Added checklist item “Write tests”"],
    ["task.dependency_add", null, "Added a dependency"],
    ["task.dependency_remove", null, "Removed a dependency"],
    ["task.recurrence", { mode: "weekly" }, "Set the task to repeat"],
    ["task.recurrence", { mode: null }, "Stopped the task repeating"],
    ["task.recur", null, "Created the next repeat"],
    ["task.trash", null, "Moved to Trash"],
    ["task.restore", null, "Restored from Trash"],
    ["task.purge", null, "Erased from Trash"],
    ["task.archive", null, "Archived"],
    ["task.unarchive", null, "Unarchived"],
    ["task.description_restore", null, "Restored an earlier description"],
    ["comment.create", {}, "Commented"],
    ["comment.create", { parentId: "c1" }, "Replied to a comment"],
    ["comment.edit", null, "Edited a comment"],
    ["comment.delete", null, "Deleted a comment"],
    ["timer.start", null, "Started a timer"],
    ["timer.resume", null, "Resumed the timer"],
    ["timer.pause", {}, "Paused the timer"],
    ["timer.pause", { why: "switch" }, "Paused the timer (switched task)"],
    ["timer.stop", null, "Stopped the timer"],
    ["timer.auto_pause", null, "Timer paused automatically"],
    ["timer.prompt", null, "Asked “Still working?”"],
    ["timer.review", { keep: true }, "Kept the reviewed time"],
    ["timer.review", { keep: false, discardedMin: 75 }, "Discarded 1h 15m of time"],
    ["time.manual_add", {}, "Logged time by hand"],
    ["time.manual_add", { pending: true }, "Logged time by hand (waiting for approval)"],
    ["time.edit", null, "Edited a time entry"],
    ["time.correction", {}, "Corrected a time entry"],
    ["time.correction", { reason: "Typo" }, "Corrected a time entry (Typo)"],
    ["time.delete", null, "Removed a time entry"],
    ["time.approve", null, "Approved logged time"],
    ["approval.request", { kind: "ESTIMATE_CHANGE" }, "Asked for approval: change the estimate"],
    ["approval.request", {}, "Asked for approval: a change"],
    ["approval.approve", { kind: "MANUAL_TIME" }, "Approved: time logged by hand"],
    ["approval.approve", {}, "Approved: a request"],
    ["approval.reject", {}, "Requested changes: a request"],
    ["approval.escalate", null, "Approval escalated"],
    ["follow_up.create", null, "Set up a follow-up"],
    ["follow_up.cancel", null, "Cancelled a follow-up"],
    ["follow_up.send", null, "Asked for an update"],
    ["follow_up.respond", {}, "Answered a follow-up"],
    ["follow_up.respond", { late: true }, "Answered a follow-up (late)"],
    ["follow_up.missed", null, "Missed a follow-up"],
    ["auth.login", null, "Signed in"],
    ["auth.logout", null, "Signed out"],
    ["auth.sessions_revoked", null, "Signed out everywhere"],
    ["auth.2fa_enable_started", null, "Turned on two-factor authentication"],
    ["auth.2fa_enable", null, "Turned on two-factor authentication"],
    ["auth.2fa_disable", null, "Turned off two-factor authentication"],
    ["user.deactivate", null, "Deactivated a person"],
    ["user.reactivate", null, "Reactivated a person"],
    ["user.role_change", { to: "ADMIN" }, "Changed a role to ADMIN"],
    ["user.role_change", {}, "Changed a role"],
    ["user.manager_change", null, "Changed a reporting manager"],
    ["user.erase", null, "Erased a person’s identity"],
    ["invitation.create", null, "Sent an invitation"],
    ["invitation.accept", null, "Accepted an invitation"],
    ["access.revoked", null, "Lost access to a workspace"],
    ["workspace.member_add", null, "Added a workspace member"],
    ["workspace.member_remove", null, "Removed a workspace member"],
    [
      "settings.activity",
      { viewTracking: false, staleNoTimeDays: 3, somethingElse: 1 },
      "Changed view tracking, “no time” staleness, somethingElse",
    ],
    [
      "leave.add",
      { start: "2026-12-22", end: "2026-12-26" },
      "Recorded leave 2026-12-22 – 2026-12-26",
    ],
    ["leave.remove", null, "Removed leave"],
    ["timesheet.submit", null, "Submitted a timesheet"],
    ["timesheet.approve", null, "Approved a timesheet"],
    ["timesheet.reject", null, "Declined a timesheet"],
    ["timesheet.export", null, "Exported a timesheet"],
    ["audit.export", null, "Exported the audit log"],
    ["audit.purge", { purged: 120 }, "Removed 120 audit entries past retention"],
    ["me.export", null, "Downloaded their data"],
    ["webhook.secret_rotated", null, "Webhook secret rotated"],
  ];

  it.each(cases)("%s %j", (action, changes, line) => {
    expect(describeEvent(action, changes, name)).toBe(line);
  });

  it("names people as “someone” when no resolver is given", () => {
    expect(describeEvent("task.assign", { assignees: { to: ["u1"] } })).toBe("Assigned to someone");
  });
});

describe("staleness labels §6.1", () => {
  it("say “day” for one and “days” otherwise", () => {
    expect(STALE_LABEL["not-opened"](1)).toBe("Not opened by the assignee for 1 working day");
    expect(STALE_LABEL["not-opened"](4)).toBe("Not opened by the assignee for 4 working days");
    expect(STALE_LABEL["no-update"](1)).toBe("No update for 1 working day");
    expect(STALE_LABEL["no-update"](2)).toBe("No update for 2 working days");
    expect(STALE_LABEL["no-time"](1)).toBe("No time logged for 1 working day");
    expect(STALE_LABEL["no-time"](3)).toBe("No time logged for 3 working days");
  });
});
