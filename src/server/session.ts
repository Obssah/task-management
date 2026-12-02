/**
 * The signed-in user for this request, with everything the policy module needs (SPEC.md §1).
 * Cached per request. Every page, action and query starts from here.
 */
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { Actor } from "@/lib/auth/policy";
import { initialsOf, type CurrentUserView } from "@/lib/types";
import { auth } from "./auth";
import { prisma } from "./db";

export interface CurrentUser extends CurrentUserView {
  orgId: string;
  timezone: string;
  twoFactorEnabled: boolean;
  twoFactorRequired: boolean;
  actor: Actor;
}

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  return loadCurrentUser(session.user.id);
});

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

/**
 * For pages: signed-in user or redirect to sign-in. Users who must use 2FA and have not set it
 * up are sent to the security page first (§1.4).
 */
export async function requireUser(
  options: { allowWithout2fa?: boolean } = {},
): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) {
    const path = (await headers()).get("x-pathname") ?? "/my-tasks";
    redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  }
  if (user.twoFactorRequired && !user.twoFactorEnabled && !options.allowWithout2fa) {
    redirect("/settings/security?required=1");
  }
  return user;
}

/** For server actions: same checks, but throws instead of redirecting. */
export async function requireUserForAction(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  if (user.twoFactorRequired && !user.twoFactorEnabled)
    throw new Error("Two-factor authentication required");
  return user;
}
