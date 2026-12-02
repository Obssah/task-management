/** Phase 3: restricted workspaces end to end (§2.2, §2.4). */
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../../src/server/passwords";
import { fixtures, stateFor } from "./helpers";

const DEMO_ORG_ID = "00000000-0000-4000-8000-000000000001";

test("removed from a restricted workspace while viewing it: popup, home, and nothing left (§2.4)", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const fx = fixtures();
  // A throwaway member, so the seeded people other tests rely on stay untouched.
  const prisma = new PrismaClient();
  const email = `ruth-${randomUUID().slice(0, 8)}@demo.test`;
  const user = await prisma.user.create({
    data: { orgId: DEMO_ORG_ID, email, name: "Ruth Alemu", emailVerified: true, orgRole: "MEMBER" },
  });
  await prisma.account.create({
    data: {
      userId: user.id,
      accountId: user.id,
      providerId: "credential",
      password: await hashPassword("a long test password"),
    },
  });
  await prisma.workspaceMembership.create({
    data: {
      orgId: DEMO_ORG_ID,
      workspaceId: fx.workspaces.Management!,
      userId: user.id,
      role: "MEMBER",
    },
  });
  await prisma.favorite.create({
    data: { orgId: DEMO_ORG_ID, userId: user.id, kind: "PROJECT", targetId: fx.projects.BRD! },
  });
  await prisma.$disconnect();

  const ruthCtx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const ruth = await ruthCtx.newPage();
  await ruth.goto("/sign-in");
  await ruth.getByLabel("Work email").fill(email);
  await ruth.getByLabel("Password", { exact: true }).fill("a long test password");
  await ruth.getByRole("button", { name: "Sign in" }).click();
  await ruth.waitForURL(/my-tasks/);
  await ruth.goto(`/projects/${fx.projects.BRD}?task=${fx.tasks["BRD-1"]}`);
  await expect(
    ruth.getByRole("article").getByRole("heading", { level: 2, name: /board pack/ }),
  ).toBeVisible();
  // Wait until the live connection is up (it starts once the page is idle).
  await ruth.waitForResponse((r) => r.url().includes("/api/realtime-token") && r.ok(), {
    timeout: 15_000,
  });
  await ruth.waitForTimeout(1000);

  // The Super Admin removes her.
  const adminCtx = await browser.newContext({ storageState: stateFor("superadmin") });
  const admin = await adminCtx.newPage();
  await admin.goto("/admin?section=workspaces");
  const mgmt = admin.getByRole("region", { name: "Management" });
  await mgmt
    .getByRole("listitem")
    .filter({ hasText: "Ruth Alemu" })
    .getByRole("button", { name: "Remove" })
    .click();
  await expect(admin.getByText(/Ruth Alemu removed from Management/)).toBeVisible();

  // Her open page is replaced at once: popup, home, and the workspace is gone.
  const popup = ruth.getByRole("dialog", { name: "Your access changed" });
  await expect(popup).toBeVisible({ timeout: 15_000 });
  await expect(popup).not.toContainText("Management");
  await expect(popup).not.toContainText("board pack");
  await popup.getByRole("button", { name: "OK" }).click();
  await expect(ruth).toHaveURL(/\/my-tasks$/);
  const nav = ruth.getByRole("navigation", { name: "Main" });
  await expect(nav).not.toContainText("Management");
  await expect(nav).not.toContainText("Board meeting prep"); // favourite cleaned up too
  expect((await ruth.goto(`/projects/${fx.projects.BRD}`))?.status()).toBe(404);
  expect((await ruth.goto(`/tasks/${fx.tasks["BRD-1"]}`))?.status()).toBe(404);
});

test.describe("move a task between projects (§3.5)", () => {
  test.use({ storageState: stateFor("manager") });

  test("preview, confirm, new key; moving out of a restricted workspace needs a Super Admin", async ({
    page,
  }) => {
    const fx = fixtures();
    const title = `Move me ${randomUUID().slice(0, 6)}`;
    await page.goto(`/projects/${fx.projects.WEB}`);
    await page.getByRole("button", { name: "New task" }).click();
    await page.getByRole("dialog", { name: "New task" }).getByLabel("Title").fill(title);
    await page
      .getByRole("dialog", { name: "New task" })
      .getByRole("button", { name: "Create task" })
      .click();
    await expect(
      page.getByRole("article").getByRole("heading", { level: 2, name: title }),
    ).toBeVisible();

    await page.getByRole("article").getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Move to another project…" }).click();
    const d = page.getByRole("dialog", { name: "Move to another project" });
    await expect(d.getByRole("button", { name: "Move task" })).toBeDisabled();
    await d.getByLabel("Project").selectOption({ label: "Product / Mobile (MOB)" });
    await expect(d.getByRole("region", { name: "What will change" })).toContainText(
      "task number changes",
    );
    await d.getByRole("button", { name: "Move task" }).click();
    await expect(page.getByText(/Moved\. It’s now MOB-\d+/)).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Location" })).toContainText("Mobile");

    // Sara is a member of the restricted Management workspace but not a Super Admin.
    await page.goto(`/tasks/${fx.tasks["BRD-1"]}`);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("button", { name: "Move to another project…" }).click();
    const d2 = page.getByRole("dialog", { name: "Move to another project" });
    await d2.getByLabel("Project").selectOption({ label: "Product / Web app (WEB)" });
    await expect(d2.getByRole("alert")).toContainText("needs a Super Admin");
    await expect(d2.getByRole("button", { name: "Move task" })).toBeDisabled();
  });
});
