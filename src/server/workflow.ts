/** Workflow configuration per workspace (SPEC.md §4.1, §4.2). */
import type { Prisma } from "@prisma/client";
import { DEFAULT_MOVES, DEFAULT_STATUSES } from "@/lib/domain/workflow";

/** Create the default statuses and allowed moves for a new workspace. */
export async function createDefaultWorkflow(
  tx: Prisma.TransactionClient,
  orgId: string,
  workspaceId: string,
) {
  const ids: Record<string, string> = {};
  for (const [i, s] of DEFAULT_STATUSES.entries()) {
    const st = await tx.status.create({
      data: { orgId, workspaceId, name: s.name, category: s.category, position: i },
    });
    ids[s.name] = st.id;
  }
  const moves = Object.entries(DEFAULT_MOVES).flatMap(([from, tos]) =>
    tos.map((to) => ({ orgId, workspaceId, fromStatusId: ids[from]!, toStatusId: ids[to]! })),
  );
  await tx.statusMove.createMany({ data: moves });
  return ids;
}
