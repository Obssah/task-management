import { expect, test } from "@playwright/test";
import { fixtures } from "./helpers";

/** Phase 8 (SPEC.md §10) through the real UI, API route and worker. Signed in as Admin. */
test.describe("integrations", () => {
  test("a personal token works against the API until it is revoked", async ({ page, request }) => {
    // Both projects (desktop and phone) sign in as the same Admin, so the name is per run.
    const name = `e2e script ${Date.now().toString(36)}`;
    await page.goto("/settings/developer");
    await page
      .getByRole("button", { name: /New token/ })
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: "New API token" });
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Create token" }).click();
    const value = await page.getByRole("textbox", { name: "API token" }).inputValue();
    expect(value).toMatch(/^tm_/);
    await page.getByRole("button", { name: "I’ve copied it" }).click();

    const auth = { authorization: `Bearer ${value}` };
    const me = await request.get("/api/v1/me", { headers: auth });
    expect(me.status()).toBe(200);
    expect((await me.json()).scopes).toEqual(["read"]);
    const ws = await request.get("/api/v1/workspaces", { headers: auth });
    expect((await ws.json()).data.map((w: { name: string }) => w.name)).toContain("Product");
    // Read-only: writing is refused.
    const write = await request.post("/api/v1/tasks", {
      headers: auth,
      data: { projectId: fixtures().projects.WEB, title: "nope" },
    });
    expect(write.status()).toBe(403);

    page.once("dialog", (d) => void d.accept());
    const tokens = page.getByRole("list", { name: "Your API tokens" });
    await tokens
      .getByRole("listitem")
      .filter({ hasText: name })
      .getByRole("button", { name: "Revoke" })
      .click();
    // The toast repeats the name, so look at the list itself.
    await expect(tokens.getByRole("listitem").filter({ hasText: name })).toHaveCount(0);
    expect((await request.get("/api/v1/me", { headers: auth })).status()).toBe(401);
  });

  test("a CSV import creates tasks through the worker", async ({ page }) => {
    const stamp = Date.now().toString(36);
    await page.goto(`/projects/${fixtures().projects.WEB}`);
    await page.getByRole("link", { name: "Import" }).click();
    await expect(page.getByRole("heading", { name: "Import into Web app" })).toBeVisible();
    await page.locator("input[type=file]").setInputFiles({
      name: "tasks.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        `Title,Priority,Due,Labels\nImported ${stamp} one,High,2026-12-20,imported\nImported ${stamp} two,,,\n`,
      ),
    });
    await expect(page.getByRole("cell", { name: `Imported ${stamp} one` })).toBeVisible();
    await page.getByRole("button", { name: "Import 2 tasks" }).click();
    // The worker picks the job up; the page refreshes while it runs.
    await expect(page.getByText("2 added")).toBeVisible({ timeout: 30_000 });
    await page.goto(`/projects/${fixtures().projects.WEB}`);
    await expect(
      page.getByRole("row", { name: new RegExp(`Imported ${stamp} one`) }),
    ).toBeVisible();
  });

  test("workspace managers see webhooks and automations; the API docs are generated", async ({
    page,
  }) => {
    await page.goto(`/workspaces/${fixtures().workspaces.Product}/settings`);
    await page.getByRole("link", { name: /Integrations and automations/ }).click();
    await expect(page.getByRole("heading", { name: "Webhooks and chat" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Automations" })).toBeVisible();
    await page.goto("/developers");
    await expect(page.getByText("/tasks/{taskId}").first()).toBeVisible();
    const doc = await page.request.get("/api/v1/openapi.json");
    expect((await doc.json()).openapi).toBe("3.1.0");
  });
});
