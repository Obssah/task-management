/**
 * Org audit log (SPEC.md §6.3, §2.2). Admins see the organisation's log, except entries from
 * restricted workspaces, which only those workspaces' members and the Super Admin see. Search,
 * filters, paging and CSV export all go through the same scope.
 */
import type { Prisma } from "@prisma/client";
import { describeEvent } from "@/lib/domain/activity";
import { prisma } from "./db";
import type { CurrentUser } from "./session";

export interface AuditRow {
  id: string;
  at: string;
  actorId: string | null;
  actor: string | null;
  action: string;
  summary: string;
  entityType: string;
  entityId: string;
  /** A readable name for the subject (task key, person, workspace), when we have one. */
  subject: string | null;
  workspaceId: string | null;
  changes: unknown;
  source: string;
  ip: string | null;
  userAgent: string | null;
}

export interface AuditFilter {
  q?: string;
  actorId?: string;
  /** An action or a prefix such as "task." */
  action?: string;
  entityType?: string;
  source?: string;
  /** YYYY-MM-DD, in UTC. */
  from?: string;
  to?: string;
  /** Cursor: entries strictly older than this row. */
  before?: string;
  limit?: number;
  entityId?: string;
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

const SOURCES = ["WEB", "API", "AUTOMATION", "SYSTEM"] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function filterWhere(user: CurrentUser, f: AuditFilter): Promise<Prisma.AuditLogWhereInput> {
  const and: Prisma.AuditLogWhereInput[] = [];
  if (f.actorId && UUID.test(f.actorId)) and.push({ actorId: f.actorId });
  if (f.entityId && UUID.test(f.entityId)) and.push({ entityId: f.entityId });
  if (f.action)
    and.push(
      f.action.endsWith(".")
        ? { action: { startsWith: f.action } }
        : { action: f.action.slice(0, 80) },
    );
  if (f.entityType) and.push({ entityType: f.entityType.slice(0, 40) });
  if (f.source && (SOURCES as readonly string[]).includes(f.source))
    and.push({ source: f.source as (typeof SOURCES)[number] });
  if (f.from && DAY.test(f.from)) and.push({ createdAt: { gte: new Date(`${f.from}T00:00:00Z`) } });
  if (f.to && DAY.test(f.to)) and.push({ createdAt: { lte: new Date(`${f.to}T23:59:59.999Z`) } });
  if (f.before) {
    const b = await prisma.auditLog.findFirst({
      where: { id: UUID.test(f.before) ? f.before : undefined, orgId: user.orgId },
      select: { createdAt: true, id: true },
    });
    if (b)
      and.push({
        OR: [{ createdAt: { lt: b.createdAt } }, { createdAt: b.createdAt, id: { lt: b.id } }],
      });
  }
  const q = f.q?.trim().slice(0, 100);
  if (q) {
    // Search the action, the subject's id, and people's names and emails.
    const people = await prisma.user.findMany({
      where: {
        orgId: user.orgId,
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { email: { contains: q, mode: "insensitive" } },
        ],
      },
      select: { id: true },
      take: 200,
    });
    const keyMatch = /^([A-Za-z][A-Za-z0-9]{0,9})-(\d{1,7})$/.exec(q);
    const keyTask = keyMatch
      ? await prisma.task.findFirst({
          where: {
            orgId: user.orgId,
            number: Number(keyMatch[2]),
            project: { key: keyMatch[1]!.toUpperCase() },
          },
          select: { id: true },
        })
      : null;
    const ids = people.map((p) => p.id);
    and.push({
      OR: [
        { action: { contains: q, mode: "insensitive" } },
        ...(UUID.test(q) ? [{ entityId: q }] : []),
        ...(ids.length ? [{ actorId: { in: ids } }, { entityId: { in: ids } }] : []),
        ...(keyTask ? [{ entityId: keyTask.id }] : []),
      ],
    });
  }
  return { AND: and };
}

export async function listAuditLog(user: CurrentUser, f: AuditFilter = {}): Promise<AuditRow[]> {
  const scope = await auditScope(user);
  if (!scope) return [];
  const rows = await prisma.auditLog.findMany({
    where: { AND: [scope, await filterWhere(user, f)] },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.min(f.limit ?? 100, 10_000),
  });
  return decorate(user, rows);
}

async function decorate(
  user: CurrentUser,
  rows: Awaited<ReturnType<typeof prisma.auditLog.findMany>>,
): Promise<AuditRow[]> {
  const userIds = new Set<string>();
  const taskIds = new Set<string>();
  const wsIds = new Set<string>();
  for (const r of rows) {
    if (r.actorId) userIds.add(r.actorId);
    if (r.entityType === "user") userIds.add(r.entityId);
    if (r.entityType === "task") taskIds.add(r.entityId);
    if (r.entityType === "workspace") wsIds.add(r.entityId);
  }
  const [users, tasks, wss] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: [...userIds] }, orgId: user.orgId },
      select: { id: true, name: true },
    }),
    prisma.task.findMany({
      where: { id: { in: [...taskIds] }, orgId: user.orgId },
      select: { id: true, number: true, project: { select: { key: true } } },
    }),
    prisma.workspace.findMany({
      where: { id: { in: [...wsIds] }, orgId: user.orgId },
      select: { id: true, name: true },
    }),
  ]);
  const name = new Map(users.map((u) => [u.id, u.name]));
  const subject = new Map<string, string>([
    ...tasks.map((t) => [t.id, `${t.project.key}-${t.number}`] as [string, string]),
    ...wss.map((w) => [w.id, w.name] as [string, string]),
    ...users.map((u) => [u.id, u.name] as [string, string]),
  ]);
  return rows.map((r) => ({
    id: r.id,
    at: r.createdAt.toISOString(),
    actorId: r.actorId,
    actor: r.actorId ? (name.get(r.actorId) ?? "Someone") : null,
    action: r.action,
    summary: describeEvent(
      r.action,
      r.changes as Record<string, unknown> | null,
      (id) => name.get(id) ?? "someone",
    ),
    entityType: r.entityType,
    entityId: r.entityId,
    subject: subject.get(r.entityId) ?? null,
    workspaceId: r.workspaceId,
    changes: r.changes,
    source: r.source,
    ip: r.ip,
    userAgent: r.userAgent,
  }));
}

/** CSV rows for export (header first). */
export function auditCsvRows(rows: AuditRow[]): (string | null)[][] {
  return [
    [
      "Time (UTC)",
      "Actor",
      "Action",
      "Summary",
      "Subject type",
      "Subject",
      "Source",
      "IP",
      "Device",
      "Details",
    ],
    ...rows.map((r) => [
      r.at,
      r.actor ?? "System",
      r.action,
      r.summary,
      r.entityType,
      r.subject ?? r.entityId,
      r.source,
      r.ip,
      r.userAgent,
      r.changes ? JSON.stringify(r.changes) : null,
    ]),
  ];
}
