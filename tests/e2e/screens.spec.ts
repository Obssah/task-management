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

  test("timesheet totals add up and restricted work shows duration only", async ({ page }) => {
    await page.goto("/timesheet");
    const restricted = page.getByRole("row", { name: /Restricted work/ });
    await expect(restricted).toBeVisible();
    await expect(restricted.getByRole("link")).toHaveCount(0);
    await expect(page.getByRole("row", { name: /^Total/ })).toContainText("12h 07m");
    await page.getByRole("button", { name: "Submit week" }).click();
    await expect(page.getByText(/Waiting for approval/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Add time" })).toBeDisabled();
  });

  test("attention inbox: approve removes the item and can be undone", async ({ page }) => {
    await page.goto("/attention");
    const group = page.getByRole("region", { name: /Waiting for your approval/ });
    await expect(group.getByRole("listitem")).toHaveCount(2);
    await group.getByRole("button", { name: "Approve" }).first().click();
    await expect(group.getByRole("listitem")).toHaveCount(1);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(group.getByRole("listitem")).toHaveCount(2);
  });

  test("dashboard chart has a table view", async ({ page }) => {
    await page.goto("/dashboard");
    const panel = page.getByRole("region", { name: "Tasks done per week" });
    await expect(panel.getByRole("group", { name: /Tasks done per week/ })).toBeVisible();
    await panel.getByRole("button", { name: "Table" }).click();
    await expect(panel.getByRole("row", { name: /Nov 30/ })).toContainText("23");
  });

  test("who is tracked follows the precedence rules (§5.1)", async ({ page }) => {
    await page.goto("/admin?section=tracking");
    const row = (name: string) => page.getByRole("row", { name: new RegExp(name) });
    // Hanna has a personal OFF; Yonas a personal ON; others inherit the org default (ON).
    await expect(row("Hanna Girma")).toContainText("Not tracked");
    await expect(row("Hanna Girma")).toContainText("Personal setting");
    await expect(row("Sara Tesfaye")).toContainText("Organisation default");
    // Operations workspace is OFF: inheriting people become untracked, Yonas stays tracked.
    await page.getByLabel("In workspace").selectOption("w-ops");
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
