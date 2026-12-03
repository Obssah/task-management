/**
 * Encryption at rest for integration secrets (webhook URLs and signing secrets, chat URLs):
 * AES-256-GCM with a key derived from INTEGRATION_SECRET. A database dump alone can't post to
 * a customer's Slack or forge their webhook signatures.
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

function key(): Buffer {
  const secret = process.env.INTEGRATION_SECRET;
  if (!secret) {
    if (process.env.APP_URL?.startsWith("https://"))
      throw new Error("INTEGRATION_SECRET is not set");
  }
  return Buffer.from(
    hkdfSync("sha256", secret ?? "dev-only-integration-secret", "", "integrations v1", 32),
  );
}

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [
    "v1",
    iv.toString("base64url"),
    c.getAuthTag().toString("base64url"),
    body.toString("base64url"),
  ].join(".");
}

export function open(sealed: string): string {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("Unreadable secret");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}
