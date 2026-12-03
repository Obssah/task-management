/**
 * A throwaway person for notification tests. Popups are per person, so these tests must not
 * share a demo user with tests running in parallel: a mandatory follow-up popup would cover
 * their screens. The password hash is copied from a demo account (same demo password).
 */
import { randomUUID } from "node:crypto";
import { request, type Browser, type BrowserContext } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { fixtures, PASSWORD, USERS } from "./helpers";

const DEMO_ORG_ID = "00000000-0000-4000-8000-000000000001";

export interface NotifyUser {
  id: string;
  name: string;
  email: string;
  context: (browser: Browser) => Promise<BrowserContext>;
  cleanup: () => Promise<void>;
}

export async function createNotifyUser(baseURL: string, taskKey: string): Promise<NotifyUser> {
  const prisma = new PrismaClient();
  const fx = fixtures();
  const suffix = randomUUID().slice(0, 8);
  const name = `Tess ${suffix}`;
  const email = `notify-${suffix}@demo.test`;
  const template = await prisma.user.findUniqueOrThrow({
    where: { email: USERS.member },
    include: { accounts: true },
  });
  const sara = await prisma.user.findUniqueOrThrow({ where: { email: USERS.manager } });
  const user = await prisma.user.create({
    data: {
      orgId: DEMO_ORG_ID,
      email,
      name,
      emailVerified: true,
      orgRole: "MEMBER",
      timezone: "UTC",
      reportingManagerId: sara.id,
    },
  });
  await prisma.account.create({
    data: {
      userId: user.id,
      accountId: user.id,
      providerId: "credential",
      password: template.accounts.find((a) => a.providerId === "credential")!.password,
    },
  });
  await prisma.workspaceMembership.create({
    data: {
      orgId: DEMO_ORG_ID,
      workspaceId: fx.workspaces.Product!,
      userId: user.id,
      role: "MEMBER",
    },
  });
  await prisma.taskAssignee.create({
    data: { orgId: DEMO_ORG_ID, taskId: fx.tasks[taskKey]!, userId: user.id },
  });
  // Always working time, never quiet: asks go out the moment they're made.
  await prisma.notificationSettings.create({
    data: {
      userId: user.id,
      orgId: DEMO_ORG_ID,
      workDays: [0, 1, 2, 3, 4, 5, 6],
      workStartMin: 0,
      workEndMin: 1439,
    },
  });

  const api = await request.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
  const res = await api.post("/api/auth/sign-in/email", { data: { email, password: PASSWORD } });
  if (!res.ok()) throw new Error(`sign-in failed: ${res.status()} ${await res.text()}`);
  const state = await api.storageState();
  await api.dispose();

  return {
    id: user.id,
    name,
    email,
    context: (browser) => browser.newContext({ storageState: state }),
    cleanup: async () => {
      await prisma.followUp.deleteMany({ where: { assigneeId: user.id } });
      await prisma.taskAssignee.deleteMany({ where: { userId: user.id } });
      await prisma.workspaceMembership.deleteMany({ where: { userId: user.id } });
      await prisma.notification.deleteMany({ where: { userId: user.id } });
      await prisma.notificationSettings.deleteMany({ where: { userId: user.id } });
      await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
      await prisma.$disconnect();
    },
  };
}
