/**
 * §1.4 account rules, exercised through the real auth handler and database.
 * Uses the demo seed (pnpm db:seed --reset) for credentials.
 */
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { auth, emailDomainAllowed, LOCKOUT, tokenHash } from "@/server/auth";

const prisma = new PrismaClient();
const PASSWORD = "demo-password-123";
const APP = process.env.APP_URL ?? "http://localhost:3000";
/** A real HTTP request through the same handler the app mounts at /api/auth. */
const post = (path: string, body: unknown) =>
  auth.handler(
    new Request(`${APP}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: APP },
      body: JSON.stringify(body),
    }),
  );
const signIn = (email: string, password: string) => post("/sign-in/email", { email, password });

afterAll(() => prisma.$disconnect());

describe("sign-in", () => {
  beforeEach(async () => {
    await prisma.loginAttempt.deleteMany({ where: { email: { endsWith: "@demo.test" } } });
    await prisma.user.updateMany({
      where: { email: "member@demo.test" },
      data: { deactivatedAt: null },
    });
  });

  it("accepts the right password and stores Argon2id hashes", async () => {
    const res = await signIn("member@demo.test", PASSWORD);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/tm\.session_token=/);
    const account = await prisma.account.findFirst({
      where: { providerId: "credential", user: { email: "member@demo.test" } },
    });
    expect(account?.password).toMatch(/^\$argon2id\$/);
  });

  it("rejects a wrong password without saying which part was wrong", async () => {
    const res = await signIn("member@demo.test", "wrong-password-123");
    expect(res.status).toBe(401);
    const unknown = await signIn("nobody@demo.test", "wrong-password-123");
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toEqual(
      await (await signIn("member@demo.test", "wrong-password-123")).json(),
    );
  });

  it(`locks the account after ${LOCKOUT.maxFailures} failures, even with the right password`, async () => {
    for (let i = 0; i < LOCKOUT.maxFailures; i++)
      expect((await signIn("member@demo.test", "nope-nope-nope")).status).toBe(401);
    const locked = await signIn("member@demo.test", PASSWORD);
    expect(locked.status).toBe(429);
    expect((await locked.json()).message).toMatch(/Too many failed attempts/);
    // Other accounts are unaffected.
    expect((await signIn("admin@demo.test", PASSWORD)).status).toBe(200);
  });

  it("refuses deactivated users", async () => {
    await prisma.user.update({
      where: { email: "member@demo.test" },
      data: { deactivatedAt: new Date() },
    });
    const res = await signIn("member@demo.test", PASSWORD);
    expect(res.status).toBe(403);
  });
});

describe("invite-only", () => {
  it("public sign-up is disabled", async () => {
    const res = await post("/sign-up/email", {
      email: `x-${randomUUID()}@demo.test`,
      password: "long-enough-password",
      name: "X",
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("SSO cannot create a user without a pending invitation", async () => {
    const before = auth.options.databaseHooks?.user?.create?.before;
    expect(before).toBeDefined();
    const user = {
      id: randomUUID(),
      email: `sso-${randomUUID()}@example.com`,
      name: "SSO",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await expect(before!(user)).rejects.toThrow(/invite-only/);
  });

  it("SSO with a pending invitation gets the invited org and role", async () => {
    const before = auth.options.databaseHooks!.user!.create!.before!;
    const org = await prisma.organization.findFirstOrThrow({ where: { name: "Demo Company" } });
    const inviter = await prisma.user.findFirstOrThrow({
      where: { email: "superadmin@demo.test" },
    });
    const email = `sso-${randomUUID()}@demo.test`;
    await prisma.invitation.create({
      data: {
        orgId: org.id,
        email,
        name: "Invited",
        orgRole: "ADMIN",
        tokenHash: tokenHash(randomUUID()),
        invitedById: inviter.id,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const result = await before({
      id: randomUUID(),
      email,
      name: "",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(result).toMatchObject({ data: { orgId: org.id, orgRole: "ADMIN", name: "Invited" } });
  });

  it("domain allow-list", () => {
    expect(emailDomainAllowed("a@company.com", [])).toBe(true);
    expect(emailDomainAllowed("a@company.com", ["company.com"])).toBe(true);
    expect(emailDomainAllowed("a@COMPANY.com", ["company.com"])).toBe(true);
    expect(emailDomainAllowed("a@evil.com", ["company.com"])).toBe(false);
  });
});
