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
        "/attention",
        "/timesheet",
        "/dashboard",
        "/admin",
        "/sign-in",
      ].map((p) => base + p),
      numberOfRuns: 5,
      settings: {
        chromeFlags: "--headless=new --no-sandbox",
        onlyCategories: ["performance", "accessibility", "best-practices"],
      },
    },
    assert: {
      // Two passes over every URL: hard budgets (error) and early warnings (warn).
      assertMatrix: [
        {
          matchingUrlPattern: ".*",
          assertions: {
            "largest-contentful-paint": [
              "error",
              { maxNumericValue: 2000, aggregationMethod: "median-run" },
            ],
            "cumulative-layout-shift": [
              "error",
              { maxNumericValue: 0.1, aggregationMethod: "median-run" },
            ],
            // TBT is a noisy lab proxy for INP (§12 target: INP < 200 ms). Fail at 400 ms so a
            // real regression breaks the build but runner noise does not (DECISIONS D11).
            "total-blocking-time": [
              "error",
              { maxNumericValue: 400, aggregationMethod: "median-run" },
            ],
            "categories:accessibility": ["error", { minScore: 0.95 }],
          },
        },
        {
          matchingUrlPattern: ".*",
          assertions: {
            "total-blocking-time": [
              "warn",
              { maxNumericValue: 200, aggregationMethod: "median-run" },
            ],
          },
        },
      ],
    },
    upload: { target: "filesystem", outputDir: ".lighthouseci/reports" },
  },
};
