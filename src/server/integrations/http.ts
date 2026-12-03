/**
 * Outgoing HTTP for webhooks and chat (SPEC.md §10, OWASP A10). Only HTTPS, no credentials in
 * the URL, no redirects, a short timeout, and never to a private, loopback or link-local
 * address. The address check runs inside the socket's own DNS lookup, so a name that resolves
 * to a public address when saved and a private one later (DNS rebinding) is still refused.
 */
import { createHmac } from "node:crypto";
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["2001:db8::", 32],
  ["64:ff9b::", 96],
] as const)
  blocked.addSubnet(net, bits, "ipv6");

export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 0) return true;
  if (v === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
    if (mapped) return blocked.check(mapped[1]!, "ipv4");
    return blocked.check(ip, "ipv6");
  }
  return blocked.check(ip, "ipv4");
}

export type HookKindName = "WEBHOOK" | "SLACK" | "TEAMS";

/** Validate a URL before saving it. Returns the host for display, or a readable error. */
export function checkHookUrl(
  kind: HookKindName,
  raw: string,
): { ok: true; url: string; host: string } | { ok: false; error: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, error: "Enter a full URL starting with https://." };
  }
  if (u.protocol !== "https:") return { ok: false, error: "The URL must start with https://." };
  if (u.username || u.password)
    return { ok: false, error: "Put credentials in the signing secret, not in the URL." };
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal"))
    return { ok: false, error: "The URL must be reachable on the public internet." };
  if (isIP(host) && isPrivateAddress(host))
    return { ok: false, error: "The URL must be reachable on the public internet." };
  if (kind === "SLACK" && !(host === "hooks.slack.com" && u.pathname.startsWith("/services/")))
    return {
      ok: false,
      error: "Paste a Slack incoming webhook URL (https://hooks.slack.com/services/…).",
    };
  if (
    kind === "TEAMS" &&
    !(
      host.endsWith(".webhook.office.com") ||
      host.endsWith(".logic.azure.com") ||
      host.endsWith(".powerplatform.com")
    )
  )
    return { ok: false, error: "Paste a Teams incoming webhook or Workflows URL." };
  return { ok: true, url: u.toString(), host };
}

/** "v1=" + hex HMAC-SHA256 of "<timestamp>.<body>" (documented in the OpenAPI document). */
export function signature(secret: string, timestamp: number, body: string) {
  return `v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

function guardedLookup(
  hostname: string,
  options: LookupOptions,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | LookupAddress[],
    family?: number,
  ) => void,
) {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "");
    const list = addresses as LookupAddress[];
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) {
      const e = new Error(`${hostname} resolves to a private address`) as NodeJS.ErrnoException;
      e.code = "EPRIVATE";
      return callback(e, "");
    }
    if (options.all) return callback(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
}

export interface PostResult {
  status: number | null;
  error?: string;
}
export type Poster = (
  url: string,
  body: string,
  headers: Record<string, string>,
) => Promise<PostResult>;

const TIMEOUT_MS = 10_000;

/** POST a JSON body. Never throws: network failures come back as { status: null, error }. */
export const safePost: Poster = (url, body, headers) =>
  new Promise((resolve) => {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return resolve({ status: null, error: "invalid URL" });
    }
    if (u.protocol !== "https:") return resolve({ status: null, error: "not https" });
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && isPrivateAddress(host))
      return resolve({ status: null, error: "private address" });
    const req = request(
      u,
      {
        method: "POST",
        timeout: TIMEOUT_MS,
        lookup: guardedLookup as never,
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body).toString(),
          "user-agent": "TaskManagement-Webhooks/1",
          ...headers,
        },
      },
      (res) => {
        // Read and discard at most 64 KB; we only need the status.
        let seen = 0;
        res.on("data", (c: Buffer) => {
          seen += c.length;
          if (seen > 65_536) res.destroy();
        });
        res.on("end", () => resolve({ status: res.statusCode ?? null }));
        res.on("close", () => resolve({ status: res.statusCode ?? null }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", (e) => resolve({ status: null, error: String(e.message).slice(0, 300) }));
    req.end(body);
  });
