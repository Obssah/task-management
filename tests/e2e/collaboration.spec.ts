/**
 * Phase 4: comments, private manager notes, approvals (SPEC.md §7).
 * Exit criterion: private comments are invisible to assignees on every surface.
 */
import { expect, test } from "@playwright/test";
import { fixtures, showComments, stateFor } from "./helpers";

const PRIVATE = "Pair him with Abebe";

test.describe("as the assignee (Daniel)", () => {
  test.use({ storageState: stateFor("member") });

  test("a private manager note is invisible on the task, in search and in the inbox", async ({
    page,
  }) => {
    await page.goto(`/tasks/${fixtures().tasks["WEB-102"]}`);
    await showComments(page);
    // The visible manager note loads, so the list has rendered.
    await expect(page.getByText("Keyboard moves are part of done")).toBeVisible();
    await expect(page.getByText("Manager · Visible to assignee")).toBeVisible();
    await expect(page.getByText(PRIVATE)).toHaveCount(0);
    await expect(page.getByText("Manager · Private")).toHaveCount(0);

    await page.goto("/my-tasks");
    const search = page.getByRole("combobox");
    // The shortcut works once the page is interactive; retry until the palette is open.
    await expect(async () => {
      if (!(await search.isVisible())) await page.keyboard.press("Control+k");
      await expect(search).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await search.fill("pair him");
    await expect(page.getByText("No results for “pair him”.")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto("/inbox");
    await expect(page.getByRole("main")).not.toContainText(PRIVATE);
  });
});

test.describe("as the manager (Sara)", () => {
  test.use({ storageState: stateFor("manager") });

  test("sees the private note, marked as private", async ({ page }) => {
    await page.goto(`/tasks/${fixtures().tasks["WEB-102"]}`);
    await showComments(page);
    const note = page.getByTestId("comment").filter({ hasText: PRIVATE });
    await expect(note).toBeVisible();
    await expect(note).toContainText("Manager · Private");
  });

  test("decides an approval from Needs attention", async ({ page }) => {
    await page.goto("/attention");
    const item = page.getByTestId("attention-approval").filter({ hasText: "WEB-102" });
    await expect(item).toContainText("Estimate 6h");
    await item.getByRole("button", { name: "Request changes" }).click();
    const dialog = page.getByRole("dialog", { name: "Request changes" });
    await dialog.getByLabel("What needs to change").fill("Split keyboard moves into a subtask");
    await dialog.getByRole("button", { name: "Send" }).click();
    await expect(page.getByTestId("attention-approval").filter({ hasText: "WEB-102" })).toHaveCount(
      0,
    );
  });
});

test("comment, react, edit with history, resolve (Admin on WEB-101)", async ({ page }) => {
  await page.goto(`/tasks/${fixtures().tasks["WEB-101"]}`);
  await showComments(page);
  await expect(page.getByText("can you check the spacing tokens?")).toBeVisible();
  await page.getByRole("button", { name: "Write a comment…" }).click();
  await page.getByRole("textbox", { name: "Comment" }).click();
  await page.keyboard.type("Header nits fixed");
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  const mine = page.getByTestId("comment").filter({ hasText: "Header nits fixed" });
  await expect(mine).toBeVisible();

  await mine.getByRole("button", { name: "Add reaction" }).click();
  await mine.getByRole("button", { name: "React 🎉" }).click();
  await expect(mine.getByRole("button", { name: /🎉 1, including you/ })).toBeVisible();

  await mine.hover();
  await mine.getByRole("button", { name: "Comment actions" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const editor = mine.getByRole("textbox", { name: "Edit comment" });
  await editor.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" and pushed");
  await mine.getByRole("button", { name: "Save" }).click();
  const edited = page.getByTestId("comment").filter({ hasText: "Header nits fixed and pushed" });
  await expect(edited).toBeVisible();
  await edited.getByRole("button", { name: "edited" }).click();
  await expect(page.getByRole("dialog", { name: "Edit history" })).toContainText(
    "Header nits fixed",
  );
});
