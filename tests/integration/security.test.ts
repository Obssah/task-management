/**
 * Release 1 security checks that need Redis or the server modules (SPEC.md §12).
 * Needs Redis (REDIS_URL).
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildCsp } from "@/lib/csp";
import { csv } from "@/lib/xlsx";
import { isPushServiceUrl } from "@/lib/push-endpoint";
import { envProblems } from "@/server/env-check";
import { allow, LIMITS } from "@/server/rate-limit";

process.env.REDIS_URL ??= "redis://localhost:6379";

describe("rate limits", () => {
  it("allow up to the limit per person per minute, then refuse", async () => {
    const user = randomUUID();
    const now = Date.UTC(2027, 0, 4, 10, 0, 5);
    const results = [];
    for (let i = 0; i < LIMITS.export + 2; i++) results.push(await allow("export", user, now));
    expect(results.filter(Boolean)).toHaveLength(LIMITS.export);
    expect(results.at(-1)).toBe(false);
    // Someone else is not affected, and the next minute starts afresh.
    expect(await allow("export", randomUUID(), now)).toBe(true);
    expect(await allow("export", user, now + 60_000)).toBe(true);
  });
});

describe("content security policy", () => {
  it("only runs scripts with the request's nonce and allows the realtime gateway", () => {
    const csp = buildCsp("abc123", { realtimeUrl: "https://rt.example.com/socket" });
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("connect-src 'self' https://rt.example.com wss://rt.example.com");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });
});

describe("CSV exports", () => {
  it("neutralise spreadsheet formulas in any cell", () => {
    const out = csv([['=HYPERLINK("http://x")', "+1", "-2", "@SUM(A1)", "plain", 3]]);
    expect(out).toBe(`"'=HYPERLINK(""http://x"")","'+1","'-2","'@SUM(A1)",plain,3\r\n`);
  });
});

describe("deployed services refuse placeholder secrets", () => {
  const good = {
    APP_URL: "https://tasks.example.org",
    REALTIME_SECRET: "q".repeat(20) + "Z7x9w2v8u1t5s3r4",
    BETTER_AUTH_SECRET: "p".repeat(20) + "A1b2C3d4E5f6G7h8",
    INTEGRATION_SECRET: "k".repeat(20) + "M9n8B7v6C5x4Z3a2",
    DATABASE_URL: "postgresql://db/app",
    REDIS_URL: "redis://redis:6379",
  };
  it("accepts a complete configuration and ignores local http runs", () => {
    expect(envProblems(good)).toEqual([]);
    expect(envProblems({ APP_URL: "http://localhost:3000" })).toEqual([]);
  });
  it("names each missing or placeholder value", () => {
    const bad = envProblems({
      ...good,
      REALTIME_SECRET: "dev-only-change-me",
      BETTER_AUTH_SECRET: undefined,
      INTEGRATION_SECRET: "dev-only-change-me-integration-secret",
      AUTH_RATE_LIMIT: "off",
    });
    expect(bad).toHaveLength(4);
    expect(bad.join(" ")).toMatch(
      /REALTIME_SECRET.*BETTER_AUTH_SECRET.*INTEGRATION_SECRET.*AUTH_RATE_LIMIT/,
    );
  });
  it("the worker needs the integration secret to deliver webhooks; the gateway doesn't", () => {
    const { INTEGRATION_SECRET: _unused, ...rest } = good;
    void _unused;
    expect(envProblems(rest, "worker")).toEqual(["INTEGRATION_SECRET is not set"]);
    expect(envProblems(rest, "realtime")).toEqual([]);
  });
  it("a previous realtime secret, while a key changes, must be strong and different", () => {
    const previous = "r".repeat(20) + "P4o3I2u1Y0t9R8e7";
    expect(envProblems({ ...good, REALTIME_SECRET_PREVIOUS: previous }, "realtime")).toEqual([]);
    expect(
      envProblems({ ...good, REALTIME_SECRET_PREVIOUS: "dev-only-change-me" }, "realtime"),
    ).toEqual([
      "REALTIME_SECRET_PREVIOUS looks like a placeholder; use at least 32 random characters",
    ]);
    expect(
      envProblems({ ...good, REALTIME_SECRET_PREVIOUS: good.REALTIME_SECRET }, "realtime"),
    ).toEqual(["REALTIME_SECRET_PREVIOUS is the same as REALTIME_SECRET"]);
    // Only the gateway verifies tokens; web and worker ignore it.
    expect(envProblems({ ...good, REALTIME_SECRET_PREVIOUS: "short" }, "web")).toEqual([]);
  });
});

describe("push endpoints", () => {
  it("accept only the browser vendors' push services", () => {
    for (const ok of [
      "https://fcm.googleapis.com/fcm/send/abc:def",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAA",
      "https://wns2-par02p.notify.windows.com/w/?token=x",
      "https://web.push.apple.com/QJ3kL",
    ])
      expect(isPushServiceUrl(ok), ok).toBe(true);
    for (const bad of [
      "https://169.254.169.254/latest/meta-data",
      "https://localhost/hook",
      "http://fcm.googleapis.com/fcm/send/x",
      "https://fcm.googleapis.com.evil.example/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "not a url",
    ])
      expect(isPushServiceUrl(bad), bad).toBe(false);
  });
});
