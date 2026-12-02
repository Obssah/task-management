import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { PASSWORD, stateFor, totp, USERS } from "./helpers";

const signedOut = { cookies: [], origins: [] };

async function fillSignIn(page: Page, email: string, password: string) {
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe("signed out", () => {
  test.use({ storageState: signedOut });

  test("app pages send you to sign-in and back to where you were", async ({ page }) => {
    await page.goto("/timesheet");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Ftimesheet/);
    await fillSignIn(page, USERS.viewer, PASSWORD);
    await expect(page).toHaveURL(/\/timesheet$/);
  });

  test("a wrong password gets a plain, non-revealing message", async ({ page }) => {
    await page.goto("/sign-in");
    await fillSignIn(page, USERS.viewer, "not the password");
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveText(
      "Email or password is incorrect.",
    );
  });

  test("an external ?next= is ignored (no open redirect)", async ({ page }) => {
    await page.goto("/sign-in?next=https://evil.example/");
    await fillSignIn(page, USERS.viewer, PASSWORD);
    await expect(page).toHaveURL(/\/my-tasks$/);
  });

  test("forgot password never reveals whether an account exists", async ({ page }) => {
    await page.goto("/forgot-password");
    await page.getByLabel("Work email").fill(`nobody-${randomUUID()}@demo.test`);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByRole("status")).toContainText("If an account exists");
  });

  test("a bad invitation link explains itself", async ({ page }) => {
    await page.goto("/invite/not-a-real-token");
    await expect(page.getByRole("heading", { name: "This invitation doesn’t work" })).toBeVisible();
  });
});

test.describe("account lifecycle", () => {
  test.describe.configure({ mode: "serial" });

  test("invite → accept → 2FA → sign in with a code → deactivate ends the session", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const email = `e2e-${randomUUID().slice(0, 8)}@demo.test`;
    const newPassword = "a long and memorable passphrase";

    // Admin invites.
    const adminCtx = await browser.newContext({ storageState: stateFor("admin") });
    const admin = await adminCtx.newPage();
    await admin.goto("/admin?section=users");
    await admin.getByRole("button", { name: "Invite people" }).click();
    const invite = admin.getByRole("dialog", { name: "Invite someone" });
    await invite.getByLabel("Email").fill(email);
    await invite.getByLabel("Name").fill("Eden Tadesse");
    await invite.getByLabel("Reports to").selectOption({ label: "Sara Tesfaye" });
    await invite.getByRole("button", { name: "Send invitation" }).click();
    const link = await admin.getByLabel("Invitation link").inputValue();
    expect(link).toMatch(/\/invite\//);
    await admin.getByRole("button", { name: "Done" }).click();
    await expect(
      admin.getByRole("region", { name: /Pending invitations|People/ }).first(),
    ).toBeVisible();

    // The new person accepts and lands in the app.
    const userCtx = await browser.newContext({ storageState: signedOut });
    const user = await userCtx.newPage();
    await user.goto(link);
    await user.getByLabel("New password").fill(newPassword);
    await user.getByLabel("Repeat password").fill(newPassword);
    await user.getByRole("button", { name: "Create account" }).click();
    await expect(user).toHaveURL(/\/my-tasks$/);
    await expect(
      user.getByRole("link", { name: /Account settings for Eden Tadesse/ }),
    ).toBeVisible();

    // The link is single-use.
    const again = await (await browser.newContext({ storageState: signedOut })).newPage();
    await again.goto(link);
    await expect(
      again.getByRole("heading", { name: "This invitation doesn’t work" }),
    ).toBeVisible();

    // Set up 2FA.
    await user.goto("/settings/security");
    await user.getByRole("button", { name: "Set up" }).click();
    await user.getByLabel("Confirm your password").fill(newPassword);
    await user.getByRole("button", { name: "Continue" }).click();
    const secret = (await user.locator("code").innerText()).trim();
    await user.getByLabel("6-digit code from the app").fill(totp(secret));
    await user.getByRole("button", { name: "Turn on" }).click();
    await expect(user.getByText("Save these recovery codes now")).toBeVisible();
    await user.getByRole("button", { name: "I’ve saved them" }).click();
    await expect(user.getByRole("heading", { name: /Two-factor authentication/ })).toContainText(
      "On",
    );

    // Sign out, then sign in: password, then a code.
    await user.getByRole("button", { name: "Sign out", exact: true }).first().click();
    await expect(user).toHaveURL(/\/sign-in/);
    await fillSignIn(user, email, newPassword);
    const codeField = user.getByLabel("6-digit code from your authenticator app");
    await expect(codeField).toBeVisible();
    // A code is accepted once; wait for the next 30-second window to avoid reuse.
    await user.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
    await codeField.fill(totp(secret));
    await user.getByRole("button", { name: "Verify" }).click();
    await expect(user).toHaveURL(/\/my-tasks$/);

    // Admin deactivates; the open session stops working at once.
    await admin.goto("/admin?section=users");
    await admin
      .getByRole("row", { name: /Eden Tadesse/ })
      .getByRole("button", { name: "Deactivate" })
      .click();
    await admin.getByRole("dialog").getByRole("button", { name: "Deactivate" }).click();
    await expect(admin.getByRole("row", { name: /Eden Tadesse/ })).toContainText("Deactivated");
    await user.goto("/my-tasks");
    await expect(user).toHaveURL(/\/sign-in/);
    await fillSignIn(user, email, newPassword);
    await expect(user.getByRole("alert").filter({ hasText: /\S/ })).toContainText(/deactivated/i);
  });
});
