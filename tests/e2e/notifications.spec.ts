/**
 * Phase 4 exit criteria (SPEC.md Build Order): popup rules across two tabs and a closed app.
 *
 * - Two tabs of the same person: the live notification reaches both (badge), but only the
 *   most recently focused tab shows the toast or the mandatory popup.
 * - App closed: what was sent waits in the Inbox, and an unanswered follow-up opens as the
 *   popup the next time the app opens.
 */
import { expect, test, type Page } from "@playwright/test";
import { fixtures, showComments, stateFor } from "./helpers";
import { createNotifyUser, type NotifyUser } from "./notify-user";

test.describe.configure({ mode: "serial" });

const TASK = "MOB-21";
let tess: NotifyUser;

test.beforeAll(async ({}, info) => {
  tess = await createNotifyUser(info.project.use.baseURL!, TASK);
});
test.afterAll(async () => {
  await tess?.cleanup();
});

async function live(page: Page) {
  await expect(page.locator("html")).toHaveAttribute("data-realtime", "connected", {
    timeout: 20_000,
  });
}

async function focus(page: Page) {
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

/** As the manager, mention Tess in a comment on the task. */
async function mentionTess(manager: Page, text: string) {
  await manager.goto(`/tasks/${fixtures().tasks[TASK]}`);
  await showComments(manager);
  await manager.getByRole("button", { name: "Write a comment…" }).click();
  const box = manager.getByRole("textbox", { name: "Comment" });
  await box.click();
  await manager.keyboard.type(`${text} @Tess`);
  await expect(manager.getByRole("option", { name: tess.name })).toBeVisible();
  await manager.keyboard.press("Enter");
  await manager.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(manager.getByTestId("comment").filter({ hasText: text })).toBeVisible();
}

async function askTess(manager: Page) {
  await manager.goto(`/tasks/${fixtures().tasks[TASK]}`);
  await showComments(manager);
  await manager.getByRole("button", { name: "Ask for an update" }).click();
  const dialog = manager.getByRole("dialog", { name: "Ask for an update" });
  await dialog.getByRole("combobox").selectOption({ label: tess.name });
  await dialog.getByRole("button", { name: "Ask now" }).click();
  await expect(dialog).toBeHidden();
}

test("two tabs: only the last focused tab shows the toast and the popup", async ({ browser }) => {
  const ctx = await tess.context(browser);
  const [a, b] = [await ctx.newPage(), await ctx.newPage()];
  await a.goto("/my-tasks");
  await b.goto("/my-tasks");
  await Promise.all([live(a), live(b)]);
  await focus(a);
  await focus(b); // b is now the most recently focused tab

  const mgrCtx = await browser.newContext({ storageState: stateFor("manager") });
  const manager = await mgrCtx.newPage();
  await mentionTess(manager, "Two-tab check");

  // Toast in b only; both badges count it.
  await expect(b.getByTestId("toast").filter({ hasText: "mentioned you" })).toBeVisible({
    timeout: 15_000,
  });
  for (const p of [a, b]) await expect(p.getByTestId("unread-badge")).toHaveText(/^1/);
  await expect(a.getByTestId("toast")).toHaveCount(0);

  // Focus moves to a: the next popup appears there, not in b.
  await focus(a);
  await askTess(manager);
  const popup = a.getByRole("dialog", { name: /asked for an update/ });
  await expect(popup).toBeVisible({ timeout: 15_000 });
  await expect(b.getByRole("dialog", { name: /asked for an update/ })).toHaveCount(0);

  // Mandatory: Escape does not close it; answering does.
  await a.keyboard.press("Escape");
  await expect(popup).toBeVisible();
  await popup.getByLabel("Progress").fill("40");
  await popup.getByLabel("Notes").fill("Layout for the install prompt is done");
  await popup.getByRole("button", { name: "Send update" }).click();
  await expect(popup).toBeHidden();

  // The answer is on the task as a comment for the manager.
  await manager.reload();
  await showComments(manager);
  await expect(
    manager.getByTestId("comment").filter({ hasText: "Update: 40% — Layout for the install" }),
  ).toBeVisible();
  await ctx.close();
  await mgrCtx.close();
});

test("closed app: the inbox and the pending popup wait for the next open", async ({ browser }) => {
  const mgrCtx = await browser.newContext({ storageState: stateFor("manager") });
  const manager = await mgrCtx.newPage();
  // Tess has no tab open now.
  await mentionTess(manager, "While you were away");
  await askTess(manager);
  // Give the worker a moment to deliver to the inbox.
  await manager.waitForTimeout(2_000);

  const ctx = await tess.context(browser);
  const page = await ctx.newPage();
  await page.goto("/inbox");
  // Within the collapse window, updates on the same task share one unread row (§8.1).
  await expect(
    page.locator('[data-testid="inbox-item"][data-unread="true"]').filter({ hasText: "MOB-21" }),
  ).not.toHaveCount(0);
  // The unanswered ask opens as the popup as soon as the app is open again.
  const popup = page.getByRole("dialog", { name: /asked for an update/ });
  await expect(popup).toBeVisible({ timeout: 10_000 });
  await popup.getByLabel("Progress").fill("60");
  await popup.getByLabel("Notes").fill("Back now");
  await popup.getByRole("button", { name: "Send update" }).click();
  await expect(popup).toBeHidden();

  // Mark all read clears the badge.
  await page.getByRole("button", { name: "Mark all read" }).click();
  await expect(page.getByTestId("unread-badge")).toHaveCount(0);
  await ctx.close();
  await mgrCtx.close();
});
