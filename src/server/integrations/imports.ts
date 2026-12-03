/**
 * Imports (SPEC.md §10): the browser reads the file and matches statuses and people; the
 * server re-checks every value, queues a job, and the worker creates the tasks as the person
 * who asked, through the normal task service, so nothing is created they couldn't create by
 * hand. Imports are audited per task but quiet: no per-row notifications or webhook events,
 * one summary notification at the end.
 */
import type { Priority, Prisma, PrismaClient } from "@prisma/client";
import { can } from "@/lib/auth/policy";
import { docFromText } from "@/lib/domain/rich-text";
import { MAX_IMPORT_ROWS, type ImportSourceName } from "@/lib/domain/imports";
import { isUuid, projectWhere } from "../access";
import { recordEvent } from "../audit";
import { loadCurrentUser, type CurrentUser } from "../current-user";
import { prisma } from "../db";
import { isEnabled } from "../flags";
import { notify } from "../notifications/enqueue";
import { withContext } from "../run-context";
import * as svc from "../tasks/service";

export interface ImportRow {
  title: string;
  description: string;
  statusId: string | null;
  priority: Priority | null;
  due: string | null;
  assigneeIds: string[];
  labels: string[];
}

const PRIORITIES: Priority[] = ["URGENT", "HIGH", "MEDIUM", "LOW"];
const SOURCES: ImportSourceName[] = ["CSV", "NOTION", "TRELLO"];
const STALE_MS = 5 * 60_000;
const MAX_ERRORS = 100;

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** The project, if this person may create tasks in it and imports are on there. */
async function importableProject(user: CurrentUser, projectId: string) {
  if (!isUuid(projectId)) return null;
  const p = await prisma.project.findFirst({
    where: { id: projectId, archivedAt: null, ...projectWhere(user.actor) },
    include: { workspace: true },
  });
  if (!p) return null;
  const allowed = can(user.actor, "task.create", {
    kind: "workspace",
    id: p.workspace.id,
    orgId: p.orgId,
    visibility: p.workspace.visibility,
  });
  return allowed ? p : null;
}

/** What the import screen needs, or null (missing, invisible or not allowed) → 404. */
export async function importContext(user: CurrentUser, projectId: string) {
  const p = await importableProject(user, projectId);
  if (!p) return null;
  const [on, statuses, members, jobs] = await Promise.all([
    isEnabled(user.orgId, "imports", p.workspaceId),
    prisma.status.findMany({
      where: { workspaceId: p.workspaceId },
      orderBy: { position: "asc" },
      select: { id: true, name: true, category: true },
    }),
    prisma.workspaceMembership.findMany({
      where: { workspaceId: p.workspaceId, user: { deactivatedAt: null } },
      select: { user: { select: { id: true, name: true, email: true } } },
    }),
    prisma.importJob.findMany({
      where: { userId: user.id, projectId: p.id },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        fileName: true,
        source: true,
        state: true,
        created: true,
        failed: true,
        errors: true,
        createdAt: true,
        finishedAt: true,
      },
    }),
  ]);
  return {
    on,
    project: { id: p.id, name: p.name, key: p.key, workspaceId: p.workspaceId },
    statuses,
    people: members.map((m) => m.user),
    jobs: jobs.map((j) => ({
      ...j,
      errors: j.errors as { row: number; error: string }[],
      createdAt: j.createdAt.toISOString(),
      finishedAt: j.finishedAt?.toISOString() ?? null,
    })),
  };
}

/** Re-check every value the browser sent; nothing is trusted. */
function cleanRows(
  raw: unknown,
  statusIds: Set<string>,
  memberIds: Set<string>,
): Result<{ rows: ImportRow[] }> {
  if (!Array.isArray(raw) || raw.length === 0)
    return { ok: false, error: "The file has no rows to import." };
  if (raw.length > MAX_IMPORT_ROWS)
    return { ok: false, error: `Import up to ${MAX_IMPORT_ROWS} rows at a time.` };
  const rows: ImportRow[] = [];
  for (const [i, r] of raw.entries()) {
    const o = (r ?? {}) as Record<string, unknown>;
    const title = typeof o.title === "string" ? o.title.trim().slice(0, 500) : "";
    if (!title) return { ok: false, error: `Row ${i + 2} has no title.` };
    const due = typeof o.due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.due) ? o.due : null;
    rows.push({
      title,
      description: typeof o.description === "string" ? o.description.slice(0, 10_000) : "",
      statusId: typeof o.statusId === "string" && statusIds.has(o.statusId) ? o.statusId : null,
      priority: PRIORITIES.includes(o.priority as Priority) ? (o.priority as Priority) : null,
      due,
      assigneeIds: Array.isArray(o.assigneeIds)
        ? [
            ...new Set(
              o.assigneeIds.filter((a): a is string => typeof a === "string" && memberIds.has(a)),
            ),
          ].slice(0, 20)
        : [],
      labels: Array.isArray(o.labels)
        ? [
            ...new Set(
              o.labels
                .filter((l): l is string => typeof l === "string")
                .map((l) => l.trim().slice(0, 50))
                .filter(Boolean),
            ),
          ].slice(0, 20)
        : [],
    });
  }
  return { ok: true, rows };
}

export async function startImport(
  user: CurrentUser,
  input: { projectId: string; fileName: string; source: string; rows: unknown },
): Promise<Result<{ id: string; count: number }>> {
  const p = await importableProject(user, String(input.projectId));
  if (!p) return { ok: false, error: "You can’t add tasks to this project." };
  if (!(await isEnabled(user.orgId, "imports", p.workspaceId)))
    return { ok: false, error: "Imports aren’t turned on for this workspace." };
  const source = SOURCES.includes(input.source as ImportSourceName)
    ? (input.source as ImportSourceName)
    : null;
  if (!source) return { ok: false, error: "Unknown file type." };
  const running = await prisma.importJob.count({
    where: { userId: user.id, state: { in: ["QUEUED", "RUNNING"] } },
  });
  if (running >= 2) return { ok: false, error: "Wait for your current imports to finish." };
  const [statuses, members] = await Promise.all([
    prisma.status.findMany({ where: { workspaceId: p.workspaceId }, select: { id: true } }),
    prisma.workspaceMembership.findMany({
      where: { workspaceId: p.workspaceId, user: { deactivatedAt: null } },
      select: { userId: true },
    }),
  ]);
  const clean = cleanRows(
    input.rows,
    new Set(statuses.map((s) => s.id)),
    new Set(members.map((m) => m.userId)),
  );
  if (!clean.ok) return clean;
  const fileName = String(input.fileName ?? "file").slice(0, 200);
  const job = await prisma.$transaction(async (tx) => {
    const j = await tx.importJob.create({
      data: {
        orgId: user.orgId,
        userId: user.id,
        projectId: p.id,
        source,
        fileName,
        rows: clean.rows as unknown as Prisma.InputJsonValue,
      },
    });
    await recordEvent(tx, {
      orgId: user.orgId,
      workspaceId: p.workspaceId,
      actorId: user.id,
      action: "import.start",
      entityType: "project",
      entityId: p.id,
      changes: { importId: j.id, source, fileName, rows: clean.rows.length },
      source: "WEB",
    });
    return j;
  });
  return { ok: true, id: job.id, count: clean.rows.length };
}

/** Run one queued (or abandoned) import. Returns the number of tasks created. */
export async function runImports(db: PrismaClient = prisma, now = new Date()): Promise<number> {
  const stale = new Date(now.getTime() - STALE_MS);
  const job = await db.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM import_jobs
      WHERE state = 'QUEUED' OR (state = 'RUNNING' AND claimed_at < ${stale})
      ORDER BY created_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED`;
    if (!row) return null;
    return tx.importJob.update({
      where: { id: row.id },
      data: { state: "RUNNING", claimedAt: now },
    });
  });
  if (!job) return 0;

  const rows = job.rows as unknown as ImportRow[];
  const errors = (job.errors as { row: number; error: string }[]) ?? [];
  let { created, failed } = job;
  const user = await loadCurrentUser(job.userId);
  // New tasks must start in a not-started or active status (§4); others are reached by a
  // normal workflow move afterwards, so imported "Done" work is still checked by the rules.
  const statuses = await db.status.findMany({
    where: { workspace: { projects: { some: { id: job.projectId } } } },
    select: { id: true, name: true, category: true },
  });
  const startable = new Set(
    statuses
      .filter((s) => s.category === "NOT_STARTED" || s.category === "ACTIVE")
      .map((s) => s.id),
  );
  // Resume where a dead worker stopped: each row's outcome is saved before the next starts.
  for (let i = created + failed; i < rows.length; i++) {
    const r = rows[i]!;
    let error: string | null = null;
    if (!user) error = "The person who started the import is no longer active.";
    else {
      const res = await withContext(
        { source: "WEB", depth: 0, quiet: true, via: { kind: "import", id: job.id } },
        async () => {
          const later = r.statusId && !startable.has(r.statusId) ? r.statusId : null;
          const c = await svc.createTask(user, {
            projectId: job.projectId,
            title: r.title,
            statusId: later ? null : r.statusId,
            priority: r.priority ?? undefined,
            due: r.due,
            assigneeIds: r.assigneeIds,
            description: r.description ? docFromText(r.description) : undefined,
          });
          if (!c.ok) return c;
          if (r.labels.length) await svc.setLabels(user, c.id, r.labels);
          if (later) {
            const t = await db.task.findUniqueOrThrow({
              where: { id: c.id },
              select: { version: true },
            });
            const m = await svc.moveTask(user, c.id, t.version, later, { reason: "Imported" });
            if (!m.ok) {
              const name = statuses.find((s) => s.id === later)?.name ?? "that status";
              return { ...c, note: `Added, but not moved to ${name}: ${m.error}` };
            }
          }
          return c;
        },
      );
      if (!res.ok) error = res.error;
      else if ("note" in res && res.note && errors.length < MAX_ERRORS)
        errors.push({ row: i + 2, error: res.note as string });
    }
    if (error) {
      failed++;
      if (errors.length < MAX_ERRORS) errors.push({ row: i + 2, error });
    } else created++;
    await db.importJob.update({
      where: { id: job.id },
      data: {
        created,
        failed,
        errors: errors as unknown as Prisma.InputJsonValue,
        claimedAt: new Date(),
      },
    });
  }

  await db.$transaction(async (tx) => {
    await tx.importJob.update({
      where: { id: job.id },
      // The rows were only needed to run the job; don't keep a copy of the file.
      data: {
        state: created === 0 && failed > 0 ? "FAILED" : "DONE",
        finishedAt: new Date(),
        rows: [],
      },
    });
    await notify(tx, {
      orgId: job.orgId,
      kind: "import_finished",
      recipients: [job.userId],
      title: `Import finished: ${created} ${created === 1 ? "task" : "tasks"} added${failed ? `, ${failed} skipped` : ""}`,
      body: job.fileName,
      url: `/projects/${job.projectId}/import`,
      noRecheck: true,
    });
  });
  return created;
}
