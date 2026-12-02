/**
 * Speed budgets (SPEC.md §12), enforced in CI (§13.2). A broken budget fails the build.
 * Needs a running server and `node scripts/perf-prep.mjs` first (sign-in cookie + real URLs).
 * Mobile emulation with simulated 4G, the default Lighthouse profile.
 */
// Lighthouse CI loads this file with require(), so it stays CommonJS.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readFileSync } = require("node:fs");

const perf = JSON.parse(readFileSync(".lighthouseci/perf.json", "utf8"));
// LHCI_SET=public measures signed-out pages without the session cookie (Lighthouse does not
// re-send an extra Cookie header across redirects, so the two sets run separately).
const isPublic = process.env.LHCI_SET === "public";

module.exports = {
  ci: {
    collect: {
      url: isPublic ? perf.publicUrls : perf.urls,
      numberOfRuns: 5,
      settings: {
        chromeFlags: "--headless=new --no-sandbox",
        onlyCategories: ["performance", "accessibility", "best-practices"],
        ...(isPublic ? {} : { extraHeaders: JSON.stringify({ Cookie: perf.cookie }) }),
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
    upload: {
      target: "filesystem",
      outputDir: isPublic ? ".lighthouseci/reports-public" : ".lighthouseci/reports",
    },
  },
};
