/**
 * Needs-attention inbox for managers (SPEC.md §7.5): overdue, blocked, stale, over estimate,
 * missed follow-ups, pending approvals, tasks awaiting reassignment.
 *
 * Scope: tasks the person can see in workspaces they manage, plus tasks whose accountable
 * assignee reports to them (still only tasks they can see: a reporting line grants no
 * content). Pending approvals are those waiting on them.
 */
import type { Prisma } from "@prisma/client";
import { taskWhere } from "./access";
import { STALE_LABEL } from "@/lib/domain/activity";
import { staleFlagsFor } from "./activity";
import { pendingApprovals, type ApprovalView } from "./approvals";
import { prisma } from "./db";
import type { CurrentUser } from "./session";

export type AttentionKind =
  "overdue" | "blocked" | "missed-follow-up" | "over-estimate" | "stale" | "reassign";

export interface AttentionTask {
  id: string;
  kind: AttentionKind;
  taskId: string;
  key: string;
  title: string;
  assignee: { id: string; name: string } | null;
  detail: string;
}

export interface AttentionPayload {
  approvals: ApprovalView[];
  items: AttentionTask[];
  isManager: boolean;
}

const OPEN = ["NOT_STARTED", "ACTIVE", "REVIEW", "PAUSED"] as const;

function scope(user: CurrentUser): Prisma.TaskWhereInput | null {
  const managed = [...user.actor.memberships].filter(([, r]) => r === "MANAGER").map(([id]) => id);
  const or: Prisma.TaskWhereInput[] = [
    { assignees: { some: { user: { reportingManagerId: user.id } } } },
  ];
  if (managed.length) or.push({ project: { workspaceId: { in: managed } } });
  return { AND: [taskWhere(user.actor), { archivedAt: null }, { OR: or }] };
}

const days = (ms: number) => Math.max(1, Math.round(ms / 86_400_000));

export async function listAttention(
  user: CurrentUser,
  now = new Date(),
): Promise<AttentionPayload> {
  const approvals = await pendingApprovals(user);
  const where = scope(user);
  const reports = await prisma.user.count({ where: { reportingManagerId: user.id } });
  const isManager =
    reports > 0 || [...user.actor.memberships.values()].includes("MANAGER") || approvals.length > 0;
  if (!where) return { approvals, items: [], isManager };

  const tasks = await prisma.task.findMany({
    where: {
      AND: [
        where,
        {
          OR: [{ needsReassignment: true }, { status: { category: { in: [...OPEN] } } }],
        },
      ],
    },
    include: {
      status: true,
      project: { select: { key: true } },
      assignees: { include: { user: { select: { id: true, name: true } } } },
    },
    take: 1000,
  });
  const ids = tasks.map((t) => t.id);
  // §6.1 staleness: working days, ignoring weekends, holidays and leave. Paused work is
  // paused on purpose, so it isn't flagged.
  const staleCandidates = tasks.filter((t) =>
    ["NOT_STARTED", "ACTIVE", "REVIEW"].includes(t.status.category),
  );
  const [logged, missed, stale] = await Promise.all([
    ids.length
      ? prisma.$queryRaw<{ task_id: string; minutes: number }[]>`
          SELECT task_id, SUM(EXTRACT(EPOCH FROM (COALESCE(ended_at, ${now}) - started_at)) / 60)::float AS minutes
          FROM time_entries WHERE task_id = ANY(${ids}::uuid[]) GROUP BY task_id`
      : [],
    prisma.followUpRequest.findMany({
      where: { state: "MISSED", followUp: { taskId: { in: ids } } },
      include: { followUp: true },
    }),
    staleFlagsFor(prisma, user.orgId, staleCandidates, now),
  ]);
  const loggedBy = new Map(logged.map((l) => [l.task_id, Number(l.minutes)]));
  const items: AttentionTask[] = [];
  for (const t of tasks) {
    const acc = t.assignees.find((a) => a.userId === t.accountableAssigneeId) ?? t.assignees[0];
    const base = {
      taskId: t.id,
      key: `${t.project.key}-${t.number}`,
      title: t.title,
      assignee: acc ? { id: acc.user.id, name: acc.user.name } : null,
    };
    const open = (OPEN as readonly string[]).includes(t.status.category);
    if (t.needsReassignment)
      items.push({
        ...base,
        id: `reassign-${t.id}`,
        kind: "reassign",
        detail: "No accountable assignee",
      });
    if (!open) continue;
    if (t.dueAt && t.dueAt < now)
      items.push({
        ...base,
        id: `overdue-${t.id}`,
        kind: "overdue",
        detail: `Due ${days(now.getTime() - t.dueAt.getTime())} day(s) ago`,
      });
    if (t.status.name === "Blocked")
      items.push({
        ...base,
        id: `blocked-${t.id}`,
        kind: "blocked",
        detail: t.blockedReason ?? "Blocked",
      });
    const mins = loggedBy.get(t.id) ?? 0;
    if (t.estimateCurrentMin && mins > t.estimateCurrentMin)
      items.push({
        ...base,
        id: `over-${t.id}`,
        kind: "over-estimate",
        detail: `${Math.round((mins / t.estimateCurrentMin) * 100)}% of estimate`,
      });
    const flags = stale.get(t.id);
    if (flags)
      items.push({
        ...base,
        id: `stale-${t.id}`,
        kind: "stale",
        detail: flags.map((f) => STALE_LABEL[f.kind](f.days)).join(" · "),
      });
  }
  for (const r of missed) {
    const t = tasks.find((x) => x.id === r.followUp.taskId);
    if (!t) continue;
    const who = t.assignees.find((a) => a.userId === r.assigneeId);
    items.push({
      id: `missed-${r.id}`,
      kind: "missed-follow-up",
      taskId: t.id,
      key: `${t.project.key}-${t.number}`,
      title: t.title,
      assignee: who ? { id: who.user.id, name: who.user.name } : null,
      detail:
        `Follow-up missed ${r.respondBy ? `since ${r.respondBy.toISOString().slice(0, 10)}` : ""}`.trim(),
    });
  }
  return { approvals, items, isManager };
}
