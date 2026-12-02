/**
 * Seed data (SPEC.md Deliverables): a demo user for every org role and workspace role,
 * a reporting line three levels deep, and one restricted workspace. Idempotent.
 */
import { PrismaClient, type StatusCategory } from "@prisma/client";

const prisma = new PrismaClient();
const ORG_ID = "00000000-0000-4000-8000-000000000001";

const STATUSES: Array<[string, StatusCategory]> = [
  ["Backlog", "NOT_STARTED"],
  ["To do", "NOT_STARTED"],
  ["In progress", "ACTIVE"],
  ["In review", "REVIEW"],
  ["Blocked", "PAUSED"],
  ["On hold", "PAUSED"],
  ["Done", "DONE"],
  ["Cancelled", "CANCELLED"],
];

async function main() {
  const existing = await prisma.organization.findUnique({ where: { id: ORG_ID } });
  if (existing) {
    console.log("Seed already applied");
    return;
  }
  await prisma.$transaction(async (tx) => {
    await tx.organization.create({
      data: { id: ORG_ID, name: "Demo Company", timezone: "Africa/Addis_Ababa" },
    });
    const mk = (
      email: string,
      name: string,
      orgRole: "SUPER_ADMIN" | "ADMIN" | "MEMBER" | "GUEST",
      reportingManagerId?: string,
    ) =>
      tx.user.create({
        data: {
          orgId: ORG_ID,
          email,
          name,
          orgRole,
          reportingManagerId,
          timezone: "Africa/Addis_Ababa",
        },
      });

    // Reporting line: CEO (Super Admin) → Head of Product (Admin) → Lead (Member) → Engineer (Member)
    const ceo = await mk("superadmin@demo.test", "Hanna Girma", "SUPER_ADMIN");
    const head = await mk("admin@demo.test", "Abebe Kebede", "ADMIN", ceo.id);
    const lead = await mk("manager@demo.test", "Sara Tesfaye", "MEMBER", head.id);
    const eng = await mk("member@demo.test", "Daniel Haile", "MEMBER", lead.id);
    const viewer = await mk("viewer@demo.test", "Yonas Bekele", "MEMBER", lead.id);
    await mk("guest@demo.test", "Guest Contractor", "GUEST");

    const ws = async (
      name: string,
      visibility: "PUBLIC" | "PRIVATE" | "RESTRICTED",
      members: Array<[string, "MANAGER" | "MEMBER" | "VIEWER"]>,
    ) => {
      const w = await tx.workspace.create({
        data: { orgId: ORG_ID, name, visibility, timezone: "Africa/Addis_Ababa" },
      });
      await tx.status.createMany({
        data: STATUSES.map(([n, category], position) => ({
          orgId: ORG_ID,
          workspaceId: w.id,
          name: n,
          category,
          position,
        })),
      });
      await tx.workspaceMembership.createMany({
        data: members.map(([userId, role]) => ({ orgId: ORG_ID, workspaceId: w.id, userId, role })),
      });
      return w;
    };

    const product = await ws("Product", "PUBLIC", [
      [lead.id, "MANAGER"],
      [eng.id, "MEMBER"],
      [viewer.id, "VIEWER"],
      [head.id, "MEMBER"],
    ]);
    await ws("Operations", "PRIVATE", [
      [head.id, "MANAGER"],
      [eng.id, "MEMBER"],
    ]);
    // Restricted: the Admin (head) is deliberately NOT a member, so seed covers "Admin sees nothing".
    await ws("Management", "RESTRICTED", [
      [ceo.id, "MANAGER"],
      [lead.id, "MEMBER"],
    ]);

    const project = await tx.project.create({
      data: { orgId: ORG_ID, workspaceId: product.id, name: "Web app" },
    });
    const todo = await tx.status.findFirstOrThrow({
      where: { workspaceId: product.id, name: "To do" },
    });
    await tx.task.create({
      data: {
        orgId: ORG_ID,
        projectId: project.id,
        title: "Design the task detail side panel",
        statusId: todo.id,
        priority: "HIGH",
        reporterId: lead.id,
        accountableAssigneeId: eng.id,
        estimateBaselineMin: 480,
        estimateCurrentMin: 480,
        assignees: { create: [{ orgId: ORG_ID, userId: eng.id }] },
      },
    });
  });
  console.log("Seed applied");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
