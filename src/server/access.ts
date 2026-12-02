/**
 * Permission filters applied INSIDE database queries (SPEC.md §1.3, §2.2). They must agree
 * with `can()` in src/lib/auth/policy.ts; tests/integration/permission-matrix.test.ts checks
 * every role × visibility × membership combination against both.
 */
import type { Prisma } from "@prisma/client";
import type { Actor } from "@/lib/auth/policy";

const isAdmin = (a: Actor) => a.orgRole === "SUPER_ADMIN" || a.orgRole === "ADMIN";

export function workspaceWhere(actor: Actor): Prisma.WorkspaceWhereInput {
  if (!actor.active || actor.orgRole === "GUEST") return { id: { in: [] } };
  const member = { memberships: { some: { userId: actor.id } } };
  return {
    orgId: actor.orgId,
    archivedAt: null,
    OR: isAdmin(actor)
      ? [{ visibility: { in: ["PUBLIC", "PRIVATE"] } }, member]
      : [{ visibility: "PUBLIC" }, member],
  };
}

export function projectWhere(actor: Actor): Prisma.ProjectWhereInput {
  if (!actor.active) return { id: { in: [] } };
  if (actor.orgRole === "GUEST") {
    return {
      orgId: actor.orgId,
      archivedAt: null,
      guests: { some: { userId: actor.id } },
      workspace: { visibility: { not: "RESTRICTED" }, archivedAt: null },
    };
  }
  return { archivedAt: null, workspace: workspaceWhere(actor) };
}

export function taskWhere(actor: Actor): Prisma.TaskWhereInput {
  return { deletedAt: null, project: projectWhere(actor) };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Malformed ids are treated exactly like missing ones (404), never as errors. */
export const isUuid = (id: string) => UUID.test(id);
