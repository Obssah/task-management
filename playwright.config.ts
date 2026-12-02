import { defineConfig, devices } from "@playwright/test";
import { stateFor } from "./tests/e2e/helpers";

const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "off",
    // Signed in as the Admin (Abebe) unless a test says otherwise.
    storageState: stateFor("admin"),
  },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        storageState: stateFor("admin"),
      },
      grepInvert: /@phone-only/,
    },
    {
      name: "mobile",
      use: { ...devices["Pixel 7"], storageState: stateFor("admin") },
      grep: /@mobile|@phone-only/,
    },
  ],
  webServer: {
    command: `pnpm start --port ${PORT}`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: { APP_URL: baseURL, AUTH_RATE_LIMIT: "off" },
  },
});
