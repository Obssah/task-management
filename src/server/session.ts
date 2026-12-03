/**
 * The signed-in user for this request, with everything the policy module needs (SPEC.md §1).
 * Cached per request. Every page, action and query starts from here.
 */
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "./auth";
import { loadCurrentUser, type CurrentUser } from "./current-user";

export { loadCurrentUser, type CurrentUser };

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;
  return loadCurrentUser(session.user.id);
});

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
