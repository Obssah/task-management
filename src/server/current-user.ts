/**
 * The CurrentUser shape and how it is built from the database. Kept apart from session.ts
 * (which reads the request) so background jobs can act with a person's access at run time.
 */
import type { Actor } from "@/lib/auth/policy";
import { initialsOf, type CurrentUserView } from "@/lib/types";
import { prisma } from "./db";

export interface CurrentUser extends CurrentUserView {
  orgId: string;
  timezone: string;
  twoFactorEnabled: boolean;
  twoFactorRequired: boolean;
  actor: Actor;
}

/** Build the CurrentUser (with its policy Actor) for a user id. Null if missing or deactivated. */
export async function loadCurrentUser(userId: string): Promise<CurrentUser | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      org: true,
      memberships: { include: { workspace: { select: { visibility: true } } } },
      guestProjects: { select: { projectId: true } },
    },
  });
  if (!user || user.deactivatedAt) return null;
  const inRestricted = user.memberships.some((m) => m.workspace.visibility === "RESTRICTED");
  return {
    id: user.id,
    orgId: user.orgId,
    name: user.name,
    email: user.email,
    initials: initialsOf(user.name),
    orgRole: user.orgRole,
    timezone: user.timezone,
    twoFactorEnabled: user.twoFactorEnabled,
    twoFactorRequired:
      user.org.require2faRoles.includes(user.orgRole) ||
      (user.org.require2faRestricted && inRestricted),
    actor: {
      id: user.id,
      orgId: user.orgId,
      orgRole: user.orgRole,
      active: true,
      memberships: new Map(user.memberships.map((m) => [m.workspaceId, m.role])),
      guestProjects: new Set(user.guestProjects.map((g) => g.projectId)),
    },
  };
}
