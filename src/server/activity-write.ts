/**
 * §6.1 "last update" per task, written by recordEvent in the audit entry's transaction. Kept
 * apart from activity.ts so the audit writer depends on nothing but this.
 */
import type { Prisma } from "@prisma/client";
import { describeEvent } from "@/lib/domain/activity";

/** Actions that count as an update to a task for "last update" (§6.1). Timers don't. */
export function countsAsUpdate(action: string) {
  return (
    (action.startsWith("task.") && action !== "task.purge" && action !== "task.recur") ||
    action === "comment.create"
  );
}

/** Called from recordEvent in the same transaction as the audit entry. */
export async function touchTaskActivity(
  tx: Prisma.TransactionClient,
  e: {
    orgId: string;
    taskId: string;
    actorId: string | null;
    action: string;
    changes: unknown;
    at: Date;
  },
) {
  const what = describeEvent(e.action, e.changes as Record<string, unknown> | null);
  await tx.taskActivity.upsert({
    where: { taskId: e.taskId },
    create: {
      taskId: e.taskId,
      orgId: e.orgId,
      lastUpdateAt: e.at,
      lastUpdateBy: e.actorId,
      lastUpdate: what,
    },
    update: { lastUpdateAt: e.at, lastUpdateBy: e.actorId, lastUpdate: what },
  });
}
