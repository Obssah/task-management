/**
 * Activity signals and history wording (SPEC.md §6.1, §6.3). Pure: no database, no clock.
 */
import { localParts } from "./working-time";

/** §6.1: one recorded view per person and task per 5 minutes at most. */
export const VIEW_THROTTLE_MS = 5 * 60_000;

export interface StaleSchedule {
  timeZone: string;
  /** 0 = Sunday … 6 = Saturday. */
  days: readonly number[];
  holidays: ReadonlySet<string>;
  /** Approved leave, inclusive local dates (YYYY-MM-DD). */
  leave: readonly { start: string; end: string }[];
}

const DAY = 86_400_000;
/** Days since 1970-01-01 for a YYYY-MM-DD date. */
const dayNo = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) / DAY;
};
/** 1970-01-01 was a Thursday. */
const dowOfDay = (n: number) => (((n + 4) % 7) + 7) % 7;
/** Counting stops after about three years, however long a task has been untouched. */
const MAX_DAYS = 1100;

/**
 * Working days that have passed since `from`, counted by the person's local dates: each day
 * after the day of `from`, up to and including today, that is a working weekday, not a
 * holiday and not approved leave. Weekends, holidays and leave never make a task stale.
 *
 * Whole weeks are counted at once, then holidays and leave days are taken off, so the cost
 * doesn't grow with the length of the gap (§12: this runs for every candidate task).
 */
export function workingDaysSince(from: Date, now: Date, s: StaleSchedule): number {
  if (now <= from) return 0;
  const start = dayNo(localParts(from, s.timeZone).date);
  const end = Math.min(dayNo(localParts(now, s.timeZone).date), start + MAX_DAYS);
  if (end <= start) return 0;
  const working = (n: number) => s.days.includes(dowOfDay(n));
  const span = end - start;
  const weeks = Math.floor(span / 7);
  let n = weeks * new Set(s.days).size;
  for (let d = start + 1 + weeks * 7; d <= end; d++) if (working(d)) n++;
  // Days off: holidays and leave inside the range that fall on working weekdays, once each.
  const off = new Set<number>();
  for (const h of s.holidays) {
    const d = dayNo(h);
    if (d > start && d <= end && working(d)) off.add(d);
  }
  for (const l of s.leave) {
    const a = Math.max(dayNo(l.start), start + 1);
    const b = Math.min(dayNo(l.end), end);
    for (let d = a; d <= b; d++) if (working(d)) off.add(d);
  }
  return n - off.size;
}

export type StaleKind = "not-opened" | "no-update" | "no-time";

export interface StaleThresholds {
  notOpenedDays: number | null;
  noUpdateDays: number | null;
  noTimeDays: number | null;
}

export interface StaleInput {
  createdAt: Date;
  /** The accountable assignee's last view; null if never. */
  lastOpenedAt: Date | null;
  lastUpdateAt: Date | null;
  lastTimeAt: Date | null;
  /** "No time logged" applies only where time tracking is on. */
  trackingOn: boolean;
  /** "Not opened" is skipped when view tracking is switched off. */
  viewTracking: boolean;
}

export interface StaleFlag {
  kind: StaleKind;
  days: number;
}

/** §6.1 staleness flags. A signal that never happened counts from the task's creation. */
export function staleFlags(
  t: StaleInput,
  th: StaleThresholds,
  s: StaleSchedule,
  now: Date,
): StaleFlag[] {
  const out: StaleFlag[] = [];
  const check = (kind: StaleKind, limit: number | null, at: Date | null) => {
    if (limit === null || limit <= 0) return;
    const days = workingDaysSince(at ?? t.createdAt, now, s);
    if (days >= limit) out.push({ kind, days });
  };
  if (t.viewTracking) check("not-opened", th.notOpenedDays, t.lastOpenedAt);
  check("no-update", th.noUpdateDays, t.lastUpdateAt);
  if (t.trackingOn) check("no-time", th.noTimeDays, t.lastTimeAt);
  return out;
}

export const STALE_LABEL: Record<StaleKind, (d: number) => string> = {
  "not-opened": (d) => `Not opened by the assignee for ${d} working day${d === 1 ? "" : "s"}`,
  "no-update": (d) => `No update for ${d} working day${d === 1 ? "" : "s"}`,
  "no-time": (d) => `No time logged for ${d} working day${d === 1 ? "" : "s"}`,
};

// ---------------------------------------------------------------------------
// History wording (§6.3 task History tab, last update "what").

export type HistoryType = "all" | "changes" | "status" | "comments" | "time" | "approvals";

export function historyType(action: string): Exclude<HistoryType, "all"> {
  if (action.startsWith("comment.")) return "comments";
  if (action.startsWith("timer.") || action.startsWith("time.")) return "time";
  if (action.startsWith("approval.") || action.startsWith("follow_up.")) return "approvals";
  if (
    action === "task.move" ||
    action === "task.status_changed" ||
    action === "task.move_in" ||
    action === "task.move_out"
  )
    return "status";
  return "changes";
}

type Changes = Record<string, unknown> | null | undefined;
const str = (v: unknown) => (v === null || v === undefined || v === "" ? "none" : String(v));
const FIELD: Record<string, string> = {
  title: "title",
  description: "description",
  priority: "priority",
  dueAt: "due date",
  startAt: "start date",
  estimateMin: "estimate",
  estimateLocked: "estimate lock",
  blockedReason: "blocked reason",
  overrunReason: "overrun reason",
  parentId: "parent task",
  tracking: "time tracking",
};
const fmtMin = (v: unknown) => {
  if (typeof v !== "number") return str(v);
  const h = Math.floor(v / 60);
  const m = v % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
};
const fmtVal = (key: string, v: unknown) => {
  if (key === "estimateMin") return fmtMin(v);
  if (key === "dueAt" || key === "startAt") return typeof v === "string" ? v.slice(0, 10) : str(v);
  if (key === "description") return "";
  if (typeof v === "string" && v.length > 80) return `“${v.slice(0, 77)}…”`;
  return typeof v === "string" ? `“${v}”` : str(v);
};

/**
 * One line describing an audited event, for the History tab and "last update". `name` turns a
 * user id into a display name (ids it can't resolve read as "someone").
 */
export function describeEvent(
  action: string,
  changes: Changes,
  name: (id: string) => string = () => "someone",
): string {
  const c = changes ?? {};
  switch (action) {
    case "task.create":
      return "Created the task";
    case "task.update": {
      const keys = Object.keys(c).filter((k) => k !== "version");
      if (keys.length === 1) {
        const k = keys[0]!;
        const v = c[k] as { from?: unknown; to?: unknown } | undefined;
        if (k === "description") return "Edited the description";
        if (v && typeof v === "object" && "to" in v)
          return `Changed ${FIELD[k] ?? k} from ${fmtVal(k, v.from)} to ${fmtVal(k, v.to)}`;
      }
      return `Changed ${keys.map((k) => FIELD[k] ?? k).join(", ") || "the task"}`;
    }
    case "task.move":
    case "task.status_changed":
      return `Moved from ${str(c.from)} to ${str(c.to)}${c.reason ? ` (${String(c.reason)})` : ""}`;
    case "task.move_in":
    case "task.move_out": {
      const from = (c.from as { key?: string } | undefined)?.key;
      const to = (c.to as { key?: string } | undefined)?.key;
      return `Moved between workspaces: ${str(from)} → ${str(to)}`;
    }
    case "task.assign": {
      const to = ((c.assignees as { to?: string[] } | undefined)?.to ?? []).map(name);
      return to.length ? `Assigned to ${to.join(", ")}` : "Removed all assignees";
    }
    case "task.labels":
      return `Set labels to ${((c.to as string[] | undefined) ?? []).join(", ") || "none"}`;
    case "task.field":
      return `Changed ${str(c.field)} from ${str(c.from)} to ${str(c.to)}`;
    case "task.checklist_add":
      return `Added checklist item ${fmtVal("x", c.text)}`;
    case "task.dependency_add":
      return "Added a dependency";
    case "task.dependency_remove":
      return "Removed a dependency";
    case "task.recurrence":
      return c.mode ? "Set the task to repeat" : "Stopped the task repeating";
    case "task.recur":
      return "Created the next repeat";
    case "task.trash":
      return "Moved to Trash";
    case "task.restore":
      return "Restored from Trash";
    case "task.purge":
      return "Erased from Trash";
    case "task.archive":
      return "Archived";
    case "task.unarchive":
      return "Unarchived";
    case "task.description_restore":
      return "Restored an earlier description";
    case "comment.create":
      return c.parentId ? "Replied to a comment" : "Commented";
    case "comment.edit":
      return "Edited a comment";
    case "comment.delete":
      return "Deleted a comment";
    case "timer.start":
      return "Started a timer";
    case "timer.resume":
      return "Resumed the timer";
    case "timer.pause":
      return c.why === "switch" ? "Paused the timer (switched task)" : "Paused the timer";
    case "timer.stop":
      return "Stopped the timer";
    case "timer.auto_pause":
      return "Timer paused automatically";
    case "timer.prompt":
      return "Asked “Still working?”";
    case "timer.review":
      return c.keep ? "Kept the reviewed time" : `Discarded ${fmtMin(c.discardedMin)} of time`;
    case "time.manual_add":
      return c.pending ? "Logged time by hand (waiting for approval)" : "Logged time by hand";
    case "time.edit":
      return "Edited a time entry";
    case "time.correction":
      return `Corrected a time entry${c.reason ? ` (${String(c.reason)})` : ""}`;
    case "time.delete":
      return "Removed a time entry";
    case "time.approve":
      return "Approved logged time";
    case "approval.request":
      return `Asked for approval: ${KIND[String(c.kind)] ?? "a change"}`;
    case "approval.approve":
      return `Approved: ${KIND[String(c.kind)] ?? "a request"}`;
    case "approval.reject":
      return `Requested changes: ${KIND[String(c.kind)] ?? "a request"}${c.comment ? ` (${String(c.comment)})` : ""}`;
    case "approval.escalate":
      return "Approval escalated";
    case "follow_up.create":
      return "Set up a follow-up";
    case "follow_up.cancel":
      return "Cancelled a follow-up";
    case "follow_up.send":
      return "Asked for an update";
    case "follow_up.respond":
      return c.late ? "Answered a follow-up (late)" : "Answered a follow-up";
    case "follow_up.missed":
      return "Missed a follow-up";
    case "auth.login":
      return "Signed in";
    case "auth.logout":
      return "Signed out";
    case "auth.sessions_revoked":
      return "Signed out everywhere";
    case "auth.2fa_enable_started":
    case "auth.2fa_enable":
      return "Turned on two-factor authentication";
    case "auth.2fa_disable":
      return "Turned off two-factor authentication";
    case "user.deactivate":
      return "Deactivated a person";
    case "user.reactivate":
      return "Reactivated a person";
    case "user.role_change":
      return `Changed a role${c.to ? ` to ${String(c.to)}` : ""}`;
    case "user.manager_change":
      return "Changed a reporting manager";
    case "user.erase":
      return "Erased a person’s identity";
    case "invitation.create":
      return "Sent an invitation";
    case "invitation.accept":
      return "Accepted an invitation";
    case "access.revoked":
      return "Lost access to a workspace";
    case "workspace.member_add":
      return "Added a workspace member";
    case "workspace.member_remove":
      return "Removed a workspace member";
    case "settings.activity":
      return `Changed ${Object.keys(c)
        .map((k) => SETTING[k] ?? k)
        .join(", ")}`;
    case "leave.add":
      return `Recorded leave ${str(c.start)} – ${str(c.end)}`;
    case "leave.remove":
      return "Removed leave";
    case "timesheet.submit":
      return "Submitted a timesheet";
    case "timesheet.approve":
      return "Approved a timesheet";
    case "timesheet.reject":
      return "Declined a timesheet";
    case "timesheet.export":
      return "Exported a timesheet";
    case "audit.export":
      return "Exported the audit log";
    case "audit.purge":
      return `Removed ${str(c.purged)} audit entries past retention`;
    case "me.export":
      return "Downloaded their data";
    default:
      return action.replace(/[._]/g, " ").replace(/^\w/, (x) => x.toUpperCase());
  }
}

const SETTING: Record<string, string> = {
  viewTracking: "view tracking",
  readReceipts: "read receipts",
  loginActivity: "login activity",
  staleNotOpenedDays: "“not opened” staleness",
  staleNoUpdateDays: "“no update” staleness",
  staleNoTimeDays: "“no time” staleness",
  auditRetentionDays: "audit log retention",
  activityRetentionDays: "activity retention",
};

const KIND: Record<string, string> = {
  TASK_COMPLETION: "complete the task",
  ESTIMATE_CHANGE: "change the estimate",
  MANUAL_TIME: "time logged by hand",
};
