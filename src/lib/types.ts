/** View models shared by server queries and client components. */
import type { StatusCategory } from "@/lib/domain/workflow";

export interface Person {
  id: string;
  name: string;
  initials: string;
}

export type Priority = "URGENT" | "HIGH" | "MEDIUM" | "LOW";

export interface TaskView {
  id: string;
  version: number;
  parentId: string | null;
  key: string;
  title: string;
  projectId: string;
  projectName: string;
  workspaceId: string;
  workspaceName: string;
  status: string;
  statusId: string;
  /** Set while PAUSED: the status it returns to (§4.2). */
  previousStatusId: string | null;
  statusCategory: StatusCategory;
  priority: Priority;
  assignees: Person[];
  accountableId: string | null;
  reporterId: string;
  /** Local date (YYYY-MM-DD) in the workspace timezone, or null. */
  due: string | null;
  startDate: string | null;
  estimateMin: number | null;
  loggedMin: number;
  labels: string[];
  subtasks: { done: number; total: number };
  checklist: { done: number; total: number };
  /** 0–100, manual if set, else derived from subtasks and checklist (§3.1). */
  progress: number | null;
  comments: number;
  description: string;
  needsReassignment: boolean;
  recurrence: string | null;
  /** §3.4: an earlier occurrence of this recurring task is still open. */
  previousOccurrenceOpen: boolean;
  archived: boolean;
}

export interface LinkedTask {
  id: string;
  key: string;
  title: string;
  status: string;
  statusCategory: StatusCategory;
}

export interface StatusOption {
  id: string;
  name: string;
  category: StatusCategory;
}

export interface CustomFieldView {
  id: string;
  name: string;
  type: "TEXT" | "NUMBER" | "SELECT" | "MULTI_SELECT" | "DATE" | "PERSON" | "URL" | "CHECKBOX";
  options: { id: string; label: string }[];
  value: unknown;
}

export interface TaskDetail extends TaskView {
  descriptionDoc: unknown;
  checklistItems: { id: string; text: string; done: boolean }[];
  subtaskList: (LinkedTask & { isRequired: boolean })[];
  blockedBy: LinkedTask[];
  blocking: LinkedTask[];
  related: LinkedTask[];
  parent: LinkedTask | null;
  fields: CustomFieldView[];
  /** Statuses this task may move to from its current one (§4.2). */
  moves: StatusOption[];
  statuses: StatusOption[];
  members: Person[];
  canEdit: boolean;
  isManager: boolean;
  reviewRequired: boolean;
  estimateBaselineMin: number | null;
  overrunReason: string | null;
  /** §5.1 task override; null follows workspace and people. */
  tracking: "REQUIRED" | "NOT_REQUIRED" | null;
  /** §5.1 resolved for this task's assignees. */
  trackingOn: boolean;
  /** The viewer may track time here (tracking on, member or assignee). */
  canTrack: boolean;
  /** §5.5 when the remaining estimate runs out at the assignee's working hours (ISO). */
  projectedFinish: string | null;
  blockedReason: string | null;
  recurrenceRule: unknown;
  recurrenceMode: "SCHEDULE" | "COMPLETION" | null;
  dueHasTime: boolean;
  dueTime: string | null;
  deleted: boolean;
  favorite: boolean;
}

export interface NavProject {
  id: string;
  name: string;
  key: string;
}

export interface NavWorkspace {
  id: string;
  name: string;
  visibility: "PUBLIC" | "PRIVATE" | "RESTRICTED";
  projects: NavProject[];
  /** Workspace Manager or Admin with access: may create projects and change settings. */
  canManage: boolean;
}

/** Allowed moves per status id, for a workspace (§4.2). */
export interface Workflow {
  statuses: StatusOption[];
  moves: Record<string, string[]>;
}

export interface CurrentUserView {
  id: string;
  name: string;
  email: string;
  initials: string;
  orgRole: "SUPER_ADMIN" | "ADMIN" | "MEMBER" | "GUEST";
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  return (
    (
      (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")
    ).toUpperCase() || "?"
  );
}
