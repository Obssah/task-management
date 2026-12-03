/**
 * Phase 7 (SPEC.md §9): status history, the nightly snapshot and its corrections, who may see
 * which numbers (restricted workspaces, reporting lines), scorecards and notes, exports and
 * scheduled reports, against the real database.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localDate } from "@/lib/domain/timer";
import {
  createSchedule,
  downloadExport,
  listExports,
  requestExport,
  runExports,
  runReportSchedules,
} from "@/server/kpi/exports";
import { snapshotOrg } from "@/server/kpi/facts";
import { getDashboard } from "@/server/kpi/report";
import { availableScopes } from "@/server/kpi/scope";
import { addScorecardNote, getScorecard, saveScorecardSettings } from "@/server/kpi/scorecard";
import * as svc from "@/server/tasks/service";
import { prisma, setup, type Harness } from "./collab-fixtures";

let h: Harness;
const DAY = 86_400_000;

async function move(by: string, taskId: string, status: string, ws: string) {
  const t = await prisma.task.findUniqueOrThrow({ where: { id: taskId } });
  const r = await svc.moveTask(await h.me(by), taskId, t.version, h.ws[ws]!.status[status]!);
  if (!r.ok) throw new Error(r.error);
}

/** A task assigned to `who`, taken through In progress to Done now. */
async function finished(by: string, ws: string, who: string, extra: object = {}) {
  const id = await h.task(by, ws, { assigneeIds: [h.users[who]!], ...extra });
  await move(by, id, "In progress", ws);
  await move(by, id, "Done", ws);
  return id;
}

async function logTime(who: string, taskId: string, start: Date, minutes: number) {
  await prisma.timeEntry.create({
    data: {
      orgId: h.orgId,
      userId: h.users[who]!,
      taskId,
      startedAt: start,
      endedAt: new Date(start.getTime() + minutes * 60_000),
      source: "MANUAL",
      timezone: "UTC",
    },
  });
}

beforeAll(async () => {
  h = await setup(
    {
      admin: { role: "ADMIN" },
      boss: {},
      lead: {},
      dev: { reportsTo: "boss" },
      peer: {},
    },
    {
      team: {
        visibility: "PUBLIC",
        members: { lead: "MANAGER", dev: "MEMBER", peer: "MEMBER", boss: "MEMBER" },
      },
      // Neither the Admin nor dev's reporting manager is in here (§2.2, §2.3).
      secret: { visibility: "RESTRICTED", members: { lead: "MANAGER", dev: "MEMBER" } },
    },
  );
});

afterAll(async () => {
  await h.close();
});

describe("status history (§9)", () => {
  it("records every status change, from every code path, with categories", async () => {
    const id = await finished("lead", "team", "dev");
    const rows = await prisma.taskStatusChange.findMany({
      where: { taskId: id },
      orderBy: { at: "asc" },
    });
    expect(rows.map((r) => [r.fromCategory, r.toCategory, r.toName])).toEqual([
      [null, "NOT_STARTED", "To do"],
      ["NOT_STARTED", "ACTIVE", "In progress"],
      ["ACTIVE", "DONE", "Done"],
    ]);
    // A change made outside the service is recorded too.
    await prisma.task.update({
      where: { id },
      data: { statusId: h.ws.team!.status["In progress"]! },
    });
    expect(await prisma.taskStatusChange.count({ where: { taskId: id } })).toBe(4);
  });

  it("is append-only", async () => {
    const row = await prisma.taskStatusChange.findFirstOrThrow({ where: { orgId: h.orgId } });
    await expect(
      prisma.taskStatusChange.update({ where: { id: row.id }, data: { toName: "x" } }),
    ).rejects.toThrow(/append-only/);
    await expect(prisma.taskStatusChange.delete({ where: { id: row.id } })).rejects.toThrow(
      /append-only/,
    );
  });
});

describe("dashboard scope and the snapshot (§9, §2.2, §2.3)", () => {
  let teamTask: string;
  let secretTask: string;
  const now = new Date();
  const today = localDate(now, "UTC");

  beforeAll(async () => {
    teamTask = await finished("lead", "team", "dev", { estimateMin: 120 });
    secretTask = await finished("lead", "secret", "dev", { estimateMin: 60 });
    await finished("lead", "team", "peer");
    // Logged this morning, before the snapshot closes the day.
    const morning = new Date(`${today}T00:05:00Z`);
    await logTime("dev", teamTask, morning, 90);
    await logTime("dev", secretTask, new Date(morning.getTime() + 2 * 3_600_000), 45);
  });

  it("each viewer gets only the scopes their role gives", async () => {
    const kinds = async (k: string) => (await availableScopes(await h.me(k))).map((s) => s.kind);
    expect(await kinds("admin")).toEqual(["org", "me"]);
    expect(await kinds("lead")).toEqual(["workspaces", "me"]);
    expect(await kinds("boss")).toEqual(["team", "me"]);
    expect(await kinds("peer")).toEqual(["me"]);
  });

  it("restricted work never reaches non-members' numbers; their reports' time shows as one line", async () => {
    const admin = await getDashboard(await h.me("admin"), { range: "4w" }, now);
    expect(admin!.current.completed).toBe(2); // dev's and peer's team tasks (the history test reopened its own)
    expect(admin!.options.workspaces.map((w) => w.name)).toEqual(["team"]);
    // A restricted workspace id in the URL is dropped, not trusted.
    const forced = await getDashboard(
      await h.me("admin"),
      { range: "4w", workspaceId: h.ws.secret!.id },
      now,
    );
    expect(forced!.filters.workspaceId).toBeNull();
    expect(forced!.current.completed).toBe(2);

    const lead = await getDashboard(await h.me("lead"), { range: "4w", scope: "workspaces" }, now);
    expect(lead!.current.completed).toBe(3);

    const boss = await getDashboard(await h.me("boss"), { range: "4w", scope: "team" }, now);
    expect(boss!.current.completed).toBe(1); // dev's team task only
    expect(boss!.timeByProject).toEqual([
      { label: "team", minutes: 90, restricted: false },
      { label: "Restricted work", minutes: 45, restricted: true },
    ]);
    // §2.3: restricted hours still count in the person's utilisation.
    expect(boss!.current.loggedMin).toBe(135);

    const self = await getDashboard(await h.me("dev"), { range: "4w", scope: "me" }, now);
    expect(self!.current.completed).toBe(2);
    expect(self!.timeByProject.every((t) => !t.restricted)).toBe(true);
  });

  it("closed days read the snapshot; a later change is recorded as a marked correction", async () => {
    const tomorrow = new Date(now.getTime() + DAY);
    const first = await snapshotOrg(prisma, { id: h.orgId, timezone: "UTC" }, tomorrow);
    expect(first.written).toBeGreaterThan(0);
    const again = await snapshotOrg(prisma, { id: h.orgId, timezone: "UTC" }, tomorrow);
    expect(again).toEqual({ closed: 0, written: 0, corrected: 0 });

    const before = await getDashboard(
      await h.me("lead"),
      { range: "4w", scope: "workspaces" },
      tomorrow,
    );
    expect(before!.corrections).toBe(0);
    const loggedBefore = before!.current.loggedMin;

    // Time logged late against a closed day.
    await logTime("dev", teamTask, new Date(`${today}T05:00:00Z`), 30);
    const later = await snapshotOrg(prisma, { id: h.orgId, timezone: "UTC" }, tomorrow);
    expect(later.corrected).toBe(2); // the task's logged minutes and the day's time
    const after = await getDashboard(
      await h.me("lead"),
      { range: "4w", scope: "workspaces" },
      tomorrow,
    );
    expect(after!.corrections).toBe(2);
    expect(after!.current.loggedMin).toBe(loggedBefore + 30);
    // The old fact is kept, marked as superseded.
    const facts = await prisma.kpiTaskFact.findMany({ where: { taskId: teamTask } });
    expect(facts).toHaveLength(2);
    expect(facts.filter((f) => f.supersededAt)).toHaveLength(1);
    expect(facts.find((f) => !f.supersededAt)!.supersedesId).toBe(
      facts.find((f) => f.supersededAt)!.id,
    );
  });
});

describe("dashboard cache", () => {
  it("is shared only by viewers whose scope covers exactly the same work", async () => {
    // Open work is always counted live, so a new open task shows unless the figures are cached.
    const open = (d: Awaited<ReturnType<typeof getDashboard>>) =>
      d!.status.reduce((n, x) => n + x.count, 0);
    const f = { range: "4w", priority: "LOW" };
    process.env.KPI_CACHE_SECONDS = "60";
    let cached = 0;
    try {
      const admin = await getDashboard(await h.me("admin"), f);
      cached = open(admin);
      await h.task("lead", "team", { priority: "LOW" });
      await h.task("lead", "secret", { priority: "LOW" });
      // Within the minute an Admin sees the cached figures, with their own list of scopes.
      const again = await getDashboard(await h.me("admin"), f);
      expect(again!.computedAt).toBe(admin!.computedAt);
      expect(open(again)).toBe(cached);
      expect(again!.scopes.map((x) => x.kind)).toEqual(["org", "me"]);
      // A Workspace Manager covers other workspaces, so they never get the Admin's entry.
      const lead = await getDashboard(await h.me("lead"), { ...f, scope: "workspaces" });
      expect(lead!.scopes.map((x) => x.kind)).toEqual(["workspaces", "me"]);
      expect(open(lead)).toBe(cached + 2);
    } finally {
      process.env.KPI_CACHE_SECONDS = "0";
    }
    // Uncached, the Admin sees the new team task but never the restricted one.
    expect(open(await getDashboard(await h.me("admin"), f))).toBe(cached + 1);
  });
});

describe("scorecards (§9)", () => {
  it("the person, their reporting manager, their workspace managers and Admins see it", async () => {
    expect(await getScorecard(await h.me("dev"), null)).not.toBeNull();
    expect(await getScorecard(await h.me("boss"), h.users.dev!)).not.toBeNull();
    expect(await getScorecard(await h.me("lead"), h.users.dev!)).not.toBeNull();
    expect(await getScorecard(await h.me("admin"), h.users.dev!)).not.toBeNull();
    expect(await getScorecard(await h.me("peer"), h.users.dev!)).toBeNull();
  });

  it("is hidden below the minimum sample", async () => {
    const v = await getScorecard(await h.me("dev"), null);
    expect(v!.months.at(-1)!.completed).toBeLessThan(5);
    expect(v!.months.at(-1)!.score.shown).toBe(false);
    await saveScorecardSettings(await h.me("admin"), {
      weights: { onTime: 1, accuracy: 1, throughput: 1, reopen: 1, responsiveness: 1 },
      minSample: 1,
    });
    const shown = await getScorecard(await h.me("dev"), null);
    expect(shown!.months.at(-1)!.score.shown).toBe(true);
  });

  it("managers add context notes the person can read; others can't write them", async () => {
    const month = new Date().toISOString().slice(0, 7);
    expect((await addScorecardNote(await h.me("dev"), h.users.dev!, month, "self")).ok).toBe(false);
    expect((await addScorecardNote(await h.me("peer"), h.users.dev!, month, "x")).ok).toBe(false);
    expect(
      (await addScorecardNote(await h.me("boss"), h.users.dev!, month, "On leave a week")).ok,
    ).toBe(true);
    const v = await getScorecard(await h.me("dev"), null);
    expect(v!.notes.map((n) => n.body)).toEqual(["On leave a week"]);
    expect(
      await prisma.auditLog.count({ where: { orgId: h.orgId, action: "scorecard.note" } }),
    ).toBe(1);
  });

  it("only Admins change the weights, and every change is audited", async () => {
    const r = await saveScorecardSettings(await h.me("lead"), {
      weights: { onTime: 5 },
      minSample: 5,
    });
    expect(r.ok).toBe(false);
    const bad = await saveScorecardSettings(await h.me("admin"), {
      weights: { onTime: 0, accuracy: 0, throughput: 0, reopen: 0, responsiveness: 0 },
      minSample: 5,
    });
    expect(bad.ok).toBe(false);
    expect(
      await prisma.auditLog.count({ where: { orgId: h.orgId, action: "org.scorecard" } }),
    ).toBe(1);
  });
});

describe("exports and scheduled reports (§9)", () => {
  it("runs in the background with the requester's access; owner-only, expiring, audited", async () => {
    const boss = await h.me("boss");
    const r = await requestExport(boss, "PDF", { kind: "dashboard", filters: { scope: "team" } });
    expect(r.ok).toBe(true);
    const id = (r as { id: string }).id;
    expect((await listExports(boss))[0]!.state).toBe("QUEUED");
    expect(await runExports(prisma)).toBeGreaterThanOrEqual(1);
    const job = await prisma.exportJob.findUniqueOrThrow({ where: { id } });
    expect(job.state).toBe("DONE");
    const file = Buffer.from(job.data!).toString("latin1");
    expect(file.startsWith("%PDF-1.4")).toBe(true);
    expect(file).toContain("Restricted work");
    expect(file).not.toContain("secret");

    expect((await downloadExport(await h.me("dev"), id)).status).toBe(404);
    expect((await downloadExport(boss, id)).status).toBe(200);
    expect((await downloadExport(boss, id, new Date(Date.now() + 8 * DAY))).status).toBe(410);
    const actions = await prisma.auditLog.findMany({
      where: { orgId: h.orgId, entityId: id },
      select: { action: true },
    });
    expect(actions.map((a) => a.action).sort()).toEqual(["report.download", "report.export"]);
  });

  it("CSV and XLSX exports build too; unknown formats and reports are refused", async () => {
    const lead = await h.me("lead");
    for (const f of ["CSV", "XLSX"]) {
      const r = await requestExport(lead, f, { kind: "scorecard", userId: h.users.dev });
      expect(r.ok).toBe(true);
    }
    await runExports(prisma);
    const jobs = await prisma.exportJob.findMany({ where: { userId: h.users.lead! } });
    expect(jobs.every((j) => j.state === "DONE")).toBe(true);
    const xlsxFile = Buffer.from(jobs.find((j) => j.format === "XLSX")!.data!);
    expect(xlsxFile.subarray(0, 2).toString()).toBe("PK");
    expect((await requestExport(lead, "DOCX", { kind: "dashboard" })).ok).toBe(false);
    expect((await requestExport(lead, "CSV", { kind: "nope" })).ok).toBe(false);
  });

  it("a scorecard the requester can't see fails the job instead of leaking it", async () => {
    const peer = await h.me("peer");
    const r = await requestExport(peer, "CSV", { kind: "scorecard", userId: h.users.dev });
    await runExports(prisma);
    const job = await prisma.exportJob.findUniqueOrThrow({
      where: { id: (r as { id: string }).id },
    });
    expect(job.state).toBe("FAILED");
    expect(job.data).toBeNull();
  });

  it("a due schedule queues an export and the owner gets a download link", async () => {
    const dev = await h.me("dev");
    const s = await createSchedule(dev, {
      name: "My week",
      format: "CSV",
      cadence: "WEEKLY",
      params: {
        kind: "dashboard",
        filters: { scope: "me", range: "custom", from: "2020-01-01", to: "2020-02-01" },
      },
    });
    expect(s.ok).toBe(true);
    const row = await prisma.reportSchedule.findUniqueOrThrow({
      where: { id: (s as { id: string }).id },
    });
    // Fixed dates are dropped: a schedule always reports on a period relative to its run.
    expect(row.params).toEqual({ kind: "dashboard", filters: { scope: "me", range: "4w" } });
    expect(row.nextRunAt.getUTCDay()).toBe(1);

    const due = new Date(row.nextRunAt.getTime() + 60_000);
    expect(await runReportSchedules(prisma, due)).toBe(1);
    expect(await runReportSchedules(prisma, due)).toBe(0);
    await runExports(prisma, due);
    const job = await prisma.exportJob.findFirstOrThrow({ where: { scheduleId: row.id } });
    expect(job.state).toBe("DONE");
    const outbox = await prisma.outbox.findMany({ where: { orgId: h.orgId, topic: "notify" } });
    const ready = outbox.filter((o) => (o.payload as { kind: string }).kind === "report_ready");
    expect(ready).toHaveLength(1);
    expect((ready[0]!.payload as { url: string }).url).toBe(`/api/exports/${job.id}`);
  });
});
