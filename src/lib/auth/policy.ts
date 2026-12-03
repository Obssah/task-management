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
  /**
   * Workspaces this actor may not reach even if a member: set when acting through an
   * integration (API token, webhook, automation, chat, calendar) for Restricted workspaces a
   * Super Admin hasn't opened to that integration (§2.2).
   */
  excludedWorkspaceIds?: ReadonlySet<string>;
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
  /** Reporting managers of the task's assignees (§7.2 private comments, §7.3 follow-ups). */
  assigneeManagerIds?: readonly string[];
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
  | "task.comment"
  | "task.writeManagerComment"
  | "task.viewPrivateManagerComments"
  | "task.manageFollowUps"
  | "task.trackTime"
  | "task.correctTime"
  | "task.viewActivity";

const ADMINS: readonly OrgRole[] = ["SUPER_ADMIN", "ADMIN"];

export function can(actor: Actor, action: Action, resource: Resource): boolean {
  if (!actor.active || actor.orgId !== resource.orgId) return false;
  const ws = resource.kind === "workspace" ? resource : resource.workspace;
  if (actor.excludedWorkspaceIds?.has(ws.id)) return false;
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
    case "task.comment":
      return (isMember && role !== "VIEWER") || adminApplies;
    case "task.trackTime":
      // §5.3: people who work on the task log time on it: members who can edit, or its
      // assignees. Viewers and Admins who aren't members don't.
      return (
        (isMember && role !== "VIEWER") ||
        (resource.kind === "task" && canSee && resource.assigneeIds.includes(actor.id))
      );
    case "task.writeManagerComment":
    case "task.manageFollowUps":
    case "task.correctTime":
    // §6.1: activity signals go to Admins, the workspace's managers and the assignees'
    // reporting managers, always within what they can see.
    case "task.viewActivity":
      // §1.2 / §7.2 / §7.3: Workspace Managers, Admins with access, and the reporting manager
      // of an assignee, who still needs to see the task (a reporting line grants no content).
      return isManager || adminApplies || (canSee && reportsToActor(actor, resource));
    case "task.viewPrivateManagerComments": {
      // §7.2: never visible to the task's assignees, whatever roles they hold.
      if (resource.kind !== "task" || resource.assigneeIds.includes(actor.id)) return false;
      return isManager || adminApplies || (canSee && reportsToActor(actor, resource));
    }
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}

function reportsToActor(actor: Actor, r: Resource): boolean {
  return r.kind === "task" && (r.assigneeManagerIds ?? []).includes(actor.id);
}

/** A denied read on a resource must be indistinguishable from a missing one. */
export function notFoundFor(actor: Actor, resource: Resource): boolean {
  return !can(actor, resource.kind === "task" ? "task.view" : "workspace.view", resource);
}
