/** Phase 2: task writes, workflow (§4), concurrency, subtasks, links, Trash, recurrence. */
import { randomUUID } from "node:crypto";
import { PrismaClient, type WorkspaceRole, type WorkspaceVisibility } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadCurrentUser, type CurrentUser } from "@/server/session";
import * as svc from "@/server/tasks/service";
import { createDefaultWorkflow } from "@/server/workflow";

const prisma = new PrismaClient();
afterAll(() => prisma.$disconnect());

let orgId: string;
const users: Record<string, string> = {};
const ws: Record<string, { id: string; projectId: string; status: Record<string, string> }> = {};

const me = async (k: string): Promise<CurrentUser> => (await loadCurrentUser(users[k]!))!;
const version = async (id: string) =>
  (await prisma.task.findUniqueOrThrow({ where: { id } })).version;
const statusOf = async (id: string) =>
  (await prisma.task.findUniqueOrThrow({ where: { id }, include: { status: true } })).status.name;
async function mkWorkspace(
  key: string,
  visibility: WorkspaceVisibility,
  members: Record<string, WorkspaceRole>,
  extra: { reviewRequired?: boolean; maxSubtaskDepth?: number } = {},
) {
  const w = await prisma.workspace.create({ data: { orgId, name: key, visibility, ...extra } });
  const status = await prisma.$transaction((tx) => createDefaultWorkflow(tx, orgId, w.id));
  await prisma.workspaceMembership.createMany({
    data: Object.entries(members).map(([u, role]) => ({
      orgId,
      workspaceId: w.id,
      userId: users[u]!,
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
async function move(k: string, id: string, to: string, opts: svc.MoveOptions = {}, wsKey = "main") {
  return svc.moveTask(await me(k), id, await version(id), ws[wsKey]!.status[to]!, opts);
}

beforeAll(async () => {
  orgId = (
    await prisma.organization.create({
      data: {
        name: `tasks-${randomUUID()}`,
        require2faRestricted: false,
        // Workflow tests; time tracking (and its estimate rules) is tested in time.test.ts.
        trackingDefault: "OFF",
      },
    })
  ).id;
  for (const [k, role] of [
    ["admin", "ADMIN"],
    ["mgr", "MEMBER"],
    ["dev", "MEMBER"],
    ["dev2", "MEMBER"],
    ["viewer", "MEMBER"],
    ["outsider", "MEMBER"],
  ] as const) {
    users[k] = (
      await prisma.user.create({
        data: { orgId, email: `${k}-${randomUUID()}@tasks.test`, name: k, orgRole: role },
      })
    ).id;
  }
  await mkWorkspace("main", "PRIVATE", {
    mgr: "MANAGER",
    dev: "MEMBER",
    dev2: "MEMBER",
    viewer: "VIEWER",
  });
  await mkWorkspace(
    "review",
    "PRIVATE",
    { mgr: "MANAGER", dev: "MEMBER", dev2: "MEMBER" },
    { reviewRequired: true },
  );
  await mkWorkspace("secret", "RESTRICTED", { mgr: "MANAGER", dev: "MEMBER" });
  await mkWorkspace("shallow", "PRIVATE", { dev: "MEMBER" }, { maxSubtaskDepth: 2 });
});

describe("create and edit", () => {
  it("numbers tasks per project and audits creation", async () => {
    const a = await svc.createTask(await me("dev"), {
      projectId: ws.main!.projectId,
      title: "First",
    });
    const b = await svc.createTask(await me("dev"), {
      projectId: ws.main!.projectId,
      title: "Second",
    });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(Number(b.key.split("-")[1])).toBe(Number(a.key.split("-")[1]) + 1);
    expect(
      await prisma.auditLog.count({ where: { orgId, action: "task.create" } }),
    ).toBeGreaterThanOrEqual(2);
  });

  it("viewers can't create or edit; non-members can't see", async () => {
    expect(
      await svc.createTask(await me("viewer"), { projectId: ws.main!.projectId, title: "x" }),
    ).toMatchObject({ ok: false, code: "FORBIDDEN" });
    const id = await newTask("dev", "main");
    expect(await svc.updateTask(await me("viewer"), id, 1, { title: "hacked" })).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });
    expect(await svc.updateTask(await me("outsider"), id, 1, { title: "hacked" })).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    expect(
      await svc.createTask(await me("outsider"), { projectId: ws.secret!.projectId, title: "x" }),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("records field changes old → new and sanitises descriptions", async () => {
    const id = await newTask("dev", "main");
    const r = await svc.updateTask(await me("dev"), id, 1, {
      title: "Renamed",
      priority: "URGENT",
      due: "2026-12-24",
      description: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Hi",
                marks: [{ type: "link", attrs: { href: "javascript:x" } }],
              },
            ],
          },
        ],
      },
    });
    expect(r).toMatchObject({ ok: true, version: 2 });
    const t = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(t).toMatchObject({ title: "Renamed", priority: "URGENT", descriptionText: "Hi" });
    expect(JSON.stringify(t.description)).not.toContain("javascript");
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: id, action: "task.update" },
    });
    expect(log.changes).toMatchObject({
      title: { to: "Renamed" },
      priority: { from: "MEDIUM", to: "URGENT" },
    });
  });

  it("refuses stale writes and returns the current state (§4.3 version)", async () => {
    const id = await newTask("dev", "main");
    expect((await svc.updateTask(await me("dev"), id, 1, { title: "Mine" })).ok).toBe(true);
    const stale = await svc.updateTask(await me("dev2"), id, 1, { title: "Theirs" });
    expect(stale).toMatchObject({
      ok: false,
      code: "CONFLICT",
      current: { title: "Mine", version: 2 },
    });
    expect((await prisma.task.findUniqueOrThrow({ where: { id } })).title).toBe("Mine");
  });

  it("assignees must be workspace members; one accountable", async () => {
    const id = await newTask("dev", "main");
    expect(await svc.setAssignees(await me("dev"), id, 1, [users.outsider!], null)).toMatchObject({
      ok: false,
      code: "INVALID",
    });
    expect(
      await svc.setAssignees(await me("dev"), id, 1, [users.dev!, users.dev2!], users.dev2!),
    ).toMatchObject({ ok: true });
    expect((await prisma.task.findUniqueOrThrow({ where: { id } })).accountableAssigneeId).toBe(
      users.dev2,
    );
  });
});

describe("workflow §4 against the database", () => {
  it("allowed moves only; Blocked needs a reason and returns to where it came from", async () => {
    const id = await newTask("dev", "main");
    expect(await move("dev", id, "Done")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/not allowed/),
    });
    expect((await move("dev", id, "In progress")).ok).toBe(true);
    expect(await move("dev", id, "Blocked")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/blocking/),
    });
    expect((await move("dev", id, "Blocked", { reason: "Waiting for API keys" })).ok).toBe(true);
    expect(await move("dev", id, "To do")).toMatchObject({ ok: false });
    expect((await move("dev", id, "In progress")).ok).toBe(true);
    expect(await statusOf(id)).toBe("In progress");
  });

  it("reopen needs a reason and bumps the cycle; completion time is cleared", async () => {
    const id = await newTask("dev", "main");
    await move("dev", id, "In progress");
    await move("dev", id, "Done");
    expect((await prisma.task.findUniqueOrThrow({ where: { id } })).completedAt).not.toBeNull();
    expect(await move("dev", id, "To do")).toMatchObject({ ok: false });
    expect((await move("dev", id, "To do", { reason: "Bug found" })).ok).toBe(true);
    expect(await prisma.task.findUniqueOrThrow({ where: { id } })).toMatchObject({
      cycle: 2,
      completedAt: null,
    });
  });

  it("open blockers and required subtasks stop Done; a manager may override with a reason", async () => {
    const a = await newTask("dev", "main");
    const b = await newTask("dev", "main");
    expect((await svc.addDependency(await me("dev"), a, b)).ok).toBe(true); // a blocks b
    await move("dev", b, "In progress");
    expect(await move("dev", b, "Done")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/blocking task/),
    });
    expect(await move("dev", b, "Done", { override: true, reason: "x" })).toMatchObject({
      ok: false,
    }); // not a manager
    expect((await move("mgr", b, "Done", { override: true, reason: "Shipped anyway" })).ok).toBe(
      true,
    );

    const parent = await newTask("dev", "main");
    await newTask("dev", "main", { parentId: parent });
    await move("dev", parent, "In progress");
    expect(await move("dev", parent, "Done")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/required subtask/),
    });
  });

  it("over estimate needs an overrun reason before review or done", async () => {
    const id = await newTask("dev", "main", { estimateMin: 10 });
    await prisma.task.update({ where: { id }, data: { tracking: "REQUIRED" } });
    await move("dev", id, "In progress");
    await prisma.timeEntry.create({
      data: {
        orgId,
        userId: users.dev!,
        taskId: id,
        startedAt: new Date("2026-01-05T10:00:00Z"),
        endedAt: new Date("2026-01-05T10:30:00Z"),
        source: "MANUAL",
        timezone: "UTC",
      },
    });
    expect(await move("dev", id, "In review")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/overrun reason/),
    });
    await svc.updateTask(await me("dev"), id, await version(id), { overrunReason: "Scope grew" });
    expect((await move("dev", id, "In review")).ok).toBe(true);
  });

  it("pausing or finishing stops running timers", async () => {
    const id = await newTask("dev", "main");
    await move("dev", id, "In progress");
    await prisma.timeEntry.create({
      data: {
        orgId,
        userId: users.dev!,
        taskId: id,
        startedAt: new Date(Date.now() - 60_000),
        source: "TIMER",
        timezone: "UTC",
      },
    });
    await move("dev", id, "On hold");
    expect(await prisma.timeEntry.count({ where: { taskId: id, endedAt: null } })).toBe(0);
  });

  it("review required: no Done from In progress; approval never by the person who did the work", async () => {
    const id = await newTask("dev", "review");
    await svc.setAssignees(await me("dev"), id, await version(id), [users.dev!], users.dev!);
    await move("dev", id, "In progress", {}, "review");
    expect(await move("dev", id, "Done", {}, "review")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/requires review/),
    });
    expect((await move("dev", id, "In review", {}, "review")).ok).toBe(true);
    // dev is the reporter AND the assignee: may not approve their own work, so the move
    // becomes an approval request (§7.4) and the task stays in review.
    expect(await move("dev", id, "Done", {}, "review")).toMatchObject({
      ok: true,
      approvalRequested: true,
      status: "In review",
    });
    const req = await prisma.approval.findFirstOrThrow({ where: { taskId: id, state: "PENDING" } });
    expect(req.kind).toBe("TASK_COMPLETION");
    expect(req.approverIds).not.toContain(users.dev);
    expect(req.approverIds).toContain(users.mgr);
    // Neither reporter nor manager: also only a request, never a move.
    expect(await move("dev2", id, "Done", {}, "review")).toMatchObject({ approvalRequested: true });
    expect((await move("mgr", id, "Done", {}, "review")).ok).toBe(true);
    // The manager's move settles the pending request.
    expect((await prisma.approval.findUniqueOrThrow({ where: { id: req.id } })).state).toBe(
      "APPROVED",
    );
  });
});

describe("subtasks, dependencies, relations", () => {
  it("enforces the workspace nesting limit", async () => {
    const a = await newTask("dev", "shallow");
    const b = await newTask("dev", "shallow", { parentId: a });
    const r = await svc.createTask(await me("dev"), {
      projectId: ws.shallow!.projectId,
      title: "too deep",
      parentId: b,
    });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/2 levels deep/) });
  });

  it("refuses dependency cycles", async () => {
    const [a, b, c] = [
      await newTask("dev", "main"),
      await newTask("dev", "main"),
      await newTask("dev", "main"),
    ];
    expect((await svc.addDependency(await me("dev"), a, b)).ok).toBe(true);
    expect((await svc.addDependency(await me("dev"), b, c)).ok).toBe(true);
    expect(await svc.addDependency(await me("dev"), c, a)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/loop/),
    });
    expect(await svc.addDependency(await me("dev"), a, a)).toMatchObject({ ok: false });
  });

  it("links cannot cross into or out of a restricted workspace (§2.2)", async () => {
    const open = await newTask("dev", "main");
    const secret = await newTask("dev", "secret");
    expect(await svc.addDependency(await me("dev"), secret, open)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/restricted/),
    });
    expect(await svc.setRelated(await me("dev"), open, secret, true)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/restricted/),
    });
  });
});

describe("Trash", () => {
  it("a parent and its subtree go and come back together; a lone subtask restores to the root", async () => {
    const parent = await newTask("dev", "main");
    const child = await newTask("dev", "main", { parentId: parent });
    const grandchild = await newTask("dev", "main", { parentId: child });
    expect(await svc.trashTask(await me("dev"), parent)).toMatchObject({ ok: true, count: 3 });
    const gone = await prisma.task.findMany({ where: { id: { in: [parent, child, grandchild] } } });
    expect(gone.every((t) => t.deletedAt && t.deletedBatchId === gone[0]!.deletedBatchId)).toBe(
      true,
    );
    expect(await svc.restoreTask(await me("dev"), child)).toMatchObject({ ok: true, count: 3 });

    // Trash the child alone, then its parent: restoring the child puts it at the project root.
    await svc.trashTask(await me("dev"), child);
    await svc.trashTask(await me("dev"), parent);
    expect(await svc.restoreTask(await me("dev"), child)).toMatchObject({ ok: true, toRoot: true });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: child } })).parentId).toBeNull();
  });

  it("purging after 30 days erases content but keeps the row for logged time", async () => {
    const id = await newTask("dev", "main", {
      description: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "secret notes" }] }],
      },
    });
    await prisma.timeEntry.create({
      data: {
        orgId,
        userId: users.dev!,
        taskId: id,
        startedAt: new Date("2026-01-06T10:00:00Z"),
        endedAt: new Date("2026-01-06T10:01:00Z"),
        source: "MANUAL",
        timezone: "UTC",
      },
    });
    await svc.trashTask(await me("dev"), id);
    await prisma.task.update({
      where: { id },
      data: { deletedAt: new Date(Date.now() - 31 * 86_400_000) },
    });
    expect(await svc.purgeTrash()).toBeGreaterThanOrEqual(1);
    const t = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(t).toMatchObject({ title: "Deleted task", descriptionText: "", description: null });
    expect(t.purgedAt).not.toBeNull();
    expect(await prisma.timeEntry.count({ where: { taskId: id } })).toBe(1);
    expect(await svc.restoreTask(await me("dev"), id)).toMatchObject({ ok: false });
  });
});

describe("recurrence §3.4", () => {
  it("on completion: the next occurrence is a fresh copy, due on the next date", async () => {
    const id = await newTask("dev", "main", { due: "2026-12-07" });
    await svc.addChecklistItem(await me("dev"), id, "Agenda");
    await prisma.checklistItem.updateMany({ where: { taskId: id }, data: { done: true } });
    expect(
      (
        await svc.setRecurrence(
          await me("dev"),
          id,
          await version(id),
          { freq: "WEEKLY", interval: 1 },
          "COMPLETION",
        )
      ).ok,
    ).toBe(true);
    await move("dev", id, "In progress");
    await move("dev", id, "Done");
    const next = await prisma.task.findFirstOrThrow({
      where: { recurrenceSeriesId: id, id: { not: id } },
      include: { checklist: true, status: true },
    });
    expect(next.dueAt?.toISOString().slice(0, 10)).toBe("2026-12-14");
    expect(next.status.category).toBe("NOT_STARTED");
    expect(next.checklist.map((c) => c.done)).toEqual([false]);
    expect(next.recurrenceMode).toBe("COMPLETION");
    expect((await prisma.task.findUniqueOrThrow({ where: { id } })).recurrenceMode).toBeNull();
  });

  it("on schedule: the job creates exactly one occurrence, even if run twice", async () => {
    const id = await newTask("dev", "main", { due: "2026-12-01" });
    await svc.setRecurrence(
      await me("dev"),
      id,
      await version(id),
      { freq: "DAILY", interval: 1 },
      "SCHEDULE",
    );
    const t = await prisma.task.findUniqueOrThrow({ where: { id } });
    expect(t.nextOccurrenceAt).not.toBeNull();
    const later = new Date(t.nextOccurrenceAt!.getTime() + 1000);
    await Promise.all([svc.runScheduledRecurrences(later), svc.runScheduledRecurrences(later)]);
    expect(await prisma.task.count({ where: { recurrenceSeriesId: id, id: { not: id } } })).toBe(1);
  });

  it("needs a due date to repeat from", async () => {
    const id = await newTask("dev", "main");
    expect(
      await svc.setRecurrence(await me("dev"), id, 1, { freq: "DAILY", interval: 1 }, "SCHEDULE"),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/due date/) });
  });
});

describe("custom fields and labels", () => {
  it("validates values by type and audits them", async () => {
    const field = await prisma.customField.create({
      data: {
        orgId,
        workspaceId: ws.main!.id,
        name: `Size-${randomUUID().slice(0, 4)}`,
        type: "SELECT",
        options: [
          { id: "s", label: "Small" },
          { id: "l", label: "Large" },
        ],
        position: 0,
      },
    });
    const id = await newTask("dev", "main");
    expect(await svc.setFieldValue(await me("dev"), id, field.id, "xl")).toMatchObject({
      ok: false,
    });
    expect((await svc.setFieldValue(await me("dev"), id, field.id, "l")).ok).toBe(true);
    expect((await prisma.taskFieldValue.findFirstOrThrow({ where: { taskId: id } })).value).toBe(
      "l",
    );
    expect((await svc.setLabels(await me("dev"), id, ["Design", "design ", "Design"])).ok).toBe(
      true,
    );
    expect(await prisma.taskLabel.count({ where: { taskId: id } })).toBe(2); // "Design" and "design" differ by case
  });
});

describe("duplicate", () => {
  it("never duplicates from a malformed id", async () => {
    expect(await svc.duplicateTask(await me("dev"), "not-a-uuid")).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
  });
});
