/**
 * Who a viewer may report on (SPEC.md §9 audience, §2.2, §2.3, §1.2).
 *
 * - Admin: the organisation, minus restricted workspaces they are not in.
 * - Workspace Manager: the workspaces they manage.
 * - Reporting manager: their direct reports' work, in workspaces the manager can see.
 * - Everyone: their own work.
 *
 * Every scope is a set of workspaces (delivery KPIs never reach outside it) and, for the
 * people scopes, a set of people. Reports are aggregates: no task titles leave this module's
 * callers. Restricted hours of a person in scope count in their utilisation but show only as
 * one "Restricted work" line (§2.3).
 */
import { workspaceWhere } from "../access";
import { prisma } from "../db";
import type { CurrentUser } from "../session";

export type ScopeKind = "org" | "workspaces" | "team" | "me";

export interface KpiScope {
  kind: ScopeKind;
  label: string;
  /** Delivery KPIs and charts only count tasks in these workspaces. */
  workspaceIds: string[];
  /** Null: anyone's work in those workspaces. */
  userIds: string[] | null;
}

const isAdmin = (u: CurrentUser) => u.orgRole === "ADMIN" || u.orgRole === "SUPER_ADMIN";

export async function availableScopes(viewer: CurrentUser): Promise<KpiScope[]> {
  if (viewer.orgRole === "GUEST") return [];
  const [visible, reports] = await Promise.all([
    prisma.workspace.findMany({
      where: workspaceWhere(viewer.actor),
      select: { id: true },
      orderBy: { name: "asc" },
    }),
    prisma.user.findMany({
      where: { orgId: viewer.orgId, reportingManagerId: viewer.id, deactivatedAt: null },
      select: { id: true },
    }),
  ]);
  const visibleIds = visible.map((w) => w.id);
  const managed = [...viewer.actor.memberships]
    .filter(([id, role]) => role === "MANAGER" && visibleIds.includes(id))
    .map(([id]) => id);
  const out: KpiScope[] = [];
  if (isAdmin(viewer))
    out.push({ kind: "org", label: "Organisation", workspaceIds: visibleIds, userIds: null });
  if (managed.length)
    out.push({
      kind: "workspaces",
      label: managed.length === 1 ? "My workspace" : "My workspaces",
      workspaceIds: managed,
      userIds: null,
    });
  if (reports.length)
    out.push({
      kind: "team",
      label: "My team",
      workspaceIds: visibleIds,
      userIds: reports.map((r) => r.id),
    });
  out.push({ kind: "me", label: "Me", workspaceIds: visibleIds, userIds: [viewer.id] });
  return out;
}

/** The scope asked for, or the widest one the viewer has. */
export async function resolveScope(viewer: CurrentUser, kind?: string | null) {
  const scopes = await availableScopes(viewer);
  const scope = scopes.find((s) => s.kind === kind) ?? scopes[0] ?? null;
  return { scope, scopes };
}

/**
 * People a scope reports on, for per-person charts and utilisation: the people scopes' own
 * list, else the active non-guest members of the scope's workspaces (the whole organisation
 * for Admins).
 */
export async function scopePeople(viewer: CurrentUser, scope: KpiScope, workspaceId?: string) {
  const where =
    scope.userIds !== null
      ? { id: { in: scope.userIds } }
      : scope.kind === "org" && !workspaceId
        ? { orgId: viewer.orgId, orgRole: { not: "GUEST" as const } }
        : {
            memberships: {
              some: { workspaceId: workspaceId ? workspaceId : { in: scope.workspaceIds } },
            },
          };
  return prisma.user.findMany({
    where: { ...where, orgId: viewer.orgId, deactivatedAt: null },
    select: { id: true, name: true, reportingManagerId: true },
    orderBy: { name: "asc" },
  });
}

/**
 * May this viewer see a scorecard for `subjectId`? Themselves, their reporting manager, a
 * manager of a workspace the person is in, and Admins (§9: visible to the person scored).
 */
export async function canSeeScorecard(viewer: CurrentUser, subjectId: string) {
  if (subjectId === viewer.id) return true;
  const u = await prisma.user.findFirst({
    where: { id: subjectId, orgId: viewer.orgId, deactivatedAt: null },
    select: { reportingManagerId: true, memberships: { select: { workspaceId: true } } },
  });
  if (!u) return false;
  if (isAdmin(viewer) || u.reportingManagerId === viewer.id) return true;
  return u.memberships.some((m) => viewer.actor.memberships.get(m.workspaceId) === "MANAGER");
}

/** May the viewer write context notes on this person's scorecard? (Their managers, Admins.) */
export async function canNoteScorecard(viewer: CurrentUser, subjectId: string) {
  return subjectId !== viewer.id && (await canSeeScorecard(viewer, subjectId));
}
