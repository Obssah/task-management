/** WORKPLAN L7: the production bootstrap creates the organisation and invites its Super Admin. */
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bootstrapInputProblem, bootstrapOrganisation } from "@/server/bootstrap";
import { acceptInvitation, findOpenInvitation } from "@/server/invitations";

const prisma = new PrismaClient();
afterAll(() => prisma.$disconnect());

const input = (over: Partial<Parameters<typeof bootstrapOrganisation>[0]> = {}) => ({
  orgName: "Bootstrap Co",
  timezone: "Africa/Addis_Ababa",
  email: `Owner-${randomUUID()}@Bootstrap.test`,
  name: "First Owner",
  ...over,
});

beforeAll(async () => {
  // The shared test database normally holds other organisations already; make sure it does.
  if ((await prisma.organization.count()) === 0)
    await prisma.organization.create({ data: { name: `bootstrap-${randomUUID()}` } });
});

describe("production bootstrap", () => {
  it("refuses once any organisation exists, and writes nothing", async () => {
    const before = await prisma.organization.count();
    const r = await bootstrapOrganisation(input());
    expect(r).toEqual({ ok: false, error: expect.stringContaining("already exists") });
    expect(await prisma.organization.count()).toBe(before);
  });

  it("creates the organisation and a Super Admin invitation that no person sent", async () => {
    const i = input();
    const r = await bootstrapOrganisation(i, { onlyIfEmpty: false });
    if (!r.ok) throw new Error(r.error);

    const org = await prisma.organization.findUniqueOrThrow({ where: { id: r.orgId } });
    expect(org).toMatchObject({ name: "Bootstrap Co", timezone: "Africa/Addis_Ababa" });

    const inv = await prisma.invitation.findUniqueOrThrow({ where: { id: r.invitationId } });
    expect(inv).toMatchObject({
      orgId: r.orgId,
      email: i.email.toLowerCase(),
      orgRole: "SUPER_ADMIN",
      status: "PENDING",
      invitedById: null,
    });
    expect(inv.tokenHash).not.toContain(r.token);
    const days = (inv.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    const audit = await prisma.auditLog.findMany({ where: { orgId: r.orgId } });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: "invitation.create",
      actorId: null,
      source: "SYSTEM",
      entityId: r.invitationId,
    });
  });

  it("the printed link works on the normal invitation page and makes a Super Admin", async () => {
    const i = input();
    const r = await bootstrapOrganisation(i, { onlyIfEmpty: false });
    if (!r.ok) throw new Error(r.error);
    expect((await findOpenInvitation(r.token))?.id).toBe(r.invitationId);

    const accepted = await acceptInvitation(r.token, "First Owner", "a long enough password");
    expect(accepted).toEqual({ email: i.email.toLowerCase() });
    const user = await prisma.user.findUniqueOrThrow({ where: { email: i.email.toLowerCase() } });
    expect(user).toMatchObject({
      orgId: r.orgId,
      orgRole: "SUPER_ADMIN",
      emailVerified: true,
      timezone: "Africa/Addis_Ababa",
    });
    // Single use.
    expect(await findOpenInvitation(r.token)).toBeNull();
  });

  it("refuses an email that already has an account", async () => {
    const i = input();
    const first = await bootstrapOrganisation(i, { onlyIfEmpty: false });
    if (!first.ok) throw new Error(first.error);
    await acceptInvitation(first.token, "First Owner", "a long enough password");
    const orgs = await prisma.organization.count();
    expect(await bootstrapOrganisation(i, { onlyIfEmpty: false })).toEqual({
      ok: false,
      error: "Someone with that email already has an account.",
    });
    expect(await prisma.organization.count()).toBe(orgs);
  });

  it("checks its input before touching the database", () => {
    expect(bootstrapInputProblem(input())).toBeNull();
    expect(bootstrapInputProblem(input({ orgName: "  " }))).toMatch(/name/);
    expect(bootstrapInputProblem(input({ timezone: "Mars/Olympus" }))).toMatch(/time zone/);
    expect(bootstrapInputProblem(input({ email: "not-an-email" }))).toMatch(/email/);
    expect(bootstrapInputProblem(input({ name: "x".repeat(101) }))).toMatch(/name/);
  });
});
