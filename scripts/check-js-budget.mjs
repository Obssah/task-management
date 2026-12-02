#!/usr/bin/env node
/**
 * First-screen JavaScript budget (SPEC.md §12): at most 200 KB compressed per route.
 * Loads each route (signed in, from .lighthouseci/perf.json) and sums the gzip size of every
 * script fetched until the network is idle. Stricter than "first screen" because background
 * prefetches are counted too.
 */
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";

const LIMIT = Number(process.env.JS_BUDGET_KB ?? 200) * 1024;
const perf = JSON.parse(readFileSync(".lighthouseci/perf.json", "utf8"));
const url = new URL(perf.base);
const cookies = perf.cookie.split("; ").map((c) => {
  const i = c.indexOf("=");
  return { name: c.slice(0, i), value: c.slice(i + 1), domain: url.hostname, path: "/" };
});

const browser = await chromium.launch();
const context = await browser.newContext();
await context.addCookies(cookies);
const publicContext = await browser.newContext();
let failed = false;
for (const target of [...perf.urls, ...perf.publicUrls]) {
  const page = await (perf.publicUrls.includes(target) ? publicContext : context).newPage();
  const bodies = [];
  page.on("response", (res) => {
    if (res.request().resourceType() === "script")
      bodies.push(res.body().catch(() => Buffer.alloc(0)));
  });
  const res = await page.goto(target, { waitUntil: "networkidle" });
  const total = (await Promise.all(bodies)).reduce((n, b) => n + gzipSync(b).length, 0);
  const ok = total <= LIMIT && res?.status() === 200;
  failed ||= !ok;
  const path = target.replace(perf.base, "");
  console.log(
    `${ok ? "ok  " : "FAIL"} ${path.slice(0, 48).padEnd(48)} ${(total / 1024).toFixed(1)} KB gzip (limit ${LIMIT / 1024} KB) status ${res?.status()}`,
  );
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
