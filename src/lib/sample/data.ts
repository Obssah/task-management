/**
 * Sample data for design review (SPEC.md UI/UX process). Replaced by real data per phase.
 */
import type { DefaultStatus } from "@/lib/domain/workflow";

export type Priority = "URGENT" | "HIGH" | "MEDIUM" | "LOW";

export interface SampleUser {
  id: string;
  name: string;
  initials: string;
  role: string;
}

export interface SampleWorkspace {
  id: string;
  name: string;
  visibility: "PUBLIC" | "PRIVATE" | "RESTRICTED";
  projects: { id: string; name: string }[];
}

export interface SampleTask {
  id: string;
  key: string;
  title: string;
  projectId: string;
  status: DefaultStatus;
  priority: Priority;
  assigneeIds: string[];
  accountableId: string;
  reporterId: string;
  due: string | null;
  estimateMin: number | null;
  loggedMin: number;
  labels: string[];
  subtasks: { done: number; total: number };
  comments: number;
  description: string;
}

export const ME = "u-abebe";

export const users: SampleUser[] = [
  { id: "u-abebe", name: "Abebe Kebede", initials: "AK", role: "Workspace Manager" },
  { id: "u-sara", name: "Sara Tesfaye", initials: "ST", role: "Member" },
  { id: "u-daniel", name: "Daniel Haile", initials: "DH", role: "Member" },
  { id: "u-hanna", name: "Hanna Girma", initials: "HG", role: "Admin" },
  { id: "u-yonas", name: "Yonas Bekele", initials: "YB", role: "Member" },
];

export const workspaces: SampleWorkspace[] = [
  {
    id: "w-product",
    name: "Product",
    visibility: "PUBLIC",
    projects: [
      { id: "p-web", name: "Web app" },
      { id: "p-mobile", name: "Mobile" },
    ],
  },
  {
    id: "w-ops",
    name: "Operations",
    visibility: "PRIVATE",
    projects: [{ id: "p-onboarding", name: "Onboarding" }],
  },
  {
    id: "w-mgmt",
    name: "Management",
    visibility: "RESTRICTED",
    projects: [{ id: "p-board", name: "Board meeting prep" }],
  },
];

export const tasks: SampleTask[] = [
  {
    id: "t-1",
    key: "WEB-101",
    title: "Design the task detail side panel",
    projectId: "p-web",
    status: "In progress",
    priority: "HIGH",
    assigneeIds: ["u-abebe", "u-sara"],
    accountableId: "u-abebe",
    reporterId: "u-hanna",
    due: "2026-12-04",
    estimateMin: 480,
    loggedMin: 310,
    labels: ["Design"],
    subtasks: { done: 3, total: 5 },
    comments: 6,
    description:
      "Side panel opens over the list and keeps the list in place. Expands to a full page.",
  },
  {
    id: "t-2",
    key: "WEB-102",
    title: "Board view drag and drop between columns",
    projectId: "p-web",
    status: "To do",
    priority: "MEDIUM",
    assigneeIds: ["u-daniel"],
    accountableId: "u-daniel",
    reporterId: "u-abebe",
    due: "2026-12-09",
    estimateMin: 360,
    loggedMin: 0,
    labels: ["Frontend"],
    subtasks: { done: 0, total: 3 },
    comments: 1,
    description: "Dragging a card moves the task through the allowed workflow moves only.",
  },
  {
    id: "t-3",
    key: "WEB-103",
    title: "Command palette search under 300 ms",
    projectId: "p-web",
    status: "In review",
    priority: "HIGH",
    assigneeIds: ["u-sara"],
    accountableId: "u-sara",
    reporterId: "u-abebe",
    due: "2026-12-03",
    estimateMin: 240,
    loggedMin: 265,
    labels: ["Performance"],
    subtasks: { done: 2, total: 2 },
    comments: 4,
    description: "Results within 300 ms from the last key press at seed scale.",
  },
  {
    id: "t-4",
    key: "WEB-104",
    title: "Mini-timer bar in the top bar",
    projectId: "p-web",
    status: "Done",
    priority: "MEDIUM",
    assigneeIds: ["u-abebe"],
    accountableId: "u-abebe",
    reporterId: "u-hanna",
    due: "2026-11-28",
    estimateMin: 180,
    loggedMin: 150,
    labels: ["Time tracking"],
    subtasks: { done: 1, total: 1 },
    comments: 2,
    description: "Persistent bar showing the running timer with pause and stop.",
  },
  {
    id: "t-5",
    key: "WEB-105",
    title: "Restricted workspace 404 parity test",
    projectId: "p-web",
    status: "Blocked",
    priority: "URGENT",
    assigneeIds: ["u-yonas"],
    accountableId: "u-yonas",
    reporterId: "u-hanna",
    due: "2026-12-01",
    estimateMin: 120,
    loggedMin: 45,
    labels: ["Security"],
    subtasks: { done: 0, total: 2 },
    comments: 3,
    description: "Responses for a restricted task and a missing one must be identical.",
  },
  {
    id: "t-6",
    key: "MOB-21",
    title: "Install prompt for the PWA on iOS",
    projectId: "p-mobile",
    status: "Backlog",
    priority: "LOW",
    assigneeIds: ["u-daniel"],
    accountableId: "u-daniel",
    reporterId: "u-abebe",
    due: null,
    estimateMin: null,
    loggedMin: 0,
    labels: ["Mobile"],
    subtasks: { done: 0, total: 0 },
    comments: 0,
    description: "Explain that push needs the app installed on iOS.",
  },
  {
    id: "t-7",
    key: "MOB-22",
    title: "Swipeable board columns on phones",
    projectId: "p-mobile",
    status: "In progress",
    priority: "MEDIUM",
    assigneeIds: ["u-abebe"],
    accountableId: "u-abebe",
    reporterId: "u-sara",
    due: "2026-12-12",
    estimateMin: 300,
    loggedMin: 90,
    labels: ["Mobile"],
    subtasks: { done: 1, total: 4 },
    comments: 0,
    description: "One column at a time below 640px.",
  },
  {
    id: "t-8",
    key: "WEB-106",
    title: "Undo toast for reversible actions",
    projectId: "p-web",
    status: "On hold",
    priority: "LOW",
    assigneeIds: ["u-sara"],
    accountableId: "u-sara",
    reporterId: "u-abebe",
    due: "2026-12-15",
    estimateMin: 90,
    loggedMin: 20,
    labels: ["Frontend"],
    subtasks: { done: 0, total: 0 },
    comments: 1,
    description: "Reversible actions happen at once with an Undo toast.",
  },
  {
    id: "t-9",
    key: "ONB-7",
    title: "Prepare laptop and accounts for new hires",
    projectId: "p-onboarding",
    status: "To do",
    priority: "HIGH",
    assigneeIds: ["u-abebe"],
    accountableId: "u-abebe",
    reporterId: "u-hanna",
    due: "2026-12-02",
    estimateMin: 60,
    loggedMin: 0,
    labels: ["Onboarding"],
    subtasks: { done: 0, total: 4 },
    comments: 0,
    description: "Checklist for the first day.",
  },
  {
    id: "t-10",
    key: "WEB-107",
    title: "Empty, error and no-access states for every screen",
    projectId: "p-web",
    status: "Cancelled",
    priority: "LOW",
    assigneeIds: ["u-daniel"],
    accountableId: "u-daniel",
    reporterId: "u-abebe",
    due: null,
    estimateMin: 120,
    loggedMin: 0,
    labels: ["Design"],
    subtasks: { done: 0, total: 0 },
    comments: 0,
    description: "Merged into WEB-101.",
  },
];

export interface SampleNotification {
  id: string;
  kind: "mention" | "assignment" | "follow-up" | "approval" | "estimate" | "comment";
  title: string;
  body: string;
  taskId: string;
  at: string;
  unread: boolean;
  priority: "URGENT" | "NORMAL" | "LOW";
}

export const notifications: SampleNotification[] = [
  {
    id: "n1",
    kind: "follow-up",
    title: "Follow-up due",
    body: "Hanna asked for progress on WEB-101",
    taskId: "t-1",
    at: "10 min ago",
    unread: true,
    priority: "URGENT",
  },
  {
    id: "n2",
    kind: "approval",
    title: "Approval requested",
    body: "Sara asks you to approve WEB-103",
    taskId: "t-3",
    at: "32 min ago",
    unread: true,
    priority: "URGENT",
  },
  {
    id: "n3",
    kind: "estimate",
    title: "Over estimate",
    body: "WEB-103 is at 110% of its estimate",
    taskId: "t-3",
    at: "1 h ago",
    unread: true,
    priority: "NORMAL",
  },
  {
    id: "n4",
    kind: "mention",
    title: "Daniel mentioned you",
    body: "“@Abebe can you check the column widths?”",
    taskId: "t-2",
    at: "3 h ago",
    unread: false,
    priority: "NORMAL",
  },
  {
    id: "n5",
    kind: "assignment",
    title: "Assigned to you",
    body: "ONB-7 Prepare laptop and accounts for new hires",
    taskId: "t-9",
    at: "Yesterday",
    unread: false,
    priority: "NORMAL",
  },
  {
    id: "n6",
    kind: "comment",
    title: "New comment",
    body: "Yonas commented on WEB-105",
    taskId: "t-5",
    at: "Yesterday",
    unread: false,
    priority: "LOW",
  },
];

export const userById = (id: string) => users.find((u) => u.id === id);
export const taskById = (id: string) => tasks.find((t) => t.id === id);
export const projectById = (id: string) => {
  for (const w of workspaces) {
    const p = w.projects.find((x) => x.id === id);
    if (p) return { ...p, workspace: w };
  }
  return undefined;
};
