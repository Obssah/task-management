/** §1.4, §1.5, §2.1, §2.4 administration rules against the real database. */
import { randomUUID } from "node:crypto";
import { PrismaClient, type OrgRole } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import * as admin from "@/server/admin";
import { acceptInvitation, findOpenInvitation } from "@/server/invitations";
import { loadCurrentUser, type CurrentUser } from "@/server/session";

const prisma = new PrismaClient();
afterAll(() => prisma.$disconnect());

let orgId: string;
const u: Record<string, string> = {};
let ws: {
  pub: string;
  restricted: string;
  projectId: string;
  doneStatus: string;
  todoStatus: string;
};

async function me(key: string): Promise<CurrentUser> {
  const c = await loadCurrentUser(u[key]!);
  if (!c) throw new Error(key);
  return c;
}
const mk = async (key: string, orgRole: OrgRole, managerKey?: string) => {
  const x = await prisma.user.create({
    data: {
      orgId,
      email: `${key}-${randomUUID()}@admin.test`,
      name: key,
      orgRole,
      reportingManagerId: managerKey ? u[managerKey] : null,
    },
  });
  u[key] = x.id;
};

beforeEach(async () => {
  const org = await prisma.organization.create({
    data: { name: `admin-${randomUUID()}`, require2faRestricted: false },
  });
  orgId = org.id;
  await mk("sa", "SUPER_ADMIN");
  await mk("ad", "ADMIN", "sa");
  await mk("lead", "MEMBER", "ad");
  await mk("dev", "MEMBER", "lead");
  await mk("dev2", "MEMBER", "lead");
  const pub = await prisma.workspace.create({ data: { orgId, name: "Pub", visibility: "PUBLIC" } });
  const restricted = await prisma.workspace.create({
    data: { orgId, name: "Mgmt", visibility: "RESTRICTED" },
  });
  const todo = await prisma.status.create({
    data: { orgId, workspaceId: pub.id, name: "To do", category: "NOT_STARTED", position: 0 },
  });
  const done = await prisma.status.create({
    data: { orgId, workspaceId: pub.id, name: "Done", category: "DONE", position: 1 },
  });
  const project = await prisma.project.create({
    data: { orgId, workspaceId: pub.id, name: "P", key: "P" },
  });
  await prisma.workspaceMembership.createMany({
    data: [
      { orgId, workspaceId: pub.id, userId: u.lead!, role: "MANAGER" },
      { orgId, workspaceId: pub.id, userId: u.dev!, role: "MEMBER" },
      { orgId, workspaceId: restricted.id, userId: u.sa!, role: "MANAGER" },
    ],
  });
  ws = {
    pub: pub.id,
    restricted: restricted.id,
    projectId: project.id,
    doneStatus: done.id,
    todoStatus: todo.id,
  };
});

describe("deactivation §1.5", () => {
  it("revokes sessions, stops timers, flags open tasks, re-points reports, keeps history, audits", async () => {
    await prisma.session.create({
      data: { userId: u.lead!, token: randomUUID(), expiresAt: new Date(Date.now() + 86_400_000) },
    });
    const open = await prisma.task.create({
      data: {
        orgId,
        projectId: ws.projectId,
        number: 1,
        title: "open",
        statusId: ws.todoStatus,
        reporterId: u.ad!,
        accountableAssigneeId: u.lead!,
      },
    });
    const closed = await prisma.task.create({
      data: {
        orgId,
        projectId: ws.projectId,
        number: 2,
        title: "closed",
        statusId: ws.doneStatus,
        reporterId: u.ad!,
        accountableAssigneeId: u.lead!,
      },
    });
    await prisma.timeEntry.create({
      data: {
        orgId,
        userId: u.lead!,
        taskId: open.id,
        startedAt: new Date(Date.now() - 3_600_000),
        source: "TIMER",
        timezone: "UTC",
      },
    });

    expect(await admin.deactivateUser(await me("ad"), u.lead!)).toEqual({ ok: true });

    expect(await prisma.session.count({ where: { userId: u.lead! } })).toBe(0);
    expect(await prisma.timeEntry.count({ where: { userId: u.lead!, endedAt: null } })).toBe(0);
    expect(await prisma.timeEntry.count({ where: { userId: u.lead! } })).toBe(1); // history kept
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: open.id } })).needsReassignment,
    ).toBe(true);
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: closed.id } })).needsReassignment,
    ).toBe(false);
    const reports = await prisma.user.findMany({ where: { id: { in: [u.dev!, u.dev2!] } } });
    expect(reports.every((r) => r.reportingManagerId === u.ad)).toBe(true);
    expect(await loadCurrentUser(u.lead!)).toBeNull();
    const entry = await prisma.auditLog.findFirst({
      where: { orgId, action: "user.deactivate", entityId: u.lead! },
    });
    expect(entry?.changes).toMatchObject({
      sessionsRevoked: 1,
      timersStopped: 1,
      tasksFlagged: 1,
      reportsRepointed: 2,
    });
  });

  it("protects the last Super Admin and refuses self-deactivation", async () => {
    expect(await admin.deactivateUser(await me("sa"), u.sa!)).toMatchObject({ ok: false });
    expect(await admin.changeRole(await me("sa"), u.sa!, "ADMIN")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/at least one Super Admin/),
    });
    await mk("sa2", "SUPER_ADMIN");
    expect(await admin.changeRole(await me("sa2"), u.sa!, "ADMIN")).toEqual({ ok: true });
    expect(await admin.deactivateUser(await me("ad"), u.sa2!)).toMatchObject({ ok: false }); // Admins can't touch Super Admins
  });

  it("Admins cannot appoint Admins; Super Admins can", async () => {
    expect(await admin.changeRole(await me("ad"), u.dev!, "ADMIN")).toMatchObject({ ok: false });
    expect(await admin.changeRole(await me("sa"), u.dev!, "ADMIN")).toEqual({ ok: true });
  });

  it("reporting line refuses loops", async () => {
    // lead manages dev. Making dev the manager of lead would loop.
    expect(await admin.setManager(await me("ad"), u.lead!, u.dev!)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/loop/),
    });
    expect(await admin.setManager(await me("ad"), u.dev!, u.ad!)).toEqual({ ok: true });
  });
});

describe("invitations §1.4", () => {
  it("invite → accept creates the account with the invited role and manager; the link works once", async () => {
    const email = `new-${randomUUID()}@admin.test`;
    const r = await admin.inviteUser(
      await me("ad"),
      { email, name: "New Person", orgRole: "MEMBER", reportingManagerId: u.lead! },
      "http://app",
    );
    expect(r.ok).toBe(true);
    const token = r.ok ? r.link.split("/invite/")[1]! : "";
    expect(await findOpenInvitation(token)).not.toBeNull();
    expect(await acceptInvitation(token, "New Person", "short")).toMatchObject({
      error: expect.stringMatching(/12 characters/),
    });
    expect(await acceptInvitation(token, "New Person", "a perfectly long password")).toEqual({
      email,
    });
    const created = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(created).toMatchObject({
      orgId,
      orgRole: "MEMBER",
      reportingManagerId: u.lead,
      emailVerified: true,
    });
    expect(await acceptInvitation(token, "Again", "a perfectly long password")).toMatchObject({
      error: expect.any(String),
    });
  });

  it("Admins can't invite Admins; domain allow-list applies; existing accounts are refused", async () => {
    expect(
      await admin.inviteUser(
        await me("ad"),
        {
          email: `x-${randomUUID()}@admin.test`,
          name: "X",
          orgRole: "ADMIN",
          reportingManagerId: null,
        },
        "http://app",
      ),
    ).toMatchObject({ ok: false });
    await prisma.organization.update({
      where: { id: orgId },
      data: { allowedEmailDomains: ["company.com"] },
    });
    expect(
      await admin.inviteUser(
        await me("sa"),
        { email: "someone@gmail.com", name: "X", orgRole: "MEMBER", reportingManagerId: null },
        "http://app",
      ),
    ).toMatchObject({ ok: false, error: expect.stringContaining("company.com") });
    await prisma.organization.update({ where: { id: orgId }, data: { allowedEmailDomains: [] } });
    const existing = await prisma.user.findUniqueOrThrow({ where: { id: u.dev! } });
    expect(
      await admin.inviteUser(
        await me("sa"),
        { email: existing.email, name: "X", orgRole: "MEMBER", reportingManagerId: null },
        "http://app",
      ),
    ).toMatchObject({ ok: false });
  });
});

describe("workspace membership §2.1 / §2.4", () => {
  it("only the Super Admin manages restricted membership", async () => {
    expect(await admin.addMember(await me("ad"), ws.restricted, u.dev!, "MEMBER")).toMatchObject({
      ok: false,
    });
    expect(await admin.addMember(await me("sa"), ws.restricted, u.dev!, "MEMBER")).toEqual({
      ok: true,
    });
    expect(await admin.createWorkspace(await me("ad"), "Secret", "RESTRICTED")).toMatchObject({
      ok: false,
    });
  });

  it("workspace managers manage their own workspace; plain members cannot", async () => {
    expect(await admin.addMember(await me("lead"), ws.pub, u.dev2!, "VIEWER")).toEqual({
      ok: true,
    });
    expect(await admin.addMember(await me("dev"), ws.pub, u.ad!, "MEMBER")).toMatchObject({
      ok: false,
    });
  });

  it("removal unassigns, flags for reassignment, stops timers; last manager is kept", async () => {
    const t = await prisma.task.create({
      data: {
        orgId,
        projectId: ws.projectId,
        number: 9,
        title: "t",
        statusId: ws.todoStatus,
        reporterId: u.lead!,
        accountableAssigneeId: u.dev!,
        assignees: { create: [{ orgId, userId: u.dev! }] },
      },
    });
    await prisma.timeEntry.create({
      data: {
        orgId,
        userId: u.dev!,
        taskId: t.id,
        startedAt: new Date(Date.now() - 60_000),
        source: "TIMER",
        timezone: "UTC",
      },
    });
    expect(await admin.removeMember(await me("lead"), ws.pub, u.dev!)).toEqual({ ok: true });
    const after = await prisma.task.findUniqueOrThrow({
      where: { id: t.id },
      include: { assignees: true },
    });
    expect(after.assignees).toHaveLength(0);
    expect(after.accountableAssigneeId).toBeNull();
    expect(after.needsReassignment).toBe(true);
    expect(await prisma.timeEntry.count({ where: { userId: u.dev!, endedAt: null } })).toBe(0);
    expect(await admin.removeMember(await me("ad"), ws.pub, u.lead!)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/at least one manager/),
    });
  });
});
