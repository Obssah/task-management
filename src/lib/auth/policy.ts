/**
 * The ONE authorization module (SPEC.md §1, §2). Every entry point calls `can`.
 * Deny by default. Restricted workspaces are invisible to non-members: callers turn a
 * denied read into a 404 (`notFoundFor`), never a 403, so existence never leaks.
 */
export type OrgRole = "SUPER_ADMIN" | "ADMIN" | "MEMBER" | "GUEST";
export type WorkspaceRole = "MANAGER" | "MEMBER" | "VIEWER";
export type Visibility = "PUBLIC" | "PRIVATE" | "RESTRICTED";

export interface Actor {
  id: string;
  orgId: string;
  orgRole: OrgRole;
  active: boolean;
  /** workspaceId -> role */
  memberships: ReadonlyMap<string, WorkspaceRole>;
  /** projectIds a Guest was invited to. */
  guestProjects?: ReadonlySet<string>;
}

export interface WorkspaceResource {
  kind: "workspace";
  id: string;
  orgId: string;
  visibility: Visibility;
}

export interface TaskResource {
  kind: "task";
  orgId: string;
  workspace: WorkspaceResource;
  projectId: string;
  assigneeIds: readonly string[];
}

export type Resource = WorkspaceResource | TaskResource;

export type Action =
  | "workspace.view"
  | "workspace.join"
  | "workspace.manage"
  | "workspace.manageMembers"
  | "task.view"
  | "task.create"
  | "task.edit"
  | "task.setTrackingOverride"
  | "task.viewPrivateManagerComments";

const ADMINS: readonly OrgRole[] = ["SUPER_ADMIN", "ADMIN"];

export function can(actor: Actor, action: Action, resource: Resource): boolean {
  if (!actor.active || actor.orgId !== resource.orgId) return false;
  const ws = resource.kind === "workspace" ? resource : resource.workspace;
  const role = actor.memberships.get(ws.id);
  const isAdmin = ADMINS.includes(actor.orgRole);
  const isMember = role !== undefined;

  // Restricted: membership is the only source of access, for everyone including Admins (§2.1).
  if (ws.visibility === "RESTRICTED") {
    if (action === "workspace.manageMembers") return actor.orgRole === "SUPER_ADMIN";
    if (!isMember) return false;
  }

  if (actor.orgRole === "GUEST") {
    if (ws.visibility === "RESTRICTED") return false;
    if (resource.kind === "task" && action === "task.view") {
      return actor.guestProjects?.has(resource.projectId) ?? false;
    }
    return false;
  }

  const adminApplies = isAdmin && ws.visibility !== "RESTRICTED";
  const canSee = isMember || adminApplies || ws.visibility === "PUBLIC";
  const isManager = role === "MANAGER";

  switch (action) {
    case "workspace.view":
    case "task.view":
      return canSee;
    case "workspace.join":
      return ws.visibility === "PUBLIC" && !isMember;
    case "workspace.manage":
      return isManager || adminApplies;
    case "workspace.manageMembers":
      // Restricted handled above. Private: Workspace Managers invite (§2.1).
      return isManager || adminApplies;
    case "task.create":
    case "task.edit":
      return (isMember && role !== "VIEWER") || adminApplies;
    case "task.setTrackingOverride":
      return isManager || adminApplies;
    case "task.viewPrivateManagerComments": {
      // §7.2: never visible to the task's assignees, whatever roles they hold.
      if (resource.kind !== "task" || resource.assigneeIds.includes(actor.id)) return false;
      return isManager || adminApplies;
    }
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}

/** A denied read on a resource must be indistinguishable from a missing one. */
export function notFoundFor(actor: Actor, resource: Resource): boolean {
  return !can(actor, resource.kind === "task" ? "task.view" : "workspace.view", resource);
}
