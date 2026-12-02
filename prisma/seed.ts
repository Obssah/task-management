/**
 * Demo seed (SPEC.md Deliverables): a user for every org role and workspace role, a reporting
 * line three levels deep, a restricted workspace the Admin is NOT a member of, and the same
 * people, projects and tasks as the approved phase-0 designs.
 *
 *   pnpm db:seed            idempotent: does nothing if the demo org exists
 *   pnpm db:seed --reset    deletes the demo org's data and seeds again (dev/CI only)
 *
 * All demo users share the password in DEMO_PASSWORD. Refuses to run in production.
 */
import { PrismaClient, type Priority } from "@prisma/client";
import { hashPassword } from "../src/server/passwords";
import { createDefaultWorkflow } from "../src/server/workflow";

export const DEMO_ORG_ID = "00000000-0000-4000-8000-000000000001";
export const DEMO_PASSWORD = "demo-password-123";

const prisma = new PrismaClient();

const USERS = [
  {
    key: "hanna",
    email: "superadmin@demo.test",
    name: "Hanna Girma",
    role: "SUPER_ADMIN",
    manager: null,
  },
  { key: "abebe", email: "admin@demo.test", name: "Abebe Kebede", role: "ADMIN", manager: "hanna" },
  {
    key: "sara",
    email: "manager@demo.test",
    name: "Sara Tesfaye",
    role: "MEMBER",
    manager: "abebe",
  },
  {
    key: "daniel",
    email: "member@demo.test",
    name: "Daniel Haile",
    role: "MEMBER",
    manager: "sara",
  },
  {
    key: "yonas",
    email: "viewer@demo.test",
    name: "Yonas Bekele",
    role: "MEMBER",
    manager: "sara",
  },
  {
    key: "guest",
    email: "guest@demo.test",
    name: "Guest Contractor",
    role: "GUEST",
    manager: null,
  },
] as const;
type UserKey = (typeof USERS)[number]["key"];

const WORKSPACES = [
  {
    name: "Product",
    visibility: "PUBLIC",
    members: { sara: "MANAGER", abebe: "MEMBER", daniel: "MEMBER", yonas: "VIEWER" },
    projects: [
      { name: "Web app", key: "WEB" },
      { name: "Mobile", key: "MOB" },
    ],
  },
  {
    name: "Operations",
    visibility: "PRIVATE",
    members: { abebe: "MANAGER", daniel: "MEMBER" },
    projects: [{ name: "Onboarding", key: "ONB" }],
  },
  // The Admin (abebe) is deliberately not a member: Admins see nothing here (§2.1).
  {
    name: "Management",
    visibility: "RESTRICTED",
    members: { hanna: "MANAGER", sara: "MEMBER" },
    projects: [{ name: "Board meeting prep", key: "BRD" }],
  },
] as const;

interface SeedTask {
  project: string;
  number: number;
  title: string;
  status: string;
  priority: Priority;
  assignees: UserKey[];
  reporter: UserKey;
  due: string | null;
  estimateMin: number | null;
  loggedMin: number;
}

const TASKS: SeedTask[] = [
  {
    project: "WEB",
    number: 101,
    title: "Design the task detail side panel",
    status: "In progress",
    priority: "HIGH",
    assignees: ["abebe", "sara"],
    reporter: "hanna",
    due: "2026-12-04",
    estimateMin: 480,
    loggedMin: 310,
  },
  {
    project: "WEB",
    number: 102,
    title: "Board view drag and drop between columns",
    status: "To do",
    priority: "MEDIUM",
    assignees: ["daniel"],
    reporter: "abebe",
    due: "2026-12-09",
    estimateMin: 360,
    loggedMin: 0,
  },
  {
    project: "WEB",
    number: 103,
    title: "Command palette search under 300 ms",
    status: "In review",
    priority: "HIGH",
    assignees: ["sara"],
    reporter: "abebe",
    due: "2026-12-03",
    estimateMin: 240,
    loggedMin: 265,
  },
  {
    project: "WEB",
    number: 104,
    title: "Mini-timer bar in the top bar",
    status: "Done",
    priority: "MEDIUM",
    assignees: ["abebe"],
    reporter: "hanna",
    due: "2026-11-28",
    estimateMin: 180,
    loggedMin: 150,
  },
  {
    project: "WEB",
    number: 105,
    title: "Restricted workspace 404 parity test",
    status: "Blocked",
    priority: "URGENT",
    assignees: ["yonas"],
    reporter: "hanna",
    due: "2026-12-01",
    estimateMin: 120,
    loggedMin: 45,
  },
  {
    project: "WEB",
    number: 106,
    title: "Undo toast for reversible actions",
    status: "On hold",
    priority: "LOW",
    assignees: ["sara"],
    reporter: "abebe",
    due: "2026-12-15",
    estimateMin: 90,
    loggedMin: 20,
  },
  {
    project: "WEB",
    number: 107,
    title: "Empty, error and no-access states for every screen",
    status: "Cancelled",
    priority: "LOW",
    assignees: ["daniel"],
    reporter: "abebe",
    due: null,
    estimateMin: 120,
    loggedMin: 0,
  },
  {
    project: "MOB",
    number: 21,
    title: "Install prompt for the PWA on iOS",
    status: "Backlog",
    priority: "LOW",
    assignees: ["daniel"],
    reporter: "abebe",
    due: null,
    estimateMin: null,
    loggedMin: 0,
  },
  {
    project: "MOB",
    number: 22,
    title: "Swipeable board columns on phones",
    status: "In progress",
    priority: "MEDIUM",
    assignees: ["abebe"],
    reporter: "sara",
    due: "2026-12-12",
    estimateMin: 300,
    loggedMin: 90,
  },
  {
    project: "ONB",
    number: 7,
    title: "Prepare laptop and accounts for new hires",
    status: "To do",
    priority: "HIGH",
    assignees: ["abebe"],
    reporter: "hanna",
    due: "2026-12-02",
    estimateMin: 60,
    loggedMin: 0,
  },
  {
    project: "BRD",
    number: 1,
    title: "Q4 board pack: financial summary",
    status: "In progress",
    priority: "URGENT",
    assignees: ["sara"],
    reporter: "hanna",
    due: "2026-12-10",
    estimateMin: 600,
    loggedMin: 150,
  },
];

async function reset() {
  const org = DEMO_ORG_ID;
  // Children first. The audit log is append-only and the demo org writes none during seeding.
  await prisma.timeEntry.deleteMany({ where: { orgId: org } });
  await prisma.taskAssignee.deleteMany({ where: { orgId: org } });
  await prisma.favorite.deleteMany({ where: { orgId: org } });
  await prisma.recentTask.deleteMany({ where: { orgId: org } });
  await prisma.savedView.deleteMany({ where: { orgId: org } });
  // Subtasks can nest several levels: unlink parents, then delete (labels, checklist,
  // dependencies, relations and field values cascade).
  await prisma.task.updateMany({ where: { orgId: org }, data: { parentId: null } });
  await prisma.task.deleteMany({ where: { orgId: org } });
  await prisma.projectGuest.deleteMany({ where: { orgId: org } });
  await prisma.project.deleteMany({ where: { orgId: org } });
  await prisma.statusMove.deleteMany({ where: { orgId: org } });
  await prisma.status.deleteMany({ where: { orgId: org } });
  await prisma.label.deleteMany({ where: { orgId: org } });
  await prisma.customField.deleteMany({ where: { orgId: org } });
  await prisma.template.deleteMany({ where: { orgId: org } });
  await prisma.workspaceMembership.deleteMany({ where: { orgId: org } });
  await prisma.workspace.deleteMany({ where: { orgId: org } });
  await prisma.invitation.deleteMany({ where: { orgId: org } });
  const users = await prisma.user.findMany({
    where: { orgId: org },
    select: { id: true, email: true },
  });
  await prisma.loginAttempt.deleteMany({ where: { email: { in: users.map((u) => u.email) } } });
  await prisma.user.updateMany({ where: { orgId: org }, data: { reportingManagerId: null } });
  await prisma.user.deleteMany({ where: { orgId: org } }); // sessions, accounts, 2FA cascade
  await prisma.organization.deleteMany({ where: { id: org } });
}

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") {
    throw new Error("Refusing to seed demo users in production.");
  }
  if (process.argv.includes("--reset")) await reset();
  if (await prisma.organization.findUnique({ where: { id: DEMO_ORG_ID } })) {
    console.log("Seed already applied");
    return;
  }

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  await prisma.$transaction(
    async (tx) => {
      await tx.organization.create({
        data: {
          id: DEMO_ORG_ID,
          name: "Demo Company",
          timezone: "Africa/Addis_Ababa",
          require2faRestricted: false,
        },
      });

      const ids = {} as Record<UserKey, string>;
      for (const u of USERS) {
        const user = await tx.user.create({
          data: {
            orgId: DEMO_ORG_ID,
            email: u.email,
            name: u.name,
            emailVerified: true,
            orgRole: u.role,
            reportingManagerId: u.manager ? ids[u.manager] : null,
            timezone: "Africa/Addis_Ababa",
          },
        });
        ids[u.key] = user.id;
        await tx.account.create({
          data: {
            userId: user.id,
            accountId: user.id,
            providerId: "credential",
            password: passwordHash,
          },
        });
      }

      const projectIds: Record<
        string,
        { id: string; workspaceId: string; statuses: Record<string, string> }
      > = {};
      for (const w of WORKSPACES) {
        const ws = await tx.workspace.create({
          data: {
            orgId: DEMO_ORG_ID,
            name: w.name,
            visibility: w.visibility,
            timezone: "Africa/Addis_Ababa",
          },
        });
        const statuses = await createDefaultWorkflow(tx, DEMO_ORG_ID, ws.id);
        await tx.workspaceMembership.createMany({
          data: Object.entries(w.members).map(([k, role]) => ({
            orgId: DEMO_ORG_ID,
            workspaceId: ws.id,
            userId: ids[k as UserKey],
            role,
          })),
        });
        for (const p of w.projects) {
          const project = await tx.project.create({
            data: { orgId: DEMO_ORG_ID, workspaceId: ws.id, name: p.name, key: p.key },
          });
          projectIds[p.key] = { id: project.id, workspaceId: ws.id, statuses };
        }
      }
      // The Guest is invited to the Mobile project only.
      await tx.projectGuest.create({
        data: { orgId: DEMO_ORG_ID, projectId: projectIds.MOB!.id, userId: ids.guest },
      });

      for (const t of TASKS) {
        const p = projectIds[t.project]!;
        const task = await tx.task.create({
          data: {
            orgId: DEMO_ORG_ID,
            projectId: p.id,
            number: t.number,
            title: t.title,
            statusId: p.statuses[t.status]!,
            priority: t.priority,
            reporterId: ids[t.reporter],
            accountableAssigneeId: ids[t.assignees[0]!],
            dueAt: t.due ? new Date(`${t.due}T20:59:59.999Z`) : null,
            estimateBaselineMin: t.estimateMin,
            estimateCurrentMin: t.estimateMin,
            assignees: { create: t.assignees.map((a) => ({ orgId: DEMO_ORG_ID, userId: ids[a] })) },
          },
        });
        if (t.loggedMin > 0) {
          const end = new Date("2026-12-01T12:00:00Z");
          await tx.timeEntry.create({
            data: {
              orgId: DEMO_ORG_ID,
              userId: ids[t.assignees[0]!],
              taskId: task.id,
              startedAt: new Date(end.getTime() - t.loggedMin * 60_000),
              endedAt: end,
              source: "MANUAL",
              timezone: "Africa/Addis_Ababa",
            },
          });
        }
      }
      for (const [key, p] of Object.entries(projectIds)) {
        const max = Math.max(0, ...TASKS.filter((t) => t.project === key).map((t) => t.number));
        await tx.project.update({ where: { id: p.id }, data: { nextNumber: max + 1 } });
      }
    },
    { timeout: 30_000 },
  );
  console.log(`Seed applied. Demo users sign in with password "${DEMO_PASSWORD}".`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
