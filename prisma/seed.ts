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
import { randomBytes } from "node:crypto";
import { PrismaClient, type Prisma, type Priority } from "@prisma/client";
import { hashPassword } from "../src/server/passwords";
import { snapshotOrg } from "../src/server/kpi/facts";
import { createDefaultWorkflow } from "../src/server/workflow";
import { seedHistory } from "./seed-history";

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
  // Phase 8 integrations (deliveries, runs and idempotency keys cascade).
  await prisma.importJob.deleteMany({ where: { orgId: org } });
  await prisma.calendarFeed.deleteMany({ where: { orgId: org } });
  await prisma.automation.deleteMany({ where: { orgId: org } });
  await prisma.webhook.deleteMany({ where: { orgId: org } });
  await prisma.apiToken.deleteMany({ where: { orgId: org } });
  await prisma.featureFlag.deleteMany({ where: { orgId: org } });
  // Phase 7 reports. Status history is append-only and keyed by task id, so the old rows stay
  // behind, unreachable once their tasks are gone.
  await prisma.kpiTaskFact.deleteMany({ where: { orgId: org } });
  await prisma.kpiTimeFact.deleteMany({ where: { orgId: org } });
  await prisma.kpiSnapshotDay.deleteMany({ where: { orgId: org } });
  await prisma.exportJob.deleteMany({ where: { orgId: org } });
  await prisma.reportSchedule.deleteMany({ where: { orgId: org } });
  await prisma.scorecardNote.deleteMany({ where: { orgId: org } });
  await prisma.followUpRequest.deleteMany({ where: { orgId: org } });
  // Phase 6 telemetry.
  await prisma.taskView.deleteMany({ where: { orgId: org } });
  await prisma.userActivity.deleteMany({ where: { orgId: org } });
  await prisma.taskActivity.deleteMany({ where: { orgId: org } });
  await prisma.descriptionRevision.deleteMany({ where: { orgId: org } });
  await prisma.leave.deleteMany({ where: { orgId: org } });
  // Attendance (§15). Punches are append-only, so old days stay behind, unreachable once their
  // people are gone; everything else goes. Entrance screens cascade with their office.
  await prisma.attendancePhoto.deleteMany({ where: { orgId: org } });
  await prisma.attendanceDevice.deleteMany({ where: { orgId: org } });
  await prisma.attendanceCorrection.deleteMany({ where: { orgId: org } });
  await prisma.fieldPermit.deleteMany({ where: { orgId: org } });
  await prisma.office.deleteMany({ where: { orgId: org } });
  // Time tracking (phase 5).
  await prisma.timer.deleteMany({ where: { orgId: org } });
  await prisma.estimateChange.deleteMany({ where: { orgId: org } });
  await prisma.timesheet.deleteMany({ where: { orgId: org } });
  await prisma.holiday.deleteMany({ where: { orgId: org } });
  // Collaboration (phase 4): no foreign keys to users, so cleared by organization.
  await prisma.notification.deleteMany({ where: { orgId: org } });
  await prisma.notificationSettings.deleteMany({ where: { orgId: org } });
  await prisma.orgNotificationDefault.deleteMany({ where: { orgId: org } });
  await prisma.pushSubscription.deleteMany({ where: { orgId: org } });
  await prisma.approval.deleteMany({ where: { orgId: org } });
  await prisma.followUp.deleteMany({ where: { orgId: org } });
  await prisma.comment.updateMany({ where: { orgId: org }, data: { parentId: null } });
  await prisma.comment.deleteMany({ where: { orgId: org } });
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

      const taskIds: Record<string, string> = {};
      const cursor: Partial<Record<UserKey, Date>> = {};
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
        taskIds[`${t.project}-${t.number}`] = task.id;
        if (t.loggedMin > 0) {
          // Back to back per person from Tuesday 1 December, 09:00 Addis Ababa, within
          // working hours: time entries for one person may never overlap (§5.6).
          const who = t.assignees[0]!;
          let start = cursor[who] ?? new Date("2026-12-01T06:00:00Z");
          if (start.getUTCHours() >= 13) start = new Date(start.getTime() + 16 * 3_600_000);
          const end = new Date(start.getTime() + t.loggedMin * 60_000);
          cursor[who] = new Date(end.getTime() + 30 * 60_000);
          await tx.timeEntry.create({
            data: {
              orgId: DEMO_ORG_ID,
              userId: ids[who],
              taskId: task.id,
              startedAt: start,
              endedAt: end,
              source: "TIMER",
              timezone: "Africa/Addis_Ababa",
            },
          });
        }
      }
      await seedCollaboration(tx, ids, taskIds, (k) => projectIds[k]!.workspaceId);
      // §5.1 precedence example for "Who is tracked": the org default is on, Operations is
      // off, Hanna has turned it off for herself and Yonas on.
      await tx.workspace.update({
        where: { id: projectIds.ONB!.workspaceId },
        data: { tracking: "OFF" },
      });
      await tx.workspace.update({
        where: { id: projectIds.WEB!.workspaceId },
        data: { manualLockDays: 14 },
      });
      await tx.user.update({ where: { id: ids.hanna }, data: { tracking: "OFF" } });
      await tx.user.update({ where: { id: ids.yonas }, data: { tracking: "ON" } });
      await tx.holiday.createMany({
        data: [
          { orgId: DEMO_ORG_ID, date: "2027-01-07", name: "Genna" },
          { orgId: DEMO_ORG_ID, date: "2027-01-19", name: "Timket" },
        ],
      });
      // Phase 8: Release 2 features on for the demo organisation (an environment still has to
      // offer them through FEATURE_FLAGS).
      await tx.featureFlag.createMany({
        data: ["api", "webhooks", "automations", "chat", "calendar", "imports", "attendance"].map(
          (key) => ({
            orgId: DEMO_ORG_ID,
            key,
            enabled: true,
            updatedById: ids.abebe,
          }),
        ),
      });
      // §15: one office to punch at. People register their own phones.
      await tx.office.create({
        data: {
          orgId: DEMO_ORG_ID,
          name: "Head office",
          latitude: 9.0108,
          longitude: 38.7613,
          radiusM: 100,
          timezone: "Africa/Addis_Ababa",
          qrSecret: randomBytes(32).toString("base64url"),
        },
      });
      await seedActivity(tx, ids, taskIds);
      // §9: sixteen weeks of finished work for the dashboard and scorecards.
      const history = await seedHistory(
        tx,
        DEMO_ORG_ID,
        ids,
        [
          { key: "WEB", people: ["sara", "daniel", "abebe"] },
          { key: "MOB", people: ["sara", "daniel"] },
          { key: "ONB", people: ["abebe", "daniel"] },
          { key: "BRD", people: ["hanna", "sara"] },
        ].map((p) => ({ ...p, ...projectIds[p.key]!, people: p.people as never })),
      );
      await tx.scorecardNote.create({
        data: {
          orgId: DEMO_ORG_ID,
          subjectId: ids.daniel,
          authorId: ids.sara,
          period: new Date().toISOString().slice(0, 7),
          body: "Picked up the onboarding work mid-month while Yonas was out; estimates on that were rough.",
        },
      });
      for (const [key, p] of Object.entries(projectIds)) {
        const max = Math.max(
          0,
          history.counters.get(key) ?? 0,
          ...TASKS.filter((t) => t.project === key).map((t) => t.number),
        );
        await tx.project.update({ where: { id: p.id }, data: { nextNumber: max + 1 } });
      }
    },
    { timeout: 120_000 },
  );
  // Close the past days now, as the nightly job would.
  await snapshotOrg(prisma, { id: DEMO_ORG_ID, timezone: "Africa/Addis_Ababa" });
  console.log(`Seed applied. Demo users sign in with password "${DEMO_PASSWORD}".`);
}

/**
 * Phase 6 activity (§6.1): everyone has seen the privacy notice and signed in recently;
 * assignees opened their tasks this morning, except MOB-22, which nobody has touched for three
 * weeks and shows as stale in Needs attention; and one person has approved leave.
 */
async function seedActivity(
  tx: Prisma.TransactionClient,
  ids: Record<UserKey, string>,
  taskIds: Record<string, string>,
) {
  const now = Date.now();
  const ago = (h: number) => new Date(now - h * 3_600_000);
  await tx.user.updateMany({
    where: { orgId: DEMO_ORG_ID },
    data: { privacyNoticeAt: ago(24 * 7) },
  });
  await tx.userActivity.createMany({
    data: Object.values(ids).map((id, i) => ({
      userId: id,
      orgId: DEMO_ORG_ID,
      lastLoginAt: ago(2 + i),
      lastActiveAt: ago(0.5 + i / 4),
    })),
  });
  const stale = taskIds["MOB-22"];
  const tasks = await tx.task.findMany({
    where: { orgId: DEMO_ORG_ID },
    select: { id: true, reporterId: true, assignees: { select: { userId: true } } },
  });
  for (const t of tasks) {
    const old = t.id === stale;
    if (old) await tx.task.update({ where: { id: t.id }, data: { createdAt: ago(24 * 21) } });
    await tx.taskActivity.create({
      data: {
        taskId: t.id,
        orgId: DEMO_ORG_ID,
        lastUpdateAt: old ? ago(24 * 21) : ago(3),
        lastUpdateBy: t.reporterId,
        lastUpdate: "Created the task",
      },
    });
    if (old) continue;
    await tx.taskView.createMany({
      data: t.assignees.map((a, i) => ({
        orgId: DEMO_ORG_ID,
        taskId: t.id,
        userId: a.userId,
        firstAt: ago(30),
        lastAt: ago(1 + i),
        views: 3,
      })),
    });
  }
  // Leave next month (inclusive dates), recorded by the Super Admin.
  await tx.leave.create({
    data: {
      orgId: DEMO_ORG_ID,
      userId: ids.yonas,
      startDate: "2027-01-11",
      endDate: "2027-01-15",
      note: "Annual leave",
      createdById: ids.hanna,
    },
  });
}

/**
 * Phase 4 collaboration data: a thread with a mention, a private manager note the assignee
 * never sees, a manager note visible to the assignee, inbox items, a scheduled follow-up (not
 * yet sent, so no popup blocks a demo sign-in) and a pending estimate-change approval.
 */
async function seedCollaboration(
  tx: Prisma.TransactionClient,
  ids: Record<UserKey, string>,
  taskIds: Record<string, string>,
  workspaceOf: (projectKey: string) => string,
) {
  const org = DEMO_ORG_ID;
  const at = (iso: string) => new Date(iso);
  const text = (...parts: (string | { mention: UserKey; label: string })[]) => {
    const content = parts.map((p) =>
      typeof p === "string"
        ? { type: "text", text: p }
        : { type: "mention", attrs: { id: ids[p.mention], label: p.label } },
    );
    const plain = parts.map((p) => (typeof p === "string" ? p : `@${p.label}`)).join("");
    return {
      body: { type: "doc", content: [{ type: "paragraph", content }] },
      bodyText: `${plain}\n`,
    };
  };
  const web101 = taskIds["WEB-101"]!;
  const web102 = taskIds["WEB-102"]!;
  const product = workspaceOf("WEB");

  const root = await tx.comment.create({
    data: {
      orgId: org,
      taskId: web101,
      authorId: ids.abebe,
      ...text(
        "Layout is in. ",
        { mention: "sara", label: "Sara Tesfaye" },
        " can you check the spacing tokens?",
      ),
      mentionIds: [ids.sara],
      createdAt: at("2026-12-02T08:10:00Z"),
    },
  });
  await tx.comment.create({
    data: {
      orgId: org,
      taskId: web101,
      parentId: root.id,
      authorId: ids.sara,
      ...text("Looks right. Two nits in the header, otherwise good to go."),
      createdAt: at("2026-12-02T09:02:00Z"),
    },
  });
  await tx.commentReaction.create({
    data: { orgId: org, commentId: root.id, userId: ids.sara, emoji: "👍" },
  });
  // Private manager note on Daniel's task: Daniel (the assignee) never sees it.
  await tx.comment.create({
    data: {
      orgId: org,
      taskId: web102,
      authorId: ids.sara,
      kind: "MANAGER",
      visibility: "PRIVATE",
      ...text("First drag-and-drop work for Daniel. Pair him with Abebe if it slips past Friday."),
      createdAt: at("2026-12-02T10:00:00Z"),
    },
  });
  await tx.comment.create({
    data: {
      orgId: org,
      taskId: web102,
      authorId: ids.sara,
      kind: "MANAGER",
      visibility: "EVERYONE",
      ...text("Keyboard moves are part of done for this one."),
      createdAt: at("2026-12-02T10:05:00Z"),
    },
  });

  await tx.notification.createMany({
    data: [
      {
        orgId: org,
        userId: ids.sara,
        kind: "mention",
        workspaceId: product,
        taskId: web101,
        commentId: root.id,
        actorId: ids.abebe,
        title: "Abebe Kebede mentioned you on WEB-101",
        body: "Layout is in. @Sara Tesfaye can you check the spacing tokens?",
        url: `/tasks/${web101}`,
        createdAt: at("2026-12-02T08:10:00Z"),
        updatedAt: at("2026-12-02T08:10:00Z"),
      },
      {
        orgId: org,
        userId: ids.daniel,
        kind: "assignment",
        workspaceId: product,
        taskId: web102,
        actorId: ids.abebe,
        title: "Abebe Kebede assigned you WEB-102",
        body: "Board view drag and drop between columns",
        url: `/tasks/${web102}`,
        readAt: at("2026-12-01T09:00:00Z"),
        createdAt: at("2026-12-01T08:30:00Z"),
        updatedAt: at("2026-12-01T08:30:00Z"),
      },
    ],
  });

  // Weekday 10:00 follow-up from Sara to Daniel; the first ask is in the future.
  await tx.followUp.create({
    data: {
      orgId: org,
      taskId: web102,
      requesterId: ids.sara,
      assigneeId: ids.daniel,
      recurTimeMin: 600,
      recurDays: [1, 2, 3, 4, 5],
      windowMin: 240,
      note: "Where are you on keyboard moves?",
      nextAt: at("2027-01-04T07:00:00Z"),
    },
  });

  // Daniel asks to raise his estimate after logging time; Sara (workspace manager and his
  // reporting manager) decides.
  const approval = await tx.approval.create({
    data: {
      orgId: org,
      workspaceId: product,
      taskId: web102,
      kind: "ESTIMATE_CHANGE",
      requesterId: ids.daniel,
      approverIds: [ids.sara],
      payload: { from: 360, to: 480 },
      note: "Keyboard moves need their own pass.",
      createdAt: at("2026-12-02T11:00:00Z"),
    },
  });
  await tx.notification.create({
    data: {
      orgId: org,
      userId: ids.sara,
      kind: "approval_requested",
      priority: "URGENT",
      workspaceId: product,
      taskId: web102,
      approvalId: approval.id,
      actorId: ids.daniel,
      title: "Approval needed: Daniel Haile asked to change the estimate",
      body: "WEB-102",
      url: `/attention#approval-${approval.id}`,
      createdAt: at("2026-12-02T11:00:00Z"),
      updatedAt: at("2026-12-02T11:00:00Z"),
    },
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
