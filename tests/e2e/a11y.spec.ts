import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/** Accessibility gate (SPEC.md §12, §13.2): every phase screen, light and dark. */
const SCREENS = [
  "/my-tasks",
  "/my-tasks?task=t-1",
  "/projects/p-web",
  "/projects/p-web?view=board",
  "/tasks/t-3",
  "/inbox",
  "/attention",
  "/timesheet",
  "/dashboard",
  "/admin",
  "/admin?section=users",
  "/gallery",
  "/sign-in",
];

for (const scheme of ["light", "dark"] as const) {
  test.describe(`axe ${scheme}`, () => {
    test.use({ colorScheme: scheme });
    for (const path of SCREENS) {
      test(`${path} has no accessibility violations @mobile`, async ({ page }) => {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        const results = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        const summary = results.violations.map(
          (v) => `${v.id}: ${v.nodes.length} × ${v.help} → ${v.nodes[0]?.target.join(" ")}`,
        );
        expect(summary).toEqual([]);
      });
    }
  });
}
