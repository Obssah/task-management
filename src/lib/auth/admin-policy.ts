/**
 * Rules for user administration (SPEC.md §1.2, §1.5). Pure functions: the server actions load
 * the data, call these, and refuse with the returned message.
 */
import type { OrgRole } from "./policy";

export type Decision = { ok: true } | { ok: false; reason: string };
const ok: Decision = { ok: true };
const no = (reason: string): Decision => ({ ok: false, reason });

const isAdmin = (r: OrgRole) => r === "ADMIN" || r === "SUPER_ADMIN";
const PRIVILEGED: readonly OrgRole[] = ["ADMIN", "SUPER_ADMIN"];

export interface Subject {
  id: string;
  orgRole: OrgRole;
  active: boolean;
}

/** Invite someone with a given role. Admins invite Members and Guests; only a Super Admin invites Admins. */
export function canInvite(actorRole: OrgRole, role: OrgRole): Decision {
  if (!isAdmin(actorRole)) return no("Only admins can invite people.");
  if (PRIVILEGED.includes(role) && actorRole !== "SUPER_ADMIN")
    return no("Only a Super Admin can invite Admins.");
  return ok;
}

/** Change someone's org role. */
export function canChangeRole(
  actor: Subject,
  target: Subject,
  to: OrgRole,
  activeSuperAdmins: number,
): Decision {
  if (!isAdmin(actor.orgRole)) return no("Only admins can change roles.");
  if (target.orgRole === to) return no("That person already has this role.");
  if (
    actor.orgRole !== "SUPER_ADMIN" &&
    (PRIVILEGED.includes(target.orgRole) || PRIVILEGED.includes(to))
  ) {
    return no("Only a Super Admin can appoint or change Admins.");
  }
  if (target.orgRole === "SUPER_ADMIN" && target.active && activeSuperAdmins <= 1) {
    return no("There must always be at least one Super Admin. Appoint another one first.");
  }
  return ok;
}

/** Deactivate an account (§1.5). */
export function canDeactivate(
  actor: Subject,
  target: Subject,
  activeSuperAdmins: number,
): Decision {
  if (!isAdmin(actor.orgRole)) return no("Only admins can deactivate people.");
  if (actor.id === target.id)
    return no("You can’t deactivate your own account. Ask another admin.");
  if (!target.active) return no("This account is already deactivated.");
  if (actor.orgRole !== "SUPER_ADMIN" && PRIVILEGED.includes(target.orgRole))
    return no("Only a Super Admin can deactivate Admins.");
  if (target.orgRole === "SUPER_ADMIN" && activeSuperAdmins <= 1)
    return no("You can’t deactivate the last Super Admin.");
  return ok;
}

export function canReactivate(actor: Subject, target: Subject): Decision {
  if (!isAdmin(actor.orgRole)) return no("Only admins can reactivate people.");
  if (target.active) return no("This account is already active.");
  if (actor.orgRole !== "SUPER_ADMIN" && PRIVILEGED.includes(target.orgRole))
    return no("Only a Super Admin can reactivate Admins.");
  return ok;
}

/**
 * Set a reporting manager. `chainAbove(id)` returns the ids above `id` in the reporting line,
 * nearest first. A manager must be active, not a Guest, and not create a loop.
 */
export function canSetManager(
  actorRole: OrgRole,
  target: Subject,
  manager: Subject | null,
  chainAboveManager: readonly string[],
): Decision {
  if (!isAdmin(actorRole)) return no("Only admins can change reporting lines.");
  if (!manager) return ok;
  if (manager.id === target.id) return no("Someone can’t report to themselves.");
  if (!manager.active) return no("Choose an active person as manager.");
  if (manager.orgRole === "GUEST" || target.orgRole === "GUEST")
    return no("Guests aren’t part of the reporting line.");
  if (chainAboveManager.includes(target.id))
    return no("That would create a loop in the reporting line.");
  return ok;
}
