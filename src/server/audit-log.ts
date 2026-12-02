/**
 * Org audit log query (SPEC.md §6.3, §2.2). Admins see the organisation's log, except entries
 * from restricted workspaces, which only those workspaces' members and the Super Admin see.
 * IP address and device are included for Admins only. The screen arrives in phase 6.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import type { CurrentUser } from "./session";

export interface AuditRow {
  id: string;
  at: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  workspaceId: string | null;
  changes: unknown;
  source: string;
  ip: string | null;
  userAgent: string | null;
}

export async function auditScope(user: CurrentUser): Promise<Prisma.AuditLogWhereInput | null> {
  if (user.orgRole !== "ADMIN" && user.orgRole !== "SUPER_ADMIN") return null;
  if (user.orgRole === "SUPER_ADMIN") return { orgId: user.orgId };
  const restricted = await prisma.workspace.findMany({
    where: { orgId: user.orgId, visibility: "RESTRICTED" },
    select: { id: true },
  });
  const hidden = restricted.map((w) => w.id).filter((id) => !user.actor.memberships.has(id));
  return { orgId: user.orgId, OR: [{ workspaceId: null }, { workspaceId: { notIn: hidden } }] };
}

export async function listAuditLog(
  user: CurrentUser,
  opts: { limit?: number; entityId?: string } = {},
): Promise<AuditRow[]> {
  const scope = await auditScope(user);
  if (!scope) return [];
  const rows = await prisma.auditLog.findMany({
    where: { AND: [scope, opts.entityId ? { entityId: opts.entityId } : {}] },
    orderBy: { createdAt: "desc" },
    take: Math.min(opts.limit ?? 100, 1000),
  });
  return rows.map((r) => ({
    id: r.id,
    at: r.createdAt.toISOString(),
    actorId: r.actorId,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    workspaceId: r.workspaceId,
    changes: r.changes,
    source: r.source,
    ip: r.ip,
    userAgent: r.userAgent,
  }));
}
