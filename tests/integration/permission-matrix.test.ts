/**
 * Phase 1 exit criterion: the permission matrix for every org role × workspace visibility ×
 * workspace role (including non-member), checked three ways that must agree:
 *   1. the expected answer, written from SPEC.md §1.2 and §2.1 (independent of the code),
 *   2. the policy function can(),
 *   3. the database filters used by every page and query (workspaceWhere / projectWhere / taskWhere),
 *      and the real page queries (getProject / getTask / getNav).
 */
import { randomUUID } from "node:crypto";
import type { OrgRole, WorkspaceRole, WorkspaceVisibility } from "@prisma/client";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { can, type TaskResource, type WorkspaceResource } from "@/lib/auth/policy";
import { projectWhere, taskWhere, workspaceWhere } from "@/server/access";
import { getNav, getProject, getTask, searchTasks } from "@/server/queries";
import { loadCurrentUser, type CurrentUser } from "@/server/session";

const prisma = new PrismaClient();
const VISIBILITIES: WorkspaceVisibility[] = ["PUBLIC", "PRIVATE", "RESTRICTED"];
const ORG_ROLES: Exclude<OrgRole, "GUEST">[] = ["SUPER_ADMIN", "ADMIN", "MEMBER"];
const WS_ROLES: Array<WorkspaceRole | null> = [null, "MANAGER", "MEMBER", "VIEWER"];

/** The spec, as a table. Can this person see tasks in a workspace of this visibility? */
function expectedSees(
  orgRole: OrgRole,
  visibility: WorkspaceVisibility,
  wsRole: WorkspaceRole | null,
  guestInvited = false,
): boolean {
  if (orgRole === "GUEST") return guestInvited && visibility !== "RESTRICTED"; // §1.2: invited projects only, never restricted
  if (wsRole) return true; // members always see their workspace
  if (visibility === "PUBLIC") return true; // §2.1: every Member can find and open
  if (visibility === "PRIVATE") return orgRole === "ADMIN" || orgRole === "SUPER_ADMIN"; // Admins manage non-restricted workspaces
  return false; // RESTRICTED: membership is the only way in, for everyone (§2.1, Part B decision 1)
}

/** Can this person edit tasks there? Viewers and non-member admins of restricted cannot. */
function expectedEdits(
  orgRole: OrgRole,
  visibility: WorkspaceVisibility,
  wsRole: WorkspaceRole | null,
): boolean {
  if (orgRole === "GUEST") return false;
  if (wsRole === "MANAGER" || wsRole === "MEMBER") return true;
  if (wsRole === "VIEWER")
    return orgRole === "ADMIN" || orgRole === "SUPER_ADMIN" ? visibility !== "RESTRICTED" : false;
  return (orgRole === "ADMIN" || orgRole === "SUPER_ADMIN") && visibility !== "RESTRICTED";
}

interface Fixture {
  orgId: string;
  ws: Record<WorkspaceVisibility, { id: string; projectId: string; taskId: string }>;
  users: Array<{
    id: string;
    orgRole: OrgRole;
    wsRole: WorkspaceRole | null;
    label: string;
    guestInvited?: boolean;
  }>;
  deactivatedId: string;
  otherOrgUserId: string;
}
let fx: Fixture;

async function makeOrg(name: string) {
  return prisma.organization.create({ data: { name, require2faRestricted: false } });
}

beforeAll(async () => {
  const org = await makeOrg(`matrix-${randomUUID()}`);
  const mkUser = (orgRole: OrgRole, label: string, orgId = org.id) =>
    prisma.user.create({
      data: { orgId, email: `${label}-${randomUUID()}@matrix.test`, name: label, orgRole },
    });
  const reporter = await mkUser("MEMBER", "reporter");
  const ws = {} as Fixture["ws"];
  for (const visibility of VISIBILITIES) {
    const w = await prisma.workspace.create({
      data: { orgId: org.id, name: visibility, visibility },
    });
    const st = await prisma.status.create({
      data: {
        orgId: org.id,
        workspaceId: w.id,
        name: "To do",
        category: "NOT_STARTED",
        position: 0,
      },
    });
    const p = await prisma.project.create({
      data: {
        orgId: org.id,
        workspaceId: w.id,
        name: `P-${visibility}`,
        key: visibility.slice(0, 3),
      },
    });
    const t = await prisma.task.create({
      data: {
        orgId: org.id,
        projectId: p.id,
        number: 1,
        title: `matrix task ${visibility}`,
        statusId: st.id,
        reporterId: reporter.id,
      },
    });
    ws[visibility] = { id: w.id, projectId: p.id, taskId: t.id };
  }
  const users: Fixture["users"] = [];
  for (const orgRole of ORG_ROLES) {
    for (const wsRole of WS_ROLES) {
      const label = `${orgRole}-${wsRole ?? "none"}`;
      const u = await mkUser(orgRole, label);
      if (wsRole) {
        await prisma.workspaceMembership.createMany({
          data: VISIBILITIES.map((v) => ({
            orgId: org.id,
            workspaceId: ws[v].id,
            userId: u.id,
            role: wsRole,
          })),
        });
      }
      users.push({ id: u.id, orgRole, wsRole, label });
    }
  }
  // Guests: one invited to the project in every workspace (restricted must still be denied), one invited to none.
  const guest = await mkUser("GUEST", "guest-invited");
  await prisma.projectGuest.createMany({
    data: VISIBILITIES.map((v) => ({
      orgId: org.id,
      projectId: ws[v].projectId,
      userId: guest.id,
    })),
  });
  users.push({
    id: guest.id,
    orgRole: "GUEST",
    wsRole: null,
    label: "GUEST-invited",
    guestInvited: true,
  });
  const guest2 = await mkUser("GUEST", "guest-none");
  users.push({ id: guest2.id, orgRole: "GUEST", wsRole: null, label: "GUEST-none" });

  const deactivated = await mkUser("SUPER_ADMIN", "deactivated");
  await prisma.workspaceMembership.createMany({
    data: VISIBILITIES.map((v) => ({
      orgId: org.id,
      workspaceId: ws[v].id,
      userId: deactivated.id,
      role: "MANAGER" as const,
    })),
  });
  await prisma.user.update({ where: { id: deactivated.id }, data: { deactivatedAt: new Date() } });

  const otherOrg = await makeOrg(`matrix-other-${randomUUID()}`);
  const outsider = await mkUser("SUPER_ADMIN", "outsider", otherOrg.id);
  fx = { orgId: org.id, ws, users, deactivatedId: deactivated.id, otherOrgUserId: outsider.id };
});

afterAll(() => prisma.$disconnect());

async function current(id: string): Promise<CurrentUser> {
  const u = await loadCurrentUser(id);
  if (!u) throw new Error(`no user ${id}`);
  return u;
}

describe("permission matrix (§1.2, §2.1)", () => {
  it("covers every org role × workspace role × visibility", () => {
    expect(fx.users.length).toBe(ORG_ROLES.length * WS_ROLES.length + 2);
  });

  for (const orgRole of [...ORG_ROLES, "GUEST" as const]) {
    describe(orgRole, () => {
      it("view and edit agree across expected table, can(), DB filters and page queries", async () => {
        const rows = fx.users.filter((u) => u.orgRole === orgRole);
        const mismatches: string[] = [];
        for (const u of rows) {
          const me = await current(u.id);
          const nav = await getNav(me);
          const navProjects = new Set([
            ...nav.workspaces.flatMap((w) => w.projects.map((p) => p.id)),
            ...nav.shared.map((p) => p.id),
          ]);
          for (const visibility of VISIBILITIES) {
            const { id: wsId, projectId, taskId } = fx.ws[visibility];
            const expected = expectedSees(u.orgRole, visibility, u.wsRole, u.guestInvited);
            const wsRes: WorkspaceResource = {
              kind: "workspace",
              id: wsId,
              orgId: fx.orgId,
              visibility,
            };
            const taskRes: TaskResource = {
              kind: "task",
              orgId: fx.orgId,
              workspace: wsRes,
              projectId,
              assigneeIds: [],
            };
            const results = {
              "can(task.view)": can(me.actor, "task.view", taskRes),
              taskWhere:
                (await prisma.task.count({ where: { id: taskId, ...taskWhere(me.actor) } })) === 1,
              projectWhere:
                (await prisma.project.count({
                  where: { id: projectId, ...projectWhere(me.actor) },
                })) === 1,
              getProject: (await getProject(me, projectId)) !== null,
              getTask: (await getTask(me, taskId)) !== null,
              search: (await searchTasks(me, `matrix task ${visibility}`)).some(
                (t) => t.id === taskId,
              ),
              nav: navProjects.has(projectId),
            };
            for (const [name, got] of Object.entries(results)) {
              if (got !== expected)
                mismatches.push(
                  `${u.label} ${visibility} ${name}: got ${got}, expected ${expected}`,
                );
            }
            // Workspaces themselves are never listed to guests.
            const wsVisible =
              (await prisma.workspace.count({
                where: { id: wsId, ...workspaceWhere(me.actor) },
              })) === 1;
            const wsExpected = u.orgRole !== "GUEST" && expected;
            if (wsVisible !== wsExpected)
              mismatches.push(
                `${u.label} ${visibility} workspaceWhere: got ${wsVisible}, expected ${wsExpected}`,
              );
            if (can(me.actor, "workspace.view", wsRes) !== wsExpected)
              mismatches.push(`${u.label} ${visibility} can(workspace.view) disagrees`);
            const edits = can(me.actor, "task.edit", taskRes);
            const editsExpected = expectedEdits(u.orgRole, visibility, u.wsRole);
            if (edits !== editsExpected)
              mismatches.push(
                `${u.label} ${visibility} can(task.edit): got ${edits}, expected ${editsExpected}`,
              );
          }
        }
        expect(mismatches).toEqual([]);
      });
    });
  }

  it("restricted membership is managed only by the Super Admin", async () => {
    for (const u of fx.users) {
      const me = await current(u.id);
      const res: WorkspaceResource = {
        kind: "workspace",
        id: fx.ws.RESTRICTED.id,
        orgId: fx.orgId,
        visibility: "RESTRICTED",
      };
      expect(can(me.actor, "workspace.manageMembers", res), u.label).toBe(
        u.orgRole === "SUPER_ADMIN",
      );
    }
  });

  it("deactivated users have no session user at all", async () => {
    expect(await loadCurrentUser(fx.deactivatedId)).toBeNull();
  });

  it("users of another organisation see nothing, even as Super Admin", async () => {
    const outsider = await current(fx.otherOrgUserId);
    for (const v of VISIBILITIES) {
      expect(await getProject(outsider, fx.ws[v].projectId)).toBeNull();
      expect(await getTask(outsider, fx.ws[v].taskId)).toBeNull();
    }
    expect((await getNav(outsider)).workspaces.map((w) => w.id)).not.toContain(fx.ws.PUBLIC.id);
  });

  it("malformed ids behave exactly like missing ones", async () => {
    const sa = await current(
      fx.users.find((u) => u.orgRole === "SUPER_ADMIN" && u.wsRole === "MANAGER")!.id,
    );
    expect(await getProject(sa, "not-a-uuid")).toBeNull();
    expect(await getTask(sa, "'; DROP TABLE tasks; --")).toBeNull();
    expect(await getTask(sa, randomUUID())).toBeNull();
  });
});
