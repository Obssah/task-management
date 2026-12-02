import { expect, test } from "@playwright/test";
import { fixtures } from "./helpers";

test.describe("core flows (signed in as Admin)", () => {
  test("home goes to My Tasks with the user’s own open tasks", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/my-tasks$/);
    await expect(page.getByRole("heading", { name: "My Tasks" })).toBeVisible();
    for (const key of ["WEB-101", "MOB-22", "ONB-7"])
      await expect(page.getByRole("row", { name: new RegExp(key) })).toBeVisible();
    await expect(page.getByRole("row", { name: /WEB-104/ })).toHaveCount(0); // Done tasks are not listed
  });

  test("open a task in the side panel, then as a full page", async ({ page }) => {
    const fx = fixtures();
    await page.goto(`/projects/${fx.projects.WEB}`);
    await page.getByRole("row", { name: /WEB-102/ }).click();
    await expect(page).toHaveURL(new RegExp(`task=${fx.tasks["WEB-102"]}`));
    await expect(
      page.getByRole("heading", { level: 2, name: /Board view drag and drop/ }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Open as full page" }).click();
    await expect(page).toHaveURL(new RegExp(`/tasks/${fx.tasks["WEB-102"]}$`));
    await page.getByRole("link", { name: "Close task" }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${fx.projects.WEB}$`));
  });

  test("status change offers only allowed moves and is saved", async ({ page }) => {
    await page.goto(`/tasks/${fixtures().tasks["WEB-102"]}`);
    await page.getByRole("button", { name: /Status: To do/ }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem")).toHaveText([
      "Backlog",
      "In progress",
      "Blocked",
      "On hold",
      "Cancelled",
    ]);
    await menu.getByRole("menuitem", { name: "In progress" }).click();
    await expect(page.getByRole("button", { name: /Status: In progress/ })).toBeVisible();
    // Saved on the server: it survives a reload. Then move it back through the workflow.
    await expect(page.getByText(/moved to In progress/)).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: /Status: In progress/ }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: "To do" }).click();
    await expect(page.getByRole("button", { name: /Status: To do/ })).toBeVisible();
  });

  test("starting a second timer asks to switch", async ({ page }) => {
    const fx = fixtures();
    await page.goto(`/my-tasks?task=${fx.tasks["MOB-22"]}`);
    await page.getByRole("button", { name: "Start timer" }).click();
    await expect(page.getByRole("timer")).toContainText("MOB-22");
    await page.getByRole("row", { name: /WEB-101/ }).click(); // client-side navigation keeps the timer
    await page.getByRole("button", { name: "Start timer" }).click();
    const dialog = page.getByRole("dialog", { name: "Switch timer?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Switch timer" }).click();
    await expect(page.getByRole("timer")).toContainText("WEB-101");
    await page.getByRole("button", { name: "Stop timer" }).first().click();
    await expect(page.getByText("No timer running")).toBeVisible();
  });

  test("mandatory follow-up popup cannot be dismissed with Escape", async ({ page }) => {
    await page.goto("/inbox");
    await page.getByRole("button", { name: "Preview follow-up popup" }).click();
    const dialog = page.getByRole("dialog", { name: /asked for an update/ });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox").first().fill("Panel layout done");
    await dialog.getByRole("button", { name: "Send update" }).click();
    await expect(dialog).toBeHidden();
  });

  test("restricted content is a 404 identical to a missing page, even for an Admin (§2.2)", async ({
    page,
  }) => {
    const fx = fixtures();
    const missing = await page.goto("/projects/00000000-0000-4000-8000-00000000dead");
    expect(missing?.status()).toBe(404);
    const missingText = await page.getByRole("main").innerText();
    for (const url of [
      `/projects/${fx.projects.BRD}`,
      `/tasks/${fx.tasks["BRD-1"]}`,
      "/projects/not-a-uuid",
    ]) {
      const res = await page.goto(url);
      expect(res?.status(), url).toBe(404);
      expect(await page.getByRole("main").innerText()).toBe(missingText);
    }
    await expect(page.getByRole("navigation", { name: "Main" })).not.toContainText("Management");
  });

  test("navigation drawer on phones @phone-only", async ({ page }) => {
    await page.goto("/my-tasks");
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page.getByRole("dialog").getByRole("link", { name: "Web app" }).first().click();
    await expect(page).toHaveURL(/\/projects\//);
    await expect(page.getByRole("dialog")).toBeHidden();
  });
});
