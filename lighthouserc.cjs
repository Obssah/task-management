/**
 * Speed budgets (SPEC.md §12), enforced in CI (§13.2). A broken budget fails the build.
 * Mobile emulation with simulated 4G, the default Lighthouse profile.
 */
const PORT = process.env.LHCI_PORT ?? "3200";
const base = `http://localhost:${PORT}`;

module.exports = {
  ci: {
    collect: {
      startServerCommand: `pnpm start --port ${PORT}`,
      startServerReadyPattern: "Ready",
      url: [
        "/my-tasks",
        "/projects/p-web",
        "/projects/p-web?view=board",
        "/tasks/t-1",
        "/inbox",
        "/sign-in",
      ].map((p) => base + p),
      numberOfRuns: 3,
      settings: {
        chromeFlags: "--headless=new --no-sandbox",
        onlyCategories: ["performance", "accessibility", "best-practices"],
      },
    },
    assert: {
      assertions: {
        "largest-contentful-paint": [
          "error",
          { maxNumericValue: 2000, aggregationMethod: "median-run" },
        ],
        "cumulative-layout-shift": [
          "error",
          { maxNumericValue: 0.1, aggregationMethod: "median-run" },
        ],
        "total-blocking-time": ["error", { maxNumericValue: 200, aggregationMethod: "median-run" }],
        "categories:accessibility": ["error", { minScore: 0.95 }],
      },
    },
    upload: { target: "filesystem", outputDir: ".lighthouseci/reports" },
  },
};
