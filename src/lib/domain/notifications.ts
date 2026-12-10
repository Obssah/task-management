/** Notification triggers, priorities and delivery rules (SPEC.md §8). Pure, no I/O. */

export type Priority = "URGENT" | "NORMAL" | "LOW";

export interface TriggerDef {
  label: string;
  priority: Priority;
  push: boolean;
  email: boolean;
  /** An Admin may make it mandatory (§8.1 names approvals, follow-ups, timer warnings). */
  canBeMandatory: boolean;
  mandatoryByDefault?: boolean;
}

/** §8.1 triggers. The inbox always receives every notification. */
export const TRIGGERS = {
  assignment: {
    label: "Assigned to you",
    priority: "NORMAL",
    push: true,
    email: false,
    canBeMandatory: false,
  },
  mention: {
    label: "Mentioned you",
    priority: "NORMAL",
    push: true,
    email: false,
    canBeMandatory: false,
  },
  comment: {
    label: "New comment",
    priority: "NORMAL",
    push: false,
    email: false,
    canBeMandatory: false,
  },
  status: {
    label: "Status moved",
    priority: "LOW",
    push: false,
    email: false,
    canBeMandatory: false,
  },
  due_soon: {
    label: "Due soon",
    priority: "NORMAL",
    push: true,
    email: false,
    canBeMandatory: false,
  },
  overdue: { label: "Overdue", priority: "NORMAL", push: true, email: true, canBeMandatory: false },
  follow_up_due: {
    label: "Follow-up asked",
    priority: "URGENT",
    push: true,
    email: false,
    canBeMandatory: true,
    mandatoryByDefault: true,
  },
  follow_up_missed: {
    label: "Follow-up missed",
    priority: "NORMAL",
    push: true,
    email: true,
    canBeMandatory: true,
    mandatoryByDefault: true,
  },
  follow_up_answered: {
    label: "Follow-up answered",
    priority: "NORMAL",
    push: false,
    email: false,
    canBeMandatory: false,
  },
  estimate_threshold: {
    label: "Estimate 80% / 100%",
    priority: "NORMAL",
    push: true,
    email: false,
    canBeMandatory: false,
  },
  approval_requested: {
    label: "Approval waiting on you",
    priority: "URGENT",
    push: true,
    email: true,
    canBeMandatory: true,
    mandatoryByDefault: true,
  },
  approval_decided: {
    label: "Approval decided",
    priority: "NORMAL",
    push: true,
    email: false,
    canBeMandatory: true,
  },
  timer_auto_paused: {
    label: "Timer auto-paused",
    priority: "URGENT",
    push: true,
    email: false,
    canBeMandatory: true,
    mandatoryByDefault: true,
  },
  reassignment_needed: {
    label: "Reassignment needed",
    priority: "NORMAL",
    push: false,
    email: true,
    canBeMandatory: false,
  },
  access_removed: {
    label: "Removed from a workspace",
    priority: "URGENT",
    push: false,
    email: true,
    canBeMandatory: false,
  },
  report_ready: {
    label: "Report ready",
    priority: "LOW",
    push: false,
    email: true,
    canBeMandatory: false,
  },
  import_finished: {
    label: "Import finished",
    priority: "LOW",
    push: true,
    email: false,
    canBeMandatory: false,
  },
  // §15.8 attendance.
  clock_in_reminder: {
    label: "Reminder to clock in",
    priority: "NORMAL",
    push: true,
    email: false,
    canBeMandatory: true,
  },
  clock_out_missing: {
    label: "Clock out missing",
    priority: "NORMAL",
    push: true,
    email: true,
    canBeMandatory: true,
  },
  attendance_flag: {
    label: "Punch to review",
    priority: "NORMAL",
    push: true,
    email: false,
    canBeMandatory: true,
  },
  attendance_correction: {
    label: "Attendance correction asked or decided",
    priority: "NORMAL",
    push: true,
    email: false,
    canBeMandatory: true,
  },
  attendance_device: {
    label: "Attendance phone waiting or decided",
    priority: "NORMAL",
    push: true,
    email: true,
    canBeMandatory: true,
  },
} as const satisfies Record<string, TriggerDef>;

export type TriggerKind = keyof typeof TRIGGERS;
export const TRIGGER_KINDS = Object.keys(TRIGGERS) as TriggerKind[];
export const isTrigger = (k: string): k is TriggerKind => k in TRIGGERS;

/** §8.1: several events on one task within 2 minutes collapse into one notification. */
export const COLLAPSE_WINDOW_MS = 2 * 60_000;
/** §8.2: unread Urgent items fall back to email after 15 minutes. */
export const URGENT_EMAIL_AFTER_MS = 15 * 60_000;
/** §8.2 toasts. */
export const TOAST_MS = 6000;
export const MAX_TOASTS = 3;

export interface OrgDefault {
  push: boolean;
  email: boolean;
  mandatory: boolean;
}

export interface Channels {
  push: boolean;
  email: boolean;
  mandatory: boolean;
}

/** Person's choice, else org default, else built-in default. Mandatory forces both on. */
export function channelsFor(
  kind: TriggerKind,
  personal: Record<string, { push?: boolean; email?: boolean }> | null | undefined,
  orgDefault: OrgDefault | null | undefined,
): Channels {
  const t: TriggerDef = TRIGGERS[kind];
  const mandatory = orgDefault ? orgDefault.mandatory && t.canBeMandatory : !!t.mandatoryByDefault;
  const base = { push: orgDefault?.push ?? t.push, email: orgDefault?.email ?? t.email };
  if (mandatory) return { push: true, email: base.email, mandatory };
  const mine = personal?.[kind];
  return {
    push: mine?.push ?? base.push,
    email: mine?.email ?? base.email,
    mandatory,
  };
}

export type PushDecision =
  | { send: true }
  | { send: false; reason: "low" | "off" | "tab_focused" | "quiet_hours" | "no_subscription" };

/**
 * §8.2: push only when the app is closed or not the focused window, never in quiet hours,
 * never for Low items, and only to someone with a live subscription.
 */
export function decidePush(i: {
  priority: Priority;
  enabled: boolean;
  anyTabFocused: boolean;
  quiet: boolean;
  subscriptions: number;
}): PushDecision {
  if (i.priority === "LOW") return { send: false, reason: "low" };
  if (!i.enabled) return { send: false, reason: "off" };
  if (i.anyTabFocused) return { send: false, reason: "tab_focused" };
  if (i.quiet) return { send: false, reason: "quiet_hours" };
  if (i.subscriptions === 0) return { send: false, reason: "no_subscription" };
  return { send: true };
}

/** In-app presentation: Urgent may be an action popup, Normal a toast, Low inbox only. */
export function presentation(p: Priority): "action" | "toast" | "inbox" {
  return p === "URGENT" ? "action" : p === "NORMAL" ? "toast" : "inbox";
}

export interface DeviceMessage {
  title: string;
  body: string;
  url: string;
}

/**
 * What leaves our servers for a device or mailbox. For restricted workspaces nothing about
 * the item is shown (§2.2, §8.2): "You have an update", plus a link that needs sign-in.
 */
export function deviceMessage(
  n: { title: string; body: string; url: string },
  restricted: boolean,
): DeviceMessage {
  if (restricted) return { title: "You have an update", body: "", url: n.url };
  return { title: n.title, body: n.body.slice(0, 180), url: n.url };
}

export function collapsedTitle(count: number, taskKey: string, firstTitle: string): string {
  return count <= 1 ? firstTitle : `${count} updates on ${taskKey}`;
}

/** Snooze presets (§8.1), computed in the person's timezone by the caller. */
export const SNOOZE_PRESETS = ["1h", "tomorrow", "next_week"] as const;
export type SnoozePreset = (typeof SNOOZE_PRESETS)[number];
