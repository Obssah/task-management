/**
 * Acting through an integration (SPEC.md §2.2, §10): the person's own access at the time,
 * minus Restricted workspaces a Super Admin hasn't opened to this kind of integration.
 */
import { loadCurrentUser, type CurrentUser } from "../current-user";
import { prisma } from "../db";

export type IntegrationKind = "api" | "webhooks" | "automations" | "chat" | "calendar";

export async function integrationUser(
  userId: string,
  kind: IntegrationKind,
): Promise<CurrentUser | null> {
  const user = await loadCurrentUser(userId);
  if (!user) return null;
  const closed = await prisma.workspace.findMany({
    where: {
      orgId: user.orgId,
      visibility: "RESTRICTED",
      id: { in: [...user.actor.memberships.keys()] },
      NOT: { integrationsAllowed: { has: kind } },
    },
    select: { id: true },
  });
  if (!closed.length) return user;
  return {
    ...user,
    actor: { ...user.actor, excludedWorkspaceIds: new Set(closed.map((w) => w.id)) },
  };
}

/** Whether this integration may run in this workspace at all (§2.2). */
export async function integrationAllowedIn(workspaceId: string, kind: IntegrationKind) {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { visibility: true, integrationsAllowed: true, archivedAt: true },
  });
  if (!ws || ws.archivedAt) return false;
  return ws.visibility !== "RESTRICTED" || ws.integrationsAllowed.includes(kind);
}
