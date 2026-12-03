import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const AUTH_DIR = join(__dirname, ".auth");
export const PASSWORD = "demo-password-123";

export const USERS = {
  superadmin: "superadmin@demo.test",
  admin: "admin@demo.test",
  manager: "manager@demo.test",
  member: "member@demo.test",
  viewer: "viewer@demo.test",
  guest: "guest@demo.test",
} as const;
export type UserKey = keyof typeof USERS;

export const stateFor = (user: UserKey) => join(AUTH_DIR, `${user}.json`);

export interface Fixtures {
  projects: Record<string, string>; // key → id, e.g. WEB
  workspaces: Record<string, string>; // name → id, e.g. Product
  tasks: Record<string, string>; // task key → id, e.g. WEB-102
}

export function fixtures(): Fixtures {
  return JSON.parse(readFileSync(join(AUTH_DIR, "fixtures.json"), "utf8")) as Fixtures;
}

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s), for testing two-factor sign-in. */
export function totp(secretBase32: string, at = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secretBase32.replace(/=+$/, "").toUpperCase())
    bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString();
  return code.padStart(6, "0");
}

/** Comments and follow-ups load when scrolled into view (§12); bring them in first. */
export async function showComments(page: import("@playwright/test").Page) {
  await page.getByRole("heading", { name: "Comments" }).scrollIntoViewIfNeeded();
  await page.getByRole("region", { name: "Comments" }).waitFor();
}
