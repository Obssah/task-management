import { expect, test } from "@playwright/test";
import { fixtures } from "./helpers";

test.describe("phase 0 screens, part 2", () => {
  test("command palette opens with Ctrl+K, filters, and navigates with the keyboard", async ({
    page,
  }) => {
    await page.goto("/my-tasks");
    await page.keyboard.press("Control+k");
    const box = page.getByRole("combobox", { name: "Search tasks, projects, pages" });
    await expect(box).toBeFocused();
    await box.fill("swipe");
    await expect(page.getByRole("option")).toHaveCount(1);
    await expect(page.getByRole("option")).toContainText("MOB-22");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/tasks/${fixtures().tasks["MOB-22"]}$`));
  });

  test("command palette opens from the search button and goes to a page", async ({ page }) => {
    await page.goto("/my-tasks");
    await page
      .getByRole("button", { name: /Search/ })
      .first()
      .click();
    await page.getByRole("combobox").fill("timesheet");
    await page.getByRole("option", { name: /Timesheet/ }).click();
    await expect(page).toHaveURL(/\/timesheet$/);
  });

  test("timesheet totals add up and restricted work shows duration only (§2.3)", async ({
    page,
  }) => {
    // The Admin isn't in the Management workspace; Sara (who reports to them) logged 2h 30m there.
    await page.goto("/timesheet?week=2026-11-30");
    await page.getByLabel("Person").selectOption({ label: "Sara Tesfaye" });
    await expect(page).toHaveURL(/user=/);
    const restricted = page.getByRole("row", { name: /Restricted work/ });
    await expect(restricted).toContainText("2h 30m");
    await expect(restricted.getByRole("link")).toHaveCount(0);
    await expect(page.getByText(/Board meeting|BRD-/)).toHaveCount(0);
    await expect(page.getByRole("row", { name: /^Total/ })).toContainText("7h 15m");
    // The export is what the viewer sees, nothing more.
    const csv = await (
      await page.request.get(
        `/api/timesheet/export?format=csv&week=2026-11-30&user=${new URL(page.url()).searchParams.get("user")}`,
      )
    ).text();
    expect(csv).toContain("Restricted work");
    expect(csv).not.toMatch(/BRD|Board meeting/);
  });

  test("dashboard chart has a table view", async ({ page }) => {
    await page.goto("/dashboard");
    const panel = page.getByRole("region", { name: "Done per week" });
    await expect(panel.getByRole("group", { name: /Tasks done per week/ })).toBeVisible();
    await panel.getByRole("button", { name: "Table" }).click();
    await expect(panel.getByRole("table", { name: "Tasks done per week" })).toBeVisible();
  });

  test("who is tracked follows the precedence rules (§5.1)", async ({ page }) => {
    await page.goto("/admin?section=tracking");
    const row = (name: string) => page.getByRole("row", { name: new RegExp(name) });
    await page.getByLabel("In workspace").selectOption({ label: "Product" });
    // Hanna has a personal OFF; Yonas a personal ON; others inherit the org default (ON).
    await expect(row("Hanna Girma")).toContainText("Not tracked");
    await expect(row("Hanna Girma")).toContainText("Personal setting");
    await expect(row("Sara Tesfaye")).toContainText("Organisation default");
    // Operations workspace is OFF: inheriting people become untracked, Yonas stays tracked.
    await page.getByLabel("In workspace").selectOption({ label: "Operations" });
    await expect(row("Sara Tesfaye")).toContainText("Not tracked");
    await expect(row("Sara Tesfaye")).toContainText("Operations workspace");
    await expect(row("Yonas Bekele")).toContainText("Tracked");
  });
});

test("command palette never returns restricted tasks to non-members", async ({ page }) => {
  await page.goto("/my-tasks");
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").fill("board pack");
  await expect(page.getByText("No results for “board pack”.")).toBeVisible();
});
