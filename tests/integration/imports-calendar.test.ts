/**
 * Phase 8 (SPEC.md §10): imports create tasks as the requester, quietly and resumably; the
 * calendar feed shows only the owner's visible assigned tasks and dies with its link.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { feedIcs, removeFeed, resetFeed } from "@/server/integrations/calendar";
import { runImports, startImport } from "@/server/integrations/imports";
import { setFlag, setRestrictedAllowed } from "@/server/integrations/settings";
import { deactivateUser } from "@/server/admin";
import { prisma, setup, type Harness } from "./collab-fixtures";

let h: Harness;

beforeAll(async () => {
  h = await setup(
    { boss: { role: "SUPER_ADMIN" }, admin: { role: "ADMIN" }, lead: {}, dev: {}, viewer: {} },
    {
      open: { visibility: "PUBLIC", members: { lead: "MANAGER", dev: "MEMBER", viewer: "VIEWER" } },
      secret: { visibility: "RESTRICTED", members: { dev: "MEMBER" } },
    },
  );
  for (const k of ["imports", "calendar", "webhooks"])
    await setFlag(await h.me("admin"), k, null, true);
  // Leave other suites' queued imports alone: only ours run below.
  await prisma.importJob.updateMany({
    where: { state: "QUEUED", orgId: { not: h.orgId } },
    data: { state: "FAILED" },
  });
});
afterAll(async () => {
  await h.close();
});

const row = (title: string, extra: Record<string, unknown> = {}) => ({
  title,
  description: "",
  statusId: null,
  priority: null,
  due: null,
  assigneeIds: [],
  labels: [],
  ...extra,
});

describe("imports", () => {
  it("only people who can create tasks can import, and values are re-checked", async () => {
    const p = h.ws.open!.projectId;
    expect(
      (
        await startImport(await h.me("viewer"), {
          projectId: p,
          fileName: "a.csv",
          source: "CSV",
          rows: [row("x")],
        })
      ).ok,
    ).toBe(false);
    const bad = await startImport(await h.me("dev"), {
      projectId: p,
      fileName: "a.csv",
      source: "CSV",
      rows: [{ title: "" }],
    });
    expect(bad.ok).toBe(false);
  });

  it("creates tasks as the requester, quietly, and reports skipped rows", async () => {
    const dev = await h.me("dev");
    const done = Object.entries(h.ws.open!.status).find(([n]) => /^done$/i.test(n))![1];
    const outsiderStatus = Object.values(h.ws.secret!.status)[0]!;
    const r = await startImport(dev, {
      projectId: h.ws.open!.projectId,
      fileName: "board.csv",
      source: "NOTION",
      rows: [
        row("Imported one", {
          priority: "HIGH",
          due: "2026-12-24",
          assigneeIds: [h.users.lead],
          labels: ["imported"],
        }),
        // A status from another workspace and a non-member are dropped, not trusted.
        row("Imported two", { statusId: outsiderStatus, assigneeIds: [h.users.boss] }),
        row("Imported three", { statusId: done }),
      ],
    });
    if (!r.ok) throw new Error(r.error);
    expect(r.count).toBe(3);
    const before = await prisma.outbox.count({
      where: { orgId: h.orgId, topic: { in: ["notify", "integration"] } },
    });
    const n = await runImports();
    const job = await prisma.importJob.findUniqueOrThrow({ where: { id: r.id } });
    expect(n).toBe(3);
    expect(job).toMatchObject({ state: "DONE", created: 3, failed: 0 });
    expect(job.rows).toEqual([]);
    const tasks = await prisma.task.findMany({
      where: { projectId: h.ws.open!.projectId, title: { startsWith: "Imported" } },
      include: { assignees: true, labels: { include: { label: true } } },
      orderBy: { number: "asc" },
    });
    expect(tasks.map((t) => t.reporterId)).toEqual([h.users.dev, h.users.dev, h.users.dev]);
    expect(tasks[0]!.priority).toBe("HIGH");
    expect(tasks[0]!.assignees.map((a) => a.userId)).toEqual([h.users.lead]);
    expect(tasks[0]!.labels.map((l) => l.label.name)).toEqual(["imported"]);
    expect(tasks[1]!.assignees).toEqual([]);
    // Done isn't a starting status: created first, then moved only if the workflow allows that
    // move. The default workflow doesn't allow Not started → Done, so the row says so.
    const doneTask = await prisma.task.findUniqueOrThrow({
      where: { id: tasks[2]!.id },
      include: { status: true },
    });
    expect(doneTask.status.category).toBe("NOT_STARTED");
    expect(job.errors).toEqual([
      { row: 4, error: expect.stringMatching(/^Added, but not moved to Done: /) },
    ]);
    // Audited per task, but only one notification (the summary) and no integration events.
    const audit = await prisma.auditLog.findMany({
      where: { entityId: { in: tasks.map((t) => t.id) }, action: "task.create" },
    });
    expect(audit).toHaveLength(3);
    expect(
      audit.every((a) => (a.changes as { via?: { kind: string } }).via?.kind === "import"),
    ).toBe(true);
    const after = await prisma.outbox.findMany({
      where: { orgId: h.orgId, topic: { in: ["notify", "integration"] } },
      orderBy: { createdAt: "desc" },
      take:
        (await prisma.outbox.count({
          where: { orgId: h.orgId, topic: { in: ["notify", "integration"] } },
        })) - before,
    });
    expect(after.map((o) => [o.topic, (o.payload as { kind?: string }).kind])).toEqual([
      ["notify", "import_finished"],
    ]);
  });

  it("resumes a job whose worker died, without creating rows twice", async () => {
    const r = await startImport(await h.me("dev"), {
      projectId: h.ws.open!.projectId,
      fileName: "resume.csv",
      source: "CSV",
      rows: [row("Resume A"), row("Resume B"), row("Resume C")],
    });
    if (!r.ok) throw new Error(r.error);
    // Pretend a worker created the first row, then died 10 minutes ago.
    await prisma.task.deleteMany({ where: { title: { startsWith: "Resume" } } });
    const first = await h.task("dev", "open", { title: "Resume A" });
    void first;
    await prisma.importJob.update({
      where: { id: r.id },
      data: { state: "RUNNING", created: 1, claimedAt: new Date(Date.now() - 10 * 60_000) },
    });
    expect(await runImports()).toBe(3);
    const titles = (
      await prisma.task.findMany({
        where: { projectId: h.ws.open!.projectId, title: { startsWith: "Resume" } },
      })
    ).map((t) => t.title);
    expect(titles.sort()).toEqual(["Resume A", "Resume B", "Resume C"]);
  });

  it("rows the requester can no longer create are skipped with a reason", async () => {
    const r = await startImport(await h.me("dev"), {
      projectId: h.ws.open!.projectId,
      fileName: "late.csv",
      source: "CSV",
      rows: [row("Late A")],
    });
    if (!r.ok) throw new Error(r.error);
    await prisma.workspaceMembership.updateMany({
      where: { workspaceId: h.ws.open!.id, userId: h.users.dev },
      data: { role: "VIEWER" },
    });
    await runImports();
    const job = await prisma.importJob.findUniqueOrThrow({ where: { id: r.id } });
    expect(job).toMatchObject({ state: "FAILED", created: 0, failed: 1 });
    expect((job.errors as { row: number }[])[0]!.row).toBe(2);
    await prisma.workspaceMembership.updateMany({
      where: { workspaceId: h.ws.open!.id, userId: h.users.dev },
      data: { role: "MEMBER" },
    });
  });
});

describe("calendar feed", () => {
  it("shows the owner's visible assigned tasks with a due date, nothing else", async () => {
    const dev = await h.me("dev");
    const mine = await h.task("lead", "open", {
      title: "Mine with date",
      assigneeIds: [h.users.dev!],
      due: "2026-12-20",
    });
    await h.task("lead", "open", { title: "Mine no date", assigneeIds: [h.users.dev!] });
    await h.task("lead", "open", {
      title: "Not mine",
      assigneeIds: [h.users.lead!],
      due: "2026-12-20",
    });
    await h.task("dev", "secret", {
      title: "Board secret",
      assigneeIds: [h.users.dev!],
      due: "2026-12-21",
    });
    const r = await resetFeed(dev, "https://app.test");
    if (!r.ok) throw new Error(r.error);
    const token = r.url
      .split("/")
      .pop()!
      .replace(/\.ics$/, "");
    const ics = (await feedIcs(token, "https://app.test", new Date("2026-12-03T00:00:00Z")))!;
    expect(ics).toContain("Mine with date");
    expect(ics).toContain(`URL:https://app.test/tasks/${mine}`);
    expect(ics).not.toContain("Mine no date");
    expect(ics).not.toContain("Not mine");
    // Restricted stays out until the Super Admin opens it to calendars.
    expect(ics).not.toContain("Board secret");
    await setRestrictedAllowed(await h.me("boss"), h.ws.secret!.id, "calendar", true);
    expect(await feedIcs(token, "https://app.test", new Date("2026-12-03T00:00:00Z"))).toContain(
      "Board secret",
    );
    // The link is stored hashed.
    expect(await prisma.calendarFeed.count({ where: { hash: token } })).toBe(0);
  });

  it("a reset link, a removed link, a feature turned off or a deactivated owner all answer nothing", async () => {
    const dev = await h.me("dev");
    const a = await resetFeed(dev, "https://app.test");
    const b = await resetFeed(dev, "https://app.test");
    if (!a.ok || !b.ok) throw new Error("reset");
    const tok = (u: string) =>
      u
        .split("/")
        .pop()!
        .replace(/\.ics$/, "");
    expect(await feedIcs(tok(a.url), "https://app.test")).toBeNull();
    expect(await feedIcs(tok(b.url), "https://app.test")).not.toBeNull();
    expect(await feedIcs("cal_nope", "https://app.test")).toBeNull();
    await setFlag(await h.me("admin"), "calendar", null, false);
    expect(await feedIcs(tok(b.url), "https://app.test")).toBeNull();
    await setFlag(await h.me("admin"), "calendar", null, true);
    expect(await removeFeed(dev)).toBe(true);
    expect(await feedIcs(tok(b.url), "https://app.test")).toBeNull();
    const c = await resetFeed(dev, "https://app.test");
    if (!c.ok) throw new Error("reset");
    expect((await deactivateUser(await h.me("admin"), h.users.dev!)).ok).toBe(true);
    expect(await feedIcs(tok(c.url), "https://app.test")).toBeNull();
    expect(await prisma.calendarFeed.count({ where: { userId: h.users.dev } })).toBe(0);
  });
});
