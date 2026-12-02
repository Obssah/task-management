#!/usr/bin/env node
/**
 * First-screen JavaScript budget (SPEC.md §12): at most 200 KB compressed per route.
 * Loads each route in Chromium, sums the gzip size of every script it fetched.
 */
import { gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";

const BASE = process.env.BUDGET_BASE_URL ?? "http://localhost:3000";
const LIMIT = Number(process.env.JS_BUDGET_KB ?? 200) * 1024;
const ROUTES = [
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
];

const browser = await chromium.launch();
let failed = false;
for (const route of ROUTES) {
  const page = await browser.newPage();
  const bodies = [];
  page.on("response", async (res) => {
    if (res.request().resourceType() === "script")
      bodies.push(res.body().catch(() => Buffer.alloc(0)));
  });
  await page.goto(BASE + route, { waitUntil: "networkidle" });
  const total = (await Promise.all(bodies)).reduce((n, b) => n + gzipSync(b).length, 0);
  const ok = total <= LIMIT;
  failed ||= !ok;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${route.padEnd(28)} ${(total / 1024).toFixed(1)} KB gzip (limit ${LIMIT / 1024} KB)`,
  );
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
