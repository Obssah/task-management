/**
 * Release 1 accessibility: the main flows with the keyboard only (SPEC.md §12 WCAG 2.1 AA,
 * "everything reachable by keyboard; visible focus ring; shortcuts listed under ?").
 * axe covers the static rules in a11y.spec.ts; this covers focus order and focus management.
 */
import { expect, test, type Page } from "@playwright/test";
import { fixtures, stateFor } from "./helpers";

test.use({ storageState: stateFor("manager") });

const focused = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement as HTMLElement | null;
    return {
      tag: a?.tagName.toLowerCase(),
      text: a?.textContent?.trim().slice(0, 40),
      id: a?.id,
      row: a?.getAttribute("data-task-row"),
      label: a?.getAttribute("aria-labelledby"),
    };
  });

test("the first Tab stop skips to the content, with a visible focus ring", async ({ page }) => {
  await page.goto("/my-tasks");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press("Enter");
  expect((await focused(page)).id).toBe("main");

  // The next stop inside the content shows a focus indicator.
  await page.keyboard.press("Tab");
  const ring = await page.evaluate(() => {
    const s = getComputedStyle(document.activeElement!);
    return s.outlineStyle !== "none" || s.boxShadow !== "none";
  });
  expect(ring).toBe(true);
});

test("open a task from the list and close it with Escape", async ({ page }) => {
  const { projects, tasks } = fixtures();
  await page.goto(`/projects/${projects.WEB}`);
  const row = page.locator(`[data-task-row="${tasks["WEB-101"]}"]`);
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/task=/);
  // Focus moves into the panel, not left behind on the row.
  await expect.poll(async () => (await focused(page)).label).toBe(`task-title-${tasks["WEB-101"]}`);

  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/task=/);
  await expect.poll(async () => (await focused(page)).row).toBe(tasks["WEB-101"]);
});

test("C opens New task; Escape closes it; the setting turns single keys off", async ({ page }) => {
  await page.goto(`/projects/${fixtures().projects.WEB}`);
  await page.locator("main").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: "New task" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Title")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // "?" lists the shortcuts and can switch single-key shortcuts off (WCAG 2.1.4).
  await page.keyboard.press("Shift+?");
  const list = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(list).toBeVisible();
  await list.getByRole("checkbox", { name: /Single-key shortcuts/ }).press("Space");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await page.keyboard.press("c");
  await expect(dialog).toBeHidden();

  // Still reachable without single keys: the palette's "Keyboard shortcuts".
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search tasks, projects, pages" });
  await expect(search).toBeFocused();
  await search.fill("Keyboard shortcuts");
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await list.getByRole("checkbox", { name: /Single-key shortcuts/ }).press("Space");
  await page.keyboard.press("Escape");
});

test("the command palette navigates by keyboard and gives focus back", async ({ page }) => {
  await page.goto("/my-tasks");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search tasks, projects, pages" });
  await expect(search).toBeFocused();
  await search.fill("Inbox");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/inbox/);

  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
});
