#!/usr/bin/env node
/**
 * Post-deploy smoke tests (SPEC.md §13.4 step 4). Later phases add: sign in as a seed user,
 * start and stop a timer, receive a realtime event, restricted task 404 for a non-member.
 */
const app = process.env.APP_URL ?? "http://localhost:3000";
const rt = process.env.REALTIME_URL;
const checks = [
  ["web health", `${app}/api/health`, 200],
  ["My Tasks renders", `${app}/my-tasks`, 200],
  ["missing resource is 404", `${app}/projects/00000000-0000-0000-0000-000000000000`, 404],
  ...(rt ? [["realtime health", `${rt}/health`, 200]] : []),
];
let failed = false;
for (const [name, url, want] of checks) {
  let got = "error";
  try {
    got = (await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) })).status;
  } catch (e) {
    got = String(e);
  }
  const ok = got === want;
  failed ||= !ok;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${got} (want ${want})`);
}
process.exit(failed ? 1 : 0);
