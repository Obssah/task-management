/**
 * Phase 7 (SPEC.md §9): the dashboard on seeded history, filters in the URL, chart and table
 * views, restricted workspaces kept out, a background export to download, and scorecards
 * with notes.
 */
import { expect, test } from "@playwright/test";
import { stateFor } from "./helpers";

test.describe("dashboard", () => {
  test.use({ storageState: stateFor("admin") });

  test("shows KPIs against the previous period, with definitions", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    const completed = page.locator('[data-kpi="completed"]');
    await expect(completed).toContainText(/\d+/);
    await expect(completed).toContainText(/vs \d+/);
    await expect(page.locator('[data-kpi="ontime"]').getByText(/Definition:/)).toBeAttached();
    await expect(page.getByText("Compared with")).toBeVisible();
  });

  test("filters live in the URL; each chart has a table view", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByLabel("Period").selectOption("4w");
    await expect(page).toHaveURL(/range=4w/);
    await page.getByLabel("Priority").selectOption("HIGH");
    await expect(page).toHaveURL(/priority=HIGH/);
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page).not.toHaveURL(/priority=/);

    const panel = page.getByRole("region", { name: "Done per week" });
    await panel.getByRole("button", { name: "Table" }).click();
    await expect(panel.getByRole("table", { name: "Tasks done per week" })).toBeVisible();
    await expect(panel.getByRole("columnheader", { name: "Tasks done" })).toBeVisible();
  });

  test("an Admin outside the restricted workspace never sees it as an option or a number", async ({
    page,
  }) => {
    await page.goto("/dashboard");
    const ws = page.getByLabel("Workspace");
    await expect(ws.locator("option", { hasText: "Product" })).toHaveCount(1);
    await expect(ws.locator("option", { hasText: "Management" })).toHaveCount(0);
    const time = page.getByRole("region", { name: "Time by project" });
    await expect(time.getByText("Board meeting prep")).toHaveCount(0);
  });

  test("an export is built in the background and downloads", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByRole("combobox", { name: "Format" }).selectOption("CSV");
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const link = page.getByRole("link", { name: "Download" }).first();
    await expect(link).toBeVisible({ timeout: 20_000 });
    const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
    expect(download.suggestedFilename()).toMatch(/^dashboard-organisation-.*\.csv$/);
  });
});

test.describe("dashboard scopes", () => {
  test.use({ storageState: stateFor("manager") });

  test("a manager switches between their workspace, their team and themselves", async ({
    page,
  }) => {
    await page.goto("/dashboard");
    const scopes = page.getByRole("group", { name: "Report on" });
    await expect(scopes.getByRole("button")).toHaveText(["My workspace", "My team", "Me"]);
    await scopes.getByRole("button", { name: "My team" }).click();
    await expect(page).toHaveURL(/scope=team/);
    await expect(page.getByText("My team ·")).toBeVisible();
  });
});

test.describe("scorecards", () => {
  test("a person sees their own scorecard and their manager's notes", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: stateFor("member") });
    const page = await ctx.newPage();
    await page.goto("/scorecard");
    await expect(page.getByRole("heading", { name: "My scorecard" })).toBeVisible();
    await expect(page.getByText(/never a ranking/)).toBeVisible();
    await expect(page.getByText(/Picked up the onboarding work/)).toBeVisible();
    // No form to write notes on your own card.
    await expect(page.getByRole("button", { name: "Add note" })).toHaveCount(0);
    // Someone else's card, or a made-up id, is not found.
    const res = await page.goto("/scorecard?user=00000000-0000-4000-8000-0000000000ff");
    expect(res?.status()).toBe(404);
    await ctx.close();
  });

  test("a reporting manager opens a report's card and adds a note", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: stateFor("manager") });
    const page = await ctx.newPage();
    await page.goto("/scorecard");
    await page.getByLabel("Person").selectOption({ label: "Daniel Haile" });
    await expect(page.getByRole("heading", { name: "Scorecard: Daniel Haile" })).toBeVisible();
    const note = `Context ${Date.now()}`;
    await page.getByRole("textbox", { name: "Note" }).fill(note);
    await page.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText(note)).toBeVisible();
    await ctx.close();
  });
});
