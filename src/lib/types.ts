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
  key: string;
  title: string;
  projectId: string;
  projectName: string;
  workspaceName: string;
  status: string;
  statusCategory: StatusCategory;
  priority: Priority;
  assignees: Person[];
  accountableId: string | null;
  reporterId: string;
  /** Local date (YYYY-MM-DD) in the workspace timezone, or null. */
  due: string | null;
  estimateMin: number | null;
  loggedMin: number;
  labels: string[];
  subtasks: { done: number; total: number };
  comments: number;
  description: string;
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
