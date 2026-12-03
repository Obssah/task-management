import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { fixtures, stateFor, USERS } from "./helpers";

/** Phase 6 (SPEC.md §6): History, activity signals, audit log, My data, privacy. */
test.describe("activity and audit", () => {
  test("History shows the task's timeline, by type, with activity for an Admin", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "one project writes the shared task");
    await page.goto(`/tasks/${fixtures().tasks["WEB-106"]}`);
    const prio = page.getByLabel("Priority");
    // Never Urgent: other tests filter WEB by Urgent.
    const next = (await prio.inputValue()) === "LOW" ? "HIGH" : "LOW";
    await prio.selectOption(next);
    await expect(page.getByText(/Priority set to/)).toBeVisible();
    await page.getByRole("button", { name: "Show history" }).click();
    const history = page.getByRole("list", { name: "History" });
    await expect(history.getByText(`to “${next}”`, { exact: false }).first()).toBeVisible();
    // Activity signals are for Admins, managers and reporting managers.
    const activity = page.getByRole("region", { name: "Activity" });
    await expect(activity.getByText("Last update")).toBeVisible();
    await expect(activity.getByText(/last opened/).first()).toBeVisible();
    await page.getByRole("button", { name: "Comments", pressed: false }).click();
    await expect(history.getByText(/changed priority/)).toHaveCount(0);
  });

  test("the audit log filters, and exports what it shows as CSV", async ({ page }) => {
    await page.goto("/admin?section=audit");
    await expect(page.getByRole("table")).toBeVisible();
    await page.getByLabel("Action").selectOption({ label: "Sign-in and security" });
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/action=auth\./);
    await expect(page.getByRole("table").getByText("Signed in").first()).toBeVisible();
    const res = await page.request.get("/api/admin/audit/export?action=auth.");
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body.split("\r\n")[0]).toContain("Time (UTC),Actor,Action");
    expect(body).toContain("auth.login");
    expect(body).not.toContain("task.create");
  });

  test("members can't open the audit log or its export", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: stateFor("member") });
    const page = await ctx.newPage();
    expect((await page.goto("/admin?section=audit"))?.status()).toBe(404);
    expect((await page.request.get("/api/admin/audit/export")).status()).toBe(404);
    await ctx.close();
  });

  test("My data lists what is recorded and downloads it", async ({ page }) => {
    await page.goto("/settings/my-data");
    await expect(page.getByRole("heading", { name: "Activity recorded about you" })).toBeVisible();
    await expect(page.getByText("Last sign-in")).toBeVisible();
    const res = await page.request.get("/api/me/export");
    expect(res.status()).toBe(200);
    const data = (await res.json()) as { profile: { email: string }; taskViews: unknown[] };
    expect(data.profile.email).toBe(USERS.admin);
    expect(Array.isArray(data.taskViews)).toBe(true);
  });

  test("the privacy page is public and matches the switches", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await ctx.newPage();
    await page.goto("/privacy");
    await expect(page.getByRole("heading", { name: "What is recorded" })).toBeVisible();
    await expect(page.getByText("No screenshots, no keystrokes")).toBeVisible();
    await ctx.close();
  });

  test("the onboarding notice shows once, until acknowledged", async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes a shared demo user");
    const prisma = new PrismaClient();
    await prisma.user.update({ where: { email: USERS.viewer }, data: { privacyNoticeAt: null } });
    await prisma.$disconnect();
    const ctx = await browser.newContext({ storageState: stateFor("viewer") });
    const page = await ctx.newPage();
    await page.goto("/my-tasks");
    const notice = page.getByRole("region", { name: "What this app records" });
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "Got it" }).click();
    await expect(notice).toBeHidden();
    await expect(async () => {
      await page.reload();
      await expect(page.getByRole("heading", { name: "My Tasks" })).toBeVisible();
      await expect(notice).toBeHidden({ timeout: 500 });
    }).toPass();
    await ctx.close();
  });

  test("Admins switch a tracking category off and on", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "changes shared org settings");
    await page.goto("/admin?section=activity");
    const group = page.getByRole("radiogroup", { name: "Read receipts" });
    await group.getByRole("radio", { name: "Off" }).click();
    await expect(page.getByText("Read receipts saved.")).toBeVisible();
    await page.goto("/privacy");
    await expect(
      page.getByRole("listitem").filter({ hasText: "“Seen by”" }).getByText("Off"),
    ).toBeVisible();
    await page.goto("/admin?section=activity");
    await page
      .getByRole("radiogroup", { name: "Read receipts" })
      .getByRole("radio", { name: "On" })
      .click();
    await expect(page.getByText("Read receipts saved.")).toBeVisible();
  });
});
