#!/usr/bin/env node
/**
 * Smoke tests after a deploy or restore (SPEC.md §13.4 step 4, §13.6).
 *
 *   APP_URL=https://… [SMOKE_EMAIL=… SMOKE_PASSWORD=…] [REALTIME_URL=…] node scripts/smoke.mjs
 *
 * Signed out: health, the sign-in page, and that app pages redirect to sign-in. With a smoke
 * account: sign in through the real auth API, My Tasks renders, and an unknown project is 404.
 */
const app = process.env.APP_URL ?? "http://localhost:3000";
const rt = process.env.REALTIME_URL;
const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;

const req = (path, init = {}) =>
  fetch(`${app}${path}`, { redirect: "manual", signal: AbortSignal.timeout(10_000), ...init });

let cookie = "";
const checks = [
  ["web health", () => req("/api/health"), 200],
  ["sign-in page renders", () => req("/sign-in"), 200],
  ["app pages need sign-in", () => req("/my-tasks"), 307],
  ...(rt ? [["realtime health", () => fetch(`${rt}/health`), 200]] : []),
];
if (email && password) {
  checks.push(
    [
      "sign in",
      async () => {
        const r = await req("/api/auth/sign-in/email", {
          method: "POST",
          headers: { "content-type": "application/json", origin: app },
          body: JSON.stringify({ email, password }),
        });
        cookie = r.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .join("; ");
        return r;
      },
      200,
    ],
    ["My Tasks renders", () => req("/my-tasks", { headers: { cookie } }), 200],
    [
      "unknown project is 404",
      () => req("/projects/00000000-0000-0000-0000-000000000000", { headers: { cookie } }),
      404,
    ],
  );
}

let failed = false;
for (const [name, run, want] of checks) {
  let got;
  try {
    got = (await run()).status;
  } catch (e) {
    got = String(e);
  }
  const ok = got === want;
  failed ||= !ok;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${got} (want ${want})`);
}
if (!email) console.log("(signed-in checks skipped: set SMOKE_EMAIL and SMOKE_PASSWORD)");
process.exit(failed ? 1 : 0);
