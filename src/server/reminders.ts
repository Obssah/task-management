/**
 * Due-soon (24 h and 1 h) and overdue notifications (SPEC.md §8.1), run by the worker every
 * minute. Each reminder is sent once per due date: changing the due date re-arms them.
 */
import type { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "./db";
import { notify } from "./notifications/enqueue";

const WINDOWS = [
  { kind: "due_24h", trigger: "due_soon", before: 24 * 3_600_000, label: "is due in 24 hours" },
  { kind: "due_1h", trigger: "due_soon", before: 3_600_000, label: "is due in an hour" },
  { kind: "overdue", trigger: "overdue", before: 0, label: "is overdue" },
] as const;

export async function runDueReminders(now = new Date(), db: PrismaClient = defaultPrisma) {
  let sent = 0;
  for (const w of WINDOWS) {
    const tasks = await db.task.findMany({
      where: {
        deletedAt: null,
        archivedAt: null,
        dueAt: {
          lte: new Date(now.getTime() + w.before),
          // Don't fire 24h reminders for tasks already inside the 1h window, and don't send
          // a flood of "overdue" for things that were overdue long before this feature.
          gt: new Date(
            now.getTime() -
              (w.kind === "overdue" ? 86_400_000 : 0) +
              (w.kind === "due_24h" ? 3_600_000 : 0),
          ),
        },
        status: { category: { in: ["NOT_STARTED", "ACTIVE", "REVIEW", "PAUSED"] } },
      },
      include: { project: true, assignees: true },
      take: 500,
    });
    for (const t of tasks) {
      if (!t.dueAt) continue;
      await db.$transaction(async (tx) => {
        const inserted = await tx.$executeRaw`
          INSERT INTO task_reminders (task_id, kind, due_at) VALUES (${t.id}::uuid, ${w.kind}, ${t.dueAt})
          ON CONFLICT DO NOTHING`;
        if (inserted !== 1) return;
        const key = `${t.project.key}-${t.number}`;
        await notify(tx, {
          orgId: t.orgId,
          kind: w.trigger,
          recipients: t.assignees.map((a) => a.userId),
          workspaceId: t.project.workspaceId,
          taskId: t.id,
          title: `${key} ${w.label}`,
          body: t.title,
          url: `/tasks/${t.id}`,
        });
        sent++;
      });
    }
  }
  return sent;
}
