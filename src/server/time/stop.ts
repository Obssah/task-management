/**
 * Stop every running timer on some tasks (finished, paused, trashed, moved: §4.2, §3.5),
 * in the caller's transaction. Closes the open segments and removes the running timers, so the
 * timer rows and the time entries never disagree. Paused timers are left for their owners.
 */
import type { Prisma } from "@prisma/client";

export async function stopTimersOnTasks(
  tx: Prisma.TransactionClient,
  taskIds: string[],
  at: Date,
  opts: { userId?: string } = {},
): Promise<number> {
  if (!taskIds.length) return 0;
  const scope = { taskId: { in: taskIds }, ...(opts.userId ? { userId: opts.userId } : {}) };
  const closed = await tx.timeEntry.updateMany({
    where: { ...scope, endedAt: null, startedAt: { lt: at } },
    data: { endedAt: at },
  });
  // A segment that started this very instant has nothing to keep.
  await tx.timeEntry.updateMany({
    where: { ...scope, endedAt: null },
    data: { endedAt: new Date(at.getTime() + 1), deletedAt: at },
  });
  await tx.timer.deleteMany({ where: { ...scope, state: "RUNNING" } });
  return closed.count;
}
