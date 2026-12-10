import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { fixtures, stateFor } from "./helpers";

/** Accessibility gate (SPEC.md §12, §13.2): every screen, light and dark, desktop and phone. */
async function check(page: Page, path: string) {
  const res = await page.goto(path);
  expect(res?.status(), path).toBeLessThan(400);
  await page.waitForLoadState("networkidle");
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const summary = results.violations.map(
    (v) => `${v.id}: ${v.nodes.length} × ${v.help} → ${v.nodes[0]?.target.join(" ")}`,
  );
  expect(summary, path).toEqual([]);
}

const signedIn = () => {
  const fx = fixtures();
  return [
    "/my-tasks",
    `/my-tasks?task=${fx.tasks["WEB-101"]}`,
    `/projects/${fx.projects.WEB}`,
    `/projects/${fx.projects.WEB}?view=board`,
    `/projects/${fx.projects.WEB}?view=list`,
    `/projects/${fx.projects.WEB}?view=calendar`,
    `/projects/${fx.projects.WEB}?view=timeline`,
    "/my-tasks?scope=assigned-by-me",
    "/trash",
    `/workspaces/${fx.workspaces.Product}/settings`,
    `/tasks/${fx.tasks["WEB-103"]}`,
    "/inbox",
    "/attention",
    "/timesheet",
    "/attendance",
    "/attendance/phone",
    "/attendance/team",
    "/attendance/review",
    "/dashboard",
    "/dashboard?scope=me&range=custom&from=2026-09-01&to=2026-11-30",
    "/scorecard",
    "/admin?section=scorecards",
    "/admin?section=users",
    "/admin?section=workspaces",
    "/admin?section=tracking",
    "/admin?section=attendance",
    "/admin?section=activity",
    "/admin?section=audit",
    "/settings/my-data",
    "/settings/security",
    "/settings/notifications",
    "/settings/developer",
    "/developers",
    "/admin?section=integrations",
    `/workspaces/${fx.workspaces.Product}/settings/integrations`,
    `/projects/${fx.projects.WEB}/import`,
    `/tasks/${fx.tasks["WEB-101"]}`,
    "/gallery",
  ];
};
const SIGNED_OUT = [
  "/privacy",
  "/sign-in",
  "/forgot-password",
  "/reset-password",
  "/invite/not-a-real-token",
  "/display/not-a-real-token",
];

for (const scheme of ["light", "dark"] as const) {
  test.describe(`axe ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("signed-in screens @mobile", async ({ page }) => {
      // One test over ~40 pages (ids exist only after global setup, so they can't be split).
      test.setTimeout(300_000);
      for (const path of signedIn()) await check(page, path);
    });

    test.describe("Super Admin screens", () => {
      test.use({ storageState: stateFor("superadmin") });
      test("security settings @mobile", async ({ page }) => {
        await check(page, "/admin?section=security");
      });
    });

    test.describe("signed out", () => {
      test.use({ storageState: { cookies: [], origins: [] } });
      test("account screens @mobile", async ({ page }) => {
        for (const path of SIGNED_OUT) await check(page, path);
      });
    });
  });
}
