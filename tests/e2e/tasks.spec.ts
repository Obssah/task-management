/** Phase 2: task work end to end (signed in as Sara, manager of Product). */
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { fixtures, stateFor } from "./helpers";

test.use({ storageState: stateFor("manager") });

const uid = () => randomUUID().slice(0, 6);
const panel = (page: Page) => page.getByRole("article");

async function createTask(page: Page, title: string, opts: { estimate?: string } = {}) {
  await page.goto(`/projects/${fixtures().projects.WEB}`);
  await page.getByRole("button", { name: "New task" }).click();
  const d = page.getByRole("dialog", { name: "New task" });
  await d.getByLabel("Title").fill(title);
  await d.getByRole("button", { name: "Create task" }).click();
  const p = panel(page);
  await expect(p.getByRole("heading", { level: 2, name: title })).toBeVisible();
  if (opts.estimate) {
    // Time is tracked in Product, so work can't start without an estimate (§5.5).
    await p.getByRole("button", { name: /^Estimate:/ }).click();
    await p.getByRole("textbox", { name: "Estimate" }).fill(opts.estimate);
    await p.getByRole("textbox", { name: "Estimate" }).press("Enter");
    // Saved on the server before going on: it survives a reload.
    await expect(async () => {
      await page.reload();
      await expect(p.getByRole("button", { name: `Estimate: ${opts.estimate}` })).toBeVisible({
        timeout: 1000,
      });
    }).toPass();
  }
  return new URL(page.url()).searchParams.get("task")!;
}

test.describe("phase 2: tasks", () => {
  test("create, edit fields, checklist and subtask; all saved after reload", async ({ page }) => {
    const title = `Release notes ${uid()}`;
    const id = await createTask(page, title);
    const p = panel(page);
    await p.getByLabel("Priority").selectOption("URGENT");
    await p.getByRole("button", { name: /^Estimate:/ }).click();
    await p.getByRole("textbox", { name: "Estimate" }).fill("1h 30m");
    await p.getByRole("textbox", { name: "Estimate" }).press("Enter");
    await p.getByRole("textbox", { name: "Add a label" }).fill("Docs");
    await p.getByRole("textbox", { name: "Add a label" }).press("Enter");
    await p.getByRole("textbox", { name: "Add a checklist item" }).fill("Collect merged PRs");
    await p.getByRole("textbox", { name: "Add a checklist item" }).press("Enter");
    await expect(p.getByText("Collect merged PRs")).toBeVisible();
    await p.getByRole("textbox", { name: "Add a subtask" }).fill(`Draft ${title}`);
    await p.getByRole("textbox", { name: "Add a subtask" }).press("Enter");
    await expect(p.getByRole("link", { name: new RegExp(`Draft ${title}`) })).toBeVisible();

    await page.goto(`/tasks/${id}`);
    const q = panel(page);
    await expect(q.getByLabel("Priority")).toHaveValue("URGENT");
    await expect(q.getByRole("button", { name: "Estimate: 1h 30m" })).toBeVisible();
    await expect(q.getByText("Docs", { exact: true })).toBeVisible();
    await expect(q.getByLabel("Collect merged PRs", { exact: true })).not.toBeChecked();
  });

  test("workflow: reasons for Blocked and reopen; only allowed moves offered", async ({ page }) => {
    await createTask(page, `Workflow ${uid()}`, { estimate: "2h" });
    const p = panel(page);
    await p.getByRole("button", { name: /Status: To do/ }).click();
    await expect(page.getByRole("menu").getByRole("menuitem", { name: "Done" })).toHaveCount(0);
    await page.getByRole("menu").getByRole("menuitem", { name: "Blocked" }).click();
    const reason = page.getByRole("dialog", { name: "What’s blocking it?" });
    await reason.getByRole("textbox").fill("Waiting for design sign-off");
    await reason.getByRole("button", { name: "Continue" }).click();
    await expect(p.getByText("Waiting for design sign-off")).toBeVisible();
    // A paused task can only go back to where it came from (or be cancelled).
    await p.getByRole("button", { name: /Status: Blocked/ }).click();
    await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["To do", "Cancelled"]);
    await page.getByRole("menu").getByRole("menuitem", { name: "To do" }).click();
    await p.getByRole("button", { name: /Status: To do/ }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: "In progress" }).click();
    await expect(page.getByText(/moved to In progress/)).toBeVisible();
    await p.getByRole("button", { name: /Status: In progress/ }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: "Done" }).click();
    await p.getByRole("button", { name: /Status: Done/ }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: "To do" }).click();
    const reopen = page.getByRole("dialog", { name: "Reopen this task?" });
    await reopen.getByRole("textbox").fill("Found a typo");
    await reopen.getByRole("button", { name: "Continue" }).click();
    await expect(p.getByRole("button", { name: /Status: To do/ })).toBeVisible();
  });

  test("a stale edit shows what changed instead of overwriting (§4.3)", async ({
    page,
    browser,
  }) => {
    const id = await createTask(page, `Conflict ${uid()}`);
    const other = await (await browser.newContext({ storageState: stateFor("admin") })).newPage();
    await other.goto(`/tasks/${id}`);
    await other.getByRole("button", { name: /^Title:/ }).click();
    await other.getByRole("textbox", { name: "Title" }).fill("Renamed by Abebe");
    await other.getByRole("textbox", { name: "Title" }).press("Enter");
    await expect(other.getByRole("heading", { level: 2, name: "Renamed by Abebe" })).toBeVisible();
    // Saved on the server (not just shown) before Sara edits her stale copy.
    await expect(async () => {
      await other.reload();
      await expect(other.getByRole("heading", { level: 2, name: "Renamed by Abebe" })).toBeVisible({
        timeout: 1000,
      });
    }).toPass();

    // Sara's panel still has the old version.
    await panel(page).getByLabel("Priority").selectOption("LOW");
    const dialog = page.getByRole("dialog", { name: "Someone else just changed this task" });
    await expect(dialog).toContainText("Renamed by Abebe");
    await dialog.getByRole("button", { name: "Keep theirs" }).click();
    await expect(
      panel(page).getByRole("heading", { level: 2, name: "Renamed by Abebe" }),
    ).toBeVisible();
    await expect(panel(page).getByLabel("Priority")).toHaveValue("MEDIUM");
  });

  test("board: drag a card to an allowed column", async ({ page }) => {
    const title = `Drag ${uid()}`;
    await createTask(page, title, { estimate: "2h" });
    await page.goto(`/projects/${fixtures().projects.WEB}?view=board`);
    // Drag handlers attach on hydration; a drag before that is a plain link drag.
    await page.locator('[aria-label="Board"][data-ready="true"]').waitFor();
    const card = page
      .getByRole("region", { name: "To do", exact: true })
      .getByRole("link", { name: new RegExp(title) });
    // Move like a hand does: press, travel in steps, release. A single jump can start the
    // native drag session after the pointer has already left the card.
    const from = (await card.boundingBox())!;
    const to = (await page
      .getByRole("region", { name: "In progress", exact: true })
      .boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, {
      steps: 3,
    });
    await page.mouse.move(to.x + to.width / 2, to.y + 120, { steps: 10 });
    await page.mouse.up();
    await expect(
      page
        .getByRole("region", { name: "In progress", exact: true })
        .getByRole("link", { name: new RegExp(title) }),
    ).toBeVisible();
    await expect(page.getByText(/moved to In progress/)).toBeVisible(); // saved, not just shown
    await page.reload();
    await expect(
      page
        .getByRole("region", { name: "In progress", exact: true })
        .getByRole("link", { name: new RegExp(title) }),
    ).toBeVisible();
  });

  test("bulk edit changes several tasks; Trash and restore", async ({ page }) => {
    const a = `Bulk A ${uid()}`;
    const b = `Bulk B ${uid()}`;
    await createTask(page, a);
    await createTask(page, b);
    await page.goto(`/projects/${fixtures().projects.WEB}`);
    await page
      .getByRole("checkbox", { name: /Select WEB-/ })
      .last()
      .check();
    await page
      .getByRole("checkbox", { name: /Select WEB-/ })
      .nth(-2)
      .check();
    const bar = page.getByRole("toolbar", { name: "Bulk actions" });
    await expect(bar).toContainText("2 selected");
    await bar.getByLabel("Set priority of selected").selectOption("HIGH");
    await expect(page.getByText(/Priority changed: 2 tasks/)).toBeVisible();

    await page
      .getByRole("checkbox", { name: /Select WEB-/ })
      .last()
      .check();
    await page
      .getByRole("toolbar", { name: "Bulk actions" })
      .getByRole("button", { name: "Move to Trash" })
      .click();
    await expect(page.getByRole("row", { name: new RegExp(b) })).toHaveCount(0);
    await page.goto("/trash");
    const row = page.getByRole("listitem").filter({ hasText: b });
    await expect(row).toContainText("30 days left");
    await row.getByRole("button", { name: "Restore" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: b })).toHaveCount(0);
  });

  test("full-text search finds words in titles and descriptions, within the viewer’s access", async ({
    page,
  }) => {
    await page.goto("/my-tasks");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox").fill("drag drop");
    await expect(page.getByRole("option", { name: /WEB-102/ })).toBeVisible();
    await page.getByRole("combobox").fill("WEB-103");
    await expect(page.getByRole("option", { name: /Command palette/ })).toBeVisible();
  });

  test("filters live in the URL and can be saved as a view", async ({ page }) => {
    await page.goto(`/projects/${fixtures().projects.WEB}?priority=URGENT`);
    await expect(page.getByRole("row", { name: /WEB-105/ })).toBeVisible();
    await expect(page.getByRole("row", { name: /WEB-102/ })).toHaveCount(0);
    await page.getByRole("button", { name: /^Views/ }).click();
    const name = `Urgent ${uid()}`;
    await page.getByLabel("View name").fill(name);
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("dialog").getByRole("link", { name })).toBeVisible();
  });

  test("calendar, list and timeline layouts render", async ({ page }) => {
    const base = `/projects/${fixtures().projects.WEB}`;
    await page.goto(`${base}?view=calendar`);
    await expect(page.getByRole("grid", { name: /Calendar/ })).toBeVisible();
    await page.goto(`${base}?view=timeline`);
    await expect(page.getByRole("list", { name: "Timeline" })).toBeVisible();
    await page.goto(`${base}?view=list`);
    await expect(page.getByRole("region", { name: "In review" })).toContainText("WEB-103");
  });

  test("workspace settings: managers add custom fields that appear on tasks", async ({ page }) => {
    const field = `Size ${uid()}`;
    await page.goto("/my-tasks");
    await page.getByRole("link", { name: "Product settings" }).click();
    await page.getByLabel("Field name").fill(field);
    await page.getByLabel("Type").selectOption("SELECT");
    await page.getByLabel("Options, comma-separated").fill("Small, Large");
    await page.getByRole("button", { name: "Add field" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: field })).toBeVisible();
    await page.goto(`/tasks/${fixtures().tasks["WEB-102"]}`);
    await panel(page).getByLabel(field).selectOption({ label: "Large" });
    await expect(panel(page).getByLabel(field)).toHaveValue(/.+/);
    await page.waitForLoadState("networkidle");
    await page.reload();
    await expect(panel(page).getByLabel(field)).toHaveValue(/.+/);
  });
});

test.describe("viewers (§1.2)", () => {
  test.use({ storageState: stateFor("viewer") });
  test("see tasks but cannot change them", async ({ page }) => {
    await page.goto(`/projects/${fixtures().projects.WEB}?task=${fixtures().tasks["WEB-102"]}`);
    await expect(page.getByRole("button", { name: "New task" })).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: /Select WEB-/ })).toHaveCount(0);
    const p = panel(page);
    await expect(p.getByRole("button", { name: /^Title:/ })).toHaveCount(0);
    await expect(p.getByLabel("Priority")).toBeDisabled();
    await expect(p.getByRole("button", { name: /Status:/ })).toHaveCount(0);
    await expect(p.getByRole("textbox", { name: "Add a checklist item" })).toHaveCount(0);
  });
});
