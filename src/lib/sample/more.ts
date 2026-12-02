/** Sample data for the timesheet, attention inbox, dashboard and admin screens (phase 0). */
import type { OnOffInherit } from "@/lib/domain/tracking";

/** Week of Mon 30 Nov – Sun 6 Dec 2026. */
export const WEEK_DAYS = [
  "2026-11-30",
  "2026-12-01",
  "2026-12-02",
  "2026-12-03",
  "2026-12-04",
  "2026-12-05",
  "2026-12-06",
];

export interface TimesheetRow {
  taskId: string | null;
  label: string;
  restricted?: boolean;
  minutes: number[]; // per day, Mon..Sun
}

export const timesheet: TimesheetRow[] = [
  {
    taskId: "t-1",
    label: "WEB-101 Design the task detail side panel",
    minutes: [95, 120, 47, 0, 0, 0, 0],
  },
  {
    taskId: "t-7",
    label: "MOB-22 Swipeable board columns on phones",
    minutes: [60, 30, 0, 0, 0, 0, 0],
  },
  {
    taskId: "t-4",
    label: "WEB-104 Mini-timer bar in the top bar",
    minutes: [150, 0, 0, 0, 0, 0, 0],
  },
  {
    taskId: "t-9",
    label: "ONB-7 Prepare laptop and accounts for new hires",
    minutes: [0, 45, 30, 0, 0, 0, 0],
  },
  // §2.3: restricted hours shown to non-members as one untitled line.
  { taskId: null, label: "Restricted work", restricted: true, minutes: [60, 90, 0, 0, 0, 0, 0] },
];

export const SCHEDULED_MIN_PER_DAY = 480;

export type AttentionKind =
  "overdue" | "blocked" | "over-estimate" | "stale" | "missed-follow-up" | "approval" | "reassign";

export interface AttentionItem {
  id: string;
  kind: AttentionKind;
  taskId: string;
  personId: string;
  detail: string;
}

export const attention: AttentionItem[] = [
  {
    id: "a1",
    kind: "approval",
    taskId: "t-3",
    personId: "u-sara",
    detail: "Completion approval requested 32 min ago",
  },
  {
    id: "a2",
    kind: "approval",
    taskId: "t-1",
    personId: "u-sara",
    detail: "Estimate change 8h → 10h requested yesterday",
  },
  {
    id: "a3",
    kind: "overdue",
    taskId: "t-5",
    personId: "u-yonas",
    detail: "Due Dec 1, 1 day overdue",
  },
  {
    id: "a4",
    kind: "blocked",
    taskId: "t-5",
    personId: "u-yonas",
    detail: "Blocked 2 days: waiting for security review",
  },
  {
    id: "a5",
    kind: "over-estimate",
    taskId: "t-3",
    personId: "u-sara",
    detail: "110% of estimate used; overrun reason given",
  },
  {
    id: "a6",
    kind: "missed-follow-up",
    taskId: "t-2",
    personId: "u-daniel",
    detail: "Follow-up at 09:30 not answered (1st miss)",
  },
  {
    id: "a7",
    kind: "stale",
    taskId: "t-8",
    personId: "u-sara",
    detail: "No update in 6 working days",
  },
  {
    id: "a8",
    kind: "reassign",
    taskId: "t-6",
    personId: "u-daniel",
    detail: "Assignee removed from workspace",
  },
];

export interface Kpi {
  id: string;
  label: string;
  value: string;
  previous: string;
  /** Positive = better than the previous period. */
  better: boolean | null;
  change: string;
  definition: string;
}

export const kpis: Kpi[] = [
  {
    id: "on-time",
    label: "On-time rate",
    value: "86%",
    previous: "79%",
    better: true,
    change: "+7 pts",
    definition: "Completed on or before due ÷ completed with a due date",
  },
  {
    id: "cycle",
    label: "Median cycle time",
    value: "2.4 days",
    previous: "2.1 days",
    better: false,
    change: "+0.3 days",
    definition: "First In progress → Done, excluding paused time",
  },
  {
    id: "accuracy",
    label: "Estimate accuracy",
    value: "1.08×",
    previous: "1.15×",
    better: true,
    change: "−0.07×",
    definition: "Logged ÷ baseline estimate on completed tasks",
  },
  {
    id: "throughput",
    label: "Throughput",
    value: "23 / week",
    previous: "23 / week",
    better: null,
    change: "No change",
    definition: "Tasks done per week",
  },
];

export const throughput: { week: string; done: number }[] = [
  { week: "Oct 12", done: 14 },
  { week: "Oct 19", done: 18 },
  { week: "Oct 26", done: 16 },
  { week: "Nov 2", done: 21 },
  { week: "Nov 9", done: 19 },
  { week: "Nov 16", done: 24 },
  { week: "Nov 23", done: 23 },
  { week: "Nov 30", done: 23 },
];

export const workload: { personId: string; loggedH: number; scheduledH: number }[] = [
  { personId: "u-abebe", loggedH: 34.5, scheduledH: 40 },
  { personId: "u-sara", loggedH: 41, scheduledH: 40 },
  { personId: "u-daniel", loggedH: 28, scheduledH: 40 },
  { personId: "u-yonas", loggedH: 22.5, scheduledH: 32 },
  { personId: "u-hanna", loggedH: 18, scheduledH: 40 },
];

export interface TrackingSettings {
  global: "ON" | "OFF";
  workspaces: Record<string, OnOffInherit>;
  users: Record<string, OnOffInherit>;
}

export const trackingSettings: TrackingSettings = {
  global: "ON",
  workspaces: { "w-product": "INHERIT", "w-ops": "OFF", "w-mgmt": "INHERIT" },
  users: {
    "u-abebe": "INHERIT",
    "u-sara": "INHERIT",
    "u-daniel": "INHERIT",
    "u-hanna": "OFF",
    "u-yonas": "ON",
  },
};

export const userDirectory: {
  id: string;
  email: string;
  orgRole: string;
  managerId: string | null;
  lastActive: string;
  status: "Active" | "Invited" | "Deactivated";
}[] = [
  {
    id: "u-hanna",
    email: "hanna@company.test",
    orgRole: "Super Admin",
    managerId: null,
    lastActive: "5 min ago",
    status: "Active",
  },
  {
    id: "u-abebe",
    email: "abebe@company.test",
    orgRole: "Admin",
    managerId: "u-hanna",
    lastActive: "Now",
    status: "Active",
  },
  {
    id: "u-sara",
    email: "sara@company.test",
    orgRole: "Member",
    managerId: "u-abebe",
    lastActive: "12 min ago",
    status: "Active",
  },
  {
    id: "u-daniel",
    email: "daniel@company.test",
    orgRole: "Member",
    managerId: "u-sara",
    lastActive: "1 h ago",
    status: "Active",
  },
  {
    id: "u-yonas",
    email: "yonas@company.test",
    orgRole: "Member",
    managerId: "u-sara",
    lastActive: "Yesterday",
    status: "Active",
  },
];
