/** §3.5 moving tasks between workspaces, against the database. */
import { randomUUID } from "node:crypto";
import { PrismaClient, type WorkspaceRole, type WorkspaceVisibility } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadCurrentUser, type CurrentUser } from "@/server/session";
import * as svc from "@/server/tasks/service";
import { moveTaskToProject } from "@/server/tasks/move";
import { createDefaultWorkflow } from "@/server/workflow";

const prisma = new PrismaClient();
afterAll(() => prisma.$disconnect());

let orgId: string;
const u: Record<string, string> = {};
const ws: Record<string, { id: string; projectId: string; status: Record<string, string> }> = {};
const me = async (k: string): Promise<CurrentUser> => (await loadCurrentUser(u[k]!))!;

async function mkWs(
  key: string,
  visibility: WorkspaceVisibility,
  members: Record<string, WorkspaceRole>,
  extraStatus?: { name: string; category: "ACTIVE" },
) {
  const w = await prisma.workspace.create({ data: { orgId, name: key, visibility } });
  const status = await prisma.$transaction((tx) => createDefaultWorkflow(tx, orgId, w.id));
  if (extraStatus) {
    // A workspace that renamed "In progress": the move must map by category.
    await prisma.status.update({
      where: { id: status["In progress"]! },
      data: { name: extraStatus.name },
    });
  }
  await prisma.workspaceMembership.createMany({
    data: Object.entries(members).map(([k, role]) => ({
      orgId,
      workspaceId: w.id,
      userId: u[k]!,
      role,
    })),
  });
  const p = await prisma.project.create({
    data: { orgId, workspaceId: w.id, name: key, key: key.toUpperCase().slice(0, 4) },
  });
  ws[key] = { id: w.id, projectId: p.id, status };
}
async function newTask(k: string, wsKey: string, extra: Partial<svc.CreateTaskInput> = {}) {
  const r = await svc.createTask(await me(k), {
    projectId: ws[wsKey]!.projectId,
    title: `t-${randomUUID().slice(0, 6)}`,
    ...extra,
  });
  if (!r.ok) throw new Error(r.error);
  return r.id;
}

beforeAll(async () => {
  orgId = (
    await prisma.organization.create({
      data: { name: `move-${randomUUID()}`, require2faRestricted: false, trackingDefault: "OFF" },
    })
  ).id;
  for (const [k, role] of [
    ["sa", "SUPER_ADMIN"],
    ["lead", "MEMBER"],
    ["dev", "MEMBER"],
    ["outsider", "MEMBER"],
  ] as const) {
    u[k] = (
      await prisma.user.create({
        data: { orgId, email: `${k}-${randomUUID()}@move.test`, name: k, orgRole: role },
      })
    ).id;
  }
  await mkWs("alpha", "PRIVATE", { lead: "MANAGER", dev: "MEMBER", sa: "MEMBER" });
  await mkWs(
    "beta",
    "PRIVATE",
    { lead: "MANAGER", sa: "MEMBER" },
    { name: "Doing", category: "ACTIVE" },
  );
  await mkWs("vault", "RESTRICTED", { lead: "MANAGER", sa: "MANAGER" });
});

describe("move between workspaces §3.5", () => {
  it("previews without changing anything, then moves the subtree with mapped statuses", async () => {
    const root = await newTask("lead", "alpha", { assigneeIds: [u.dev!] });
    const child = await newTask("lead", "alpha", { parentId: root });
    const v = (await prisma.task.findUniqueOrThrow({ where: { id: root } })).version;
    expect(
      (await svc.moveTask(await me("lead"), root, v, ws.alpha!.status["In progress"]!)).ok,
    ).toBe(true);
    const field = await prisma.customField.create({
      data: { orgId, workspaceId: ws.alpha!.id, name: "Size", type: "TEXT", position: 0 },
    });
    await prisma.customField.create({
      data: { orgId, workspaceId: ws.beta!.id, name: "Size", type: "TEXT", position: 0 },
    });
    const lost = await prisma.customField.create({
      data: { orgId, workspaceId: ws.alpha!.id, name: "Cost", type: "NUMBER", position: 1 },
    });
    await prisma.taskFieldValue.createMany({
      data: [
        { orgId, taskId: root, fieldId: field.id, value: "L" },
        { orgId, taskId: root, fieldId: lost.id, value: 3 },
      ],
    });
    await prisma.timeEntry.create({
      data: {
        orgId,
        userId: u.dev!,
        taskId: root,
        startedAt: new Date(Date.now() - 60_000),
        source: "TIMER",
        timezone: "UTC",
      },
    });

    const preview = await moveTaskToProject(await me("lead"), root, ws.beta!.projectId, false);
    expect(preview).toMatchObject({
      ok: true,
      moved: false,
      plan: {
        tasksMoving: 2,
        statusChanges: [{ from: "In progress", to: "Doing" }],
        droppedFields: ["Cost"],
        removedAssignees: [{ id: u.dev }],
      },
    });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: root } })).projectId).toBe(
      ws.alpha!.projectId,
    );

    const done = await moveTaskToProject(await me("lead"), root, ws.beta!.projectId, true);
    expect(done).toMatchObject({
      ok: true,
      moved: true,
      newKey: expect.stringMatching(/^BETA-\d+$/),
    });
    const after = await prisma.task.findMany({
      where: { id: { in: [root, child] } },
      include: { status: true, assignees: true, fieldValues: { include: { field: true } } },
    });
    expect(after.every((t) => t.projectId === ws.beta!.projectId)).toBe(true);
    const r = after.find((t) => t.id === root)!;
    expect(r.status.name).toBe("Doing");
    expect(r.assignees).toHaveLength(0);
    expect(r.needsReassignment).toBe(true);
    expect(r.fieldValues.map((v) => v.field.name)).toEqual(["Size"]);
    expect(r.fieldValues[0]!.field.workspaceId).toBe(ws.beta!.id);
    expect(await prisma.timeEntry.count({ where: { taskId: root, endedAt: null } })).toBe(0);
  });

  it("subtasks can’t move alone", async () => {
    const root = await newTask("lead", "alpha");
    const child = await newTask("lead", "alpha", { parentId: root });
    expect(
      await moveTaskToProject(await me("lead"), child, ws.beta!.projectId, false),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/Move the parent/) });
  });

  it("only a Super Admin moves work out of a restricted workspace", async () => {
    const secret = await newTask("lead", "vault");
    expect(
      await moveTaskToProject(await me("lead"), secret, ws.alpha!.projectId, false),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/Super Admin/) });
    expect(
      await moveTaskToProject(await me("sa"), secret, ws.alpha!.projectId, false),
    ).toMatchObject({ ok: true });
  });

  it("moving in drops links that would cross the boundary and cleans up for people who lose sight of it (§2.4)", async () => {
    const t = await newTask("lead", "alpha", { assigneeIds: [u.dev!] });
    const other = await newTask("lead", "alpha");
    expect((await svc.addDependency(await me("lead"), other, t)).ok).toBe(true);
    await prisma.favorite.create({ data: { orgId, userId: u.dev!, kind: "TASK", targetId: t } });
    await prisma.recentTask.create({ data: { orgId, userId: u.dev!, taskId: t } });

    const r = await moveTaskToProject(await me("lead"), t, ws.vault!.projectId, true);
    expect(r).toMatchObject({
      ok: true,
      moved: true,
      plan: { intoRestricted: true, droppedLinks: [expect.any(String)] },
    });
    expect(await prisma.taskDependency.count({ where: { blockedTaskId: t } })).toBe(0);
    expect(await prisma.favorite.count({ where: { userId: u.dev!, targetId: t } })).toBe(0);
    expect(await prisma.recentTask.count({ where: { userId: u.dev!, taskId: t } })).toBe(0);
    const notice = await prisma.outbox.findFirst({
      where: { orgId, topic: "realtime" },
      orderBy: { createdAt: "desc" },
    });
    expect(notice?.payload).toMatchObject({
      recipients: [u.dev],
      notice: { kind: "access_revoked", taskIds: [t] },
    });
  });

  it("non-members of the target can’t move work into it; restricted tasks are invisible to outsiders", async () => {
    const t = await newTask("dev", "alpha");
    expect(await moveTaskToProject(await me("dev"), t, ws.vault!.projectId, false)).toMatchObject({
      ok: false,
      error: "Choose a project you can see.",
    });
    const secret = await newTask("lead", "vault");
    expect(
      await moveTaskToProject(await me("outsider"), secret, ws.alpha!.projectId, false),
    ).toMatchObject({ ok: false, error: "This task doesn’t exist." });
  });
});
