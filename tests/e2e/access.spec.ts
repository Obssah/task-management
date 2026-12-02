import { expect, test } from "@playwright/test";
import { fixtures, stateFor } from "./helpers";

test.describe("guest (§1.2)", () => {
  test.use({ storageState: stateFor("guest") });
  test("sees only the shared project, read-only; nothing else", async ({ page }) => {
    const fx = fixtures();
    await page.goto(`/projects/${fx.projects.MOB}`);
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav).toContainText("Shared with you");
    await expect(nav.getByRole("link", { name: "Mobile" })).toBeVisible();
    for (const hidden of [
      "Web app",
      "Onboarding",
      "Board meeting prep",
      "Admin settings",
      "Timesheet",
    ]) {
      await expect(nav.getByRole("link", { name: hidden })).toHaveCount(0);
    }
    await expect(page.getByRole("button", { name: "New task" })).toHaveCount(0);
    for (const url of [`/projects/${fx.projects.WEB}`, `/projects/${fx.projects.BRD}`, "/admin"]) {
      expect((await page.goto(url))?.status(), url).toBe(404);
    }
  });
});

test.describe("member (§1.2)", () => {
  test.use({ storageState: stateFor("member") });
  test("cannot open admin settings or private/restricted workspaces they are not in", async ({
    page,
  }) => {
    const fx = fixtures();
    expect((await page.goto("/admin"))?.status()).toBe(404);
    expect((await page.goto(`/projects/${fx.projects.BRD}`))?.status()).toBe(404);
    // Daniel is a member of Operations (private), so it is visible to him.
    expect((await page.goto(`/projects/${fx.projects.ONB}`))?.status()).toBe(200);
  });
});

test.describe("restricted-workspace member", () => {
  test.use({ storageState: stateFor("manager") });
  test("sees the restricted workspace and its tasks", async ({ page }) => {
    const fx = fixtures();
    await page.goto(`/projects/${fx.projects.BRD}`);
    await expect(page.getByRole("heading", { name: "Board meeting prep" })).toBeVisible();
    await expect(page.getByRole("row", { name: /BRD-1/ })).toBeVisible();
    // Sara is not in Operations (private): hidden from her navigation and a 404.
    await expect(
      page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Onboarding" }),
    ).toHaveCount(0);
    expect((await page.goto(`/projects/${fx.projects.ONB}`))?.status()).toBe(404);
  });
});
