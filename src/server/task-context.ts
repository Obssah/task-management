/** A task the viewer can see, with what the policy module needs for collaboration checks. */
import type { Prisma } from "@prisma/client";
import { can, type Action, type TaskResource } from "@/lib/auth/policy";
import { isUuid, taskWhere } from "./access";
import { prisma } from "./db";
import type { CurrentUser } from "./session";

const include = {
  status: true,
  project: { include: { workspace: true } },
  assignees: { select: { userId: true, user: { select: { reportingManagerId: true } } } },
} satisfies Prisma.TaskInclude;

export type TaskContext = Prisma.TaskGetPayload<{ include: typeof include }> & {
  key: string;
  resource: TaskResource;
};

export async function loadTaskContext(
  user: CurrentUser,
  taskId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<TaskContext | null> {
  if (!isUuid(taskId)) return null;
  const t = await db.task.findFirst({ where: { id: taskId, ...taskWhere(user.actor) }, include });
  if (!t) return null;
  const w = t.project.workspace;
  return {
    ...t,
    key: `${t.project.key}-${t.number}`,
    resource: {
      kind: "task",
      orgId: t.orgId,
      projectId: t.projectId,
      assigneeIds: t.assignees.map((a) => a.userId),
      assigneeManagerIds: t.assignees
        .map((a) => a.user.reportingManagerId)
        .filter((x): x is string => !!x),
      workspace: { kind: "workspace", id: w.id, orgId: w.orgId, visibility: w.visibility },
    },
  };
}

export const allowed = (user: CurrentUser, action: Action, t: TaskContext) =>
  can(user.actor, action, t.resource);
