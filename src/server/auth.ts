/**
 * Authentication (SPEC.md §1.4) with Better Auth (DECISIONS D13).
 * - Invite-only: public sign-up is disabled; SSO may create a user only from a pending
 *   invitation for that email (and only if the org's domain allow-list permits it).
 * - SSO links to an existing account only when the provider reports a verified email.
 * - Account lockout after repeated failures, on top of per-IP rate limiting.
 * - Deactivated users cannot start a session.
 * - Sessions live in the database and are checked on every request (no cookie cache), so
 *   "sign out everywhere" and deactivation take effect immediately.
 */
import { createHash } from "node:crypto";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins/two-factor";
import { recordLogin } from "./activity";
import { recordEvent } from "./audit";
import { prisma } from "./db";
import { mailer } from "./mailer";
import { hashPassword, PASSWORD_MIN, verifyPassword } from "./passwords";

export const LOCKOUT = { maxFailures: 5, windowMs: 15 * 60_000 } as const;

const appUrl = process.env.APP_URL ?? "http://localhost:3000";

export function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function emailDomainAllowed(email: string, allowed: readonly string[]): boolean {
  if (allowed.length === 0) return true;
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  return allowed.some((d) => d.toLowerCase() === domain);
}

async function recentFailures(email: string): Promise<number> {
  const since = new Date(Date.now() - LOCKOUT.windowMs);
  const lastSuccess = await prisma.loginAttempt.findFirst({
    where: { email, success: true, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
  });
  return prisma.loginAttempt.count({
    where: { email, success: false, createdAt: { gte: lastSuccess?.createdAt ?? since } },
  });
}

const socialProviders = {
  ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? {
        google: {
          clientId: process.env.GOOGLE_CLIENT_ID,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        },
      }
    : {}),
  ...(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET
    ? {
        microsoft: {
          clientId: process.env.MICROSOFT_CLIENT_ID,
          clientSecret: process.env.MICROSOFT_CLIENT_SECRET,
          tenantId: process.env.MICROSOFT_TENANT_ID ?? "common",
        },
      }
    : {}),
};

export const enabledSsoProviders = Object.keys(socialProviders) as Array<"google" | "microsoft">;

export const auth = betterAuth({
  appName: "Tasks",
  baseURL: appUrl,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: [appUrl],
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  advanced: {
    cookiePrefix: "tm",
    useSecureCookies: appUrl.startsWith("https://"),
    database: { generateId: "uuid" },
  },
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: PASSWORD_MIN,
    maxPasswordLength: 128,
    password: { hash: hashPassword, verify: verifyPassword },
    resetPasswordTokenExpiresIn: 60 * 60,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await mailer.send({
        to: user.email,
        subject: "Reset your password",
        text: `Someone asked to reset the password for ${user.email}. If it was you, open this link within an hour:\n\n${url}\n\nIf it wasn’t you, ignore this email.`,
      });
    },
  },
  socialProviders,
  account: {
    // Link SSO to an existing account only on a provider-verified matching email (§1.4).
    accountLinking: { enabled: true, trustedProviders: [] },
  },
  user: {
    additionalFields: {
      orgId: { type: "string", required: false, input: false },
      orgRole: { type: "string", required: false, input: false },
      reportingManagerId: { type: "string", required: false, input: false },
      deactivatedAt: { type: "date", required: false, input: false },
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    cookieCache: { enabled: false },
  },
  rateLimit: {
    // On in production; AUTH_RATE_LIMIT=off only for the end-to-end suite, which signs in
    // dozens of times from one address. Account lockout stays on regardless.
    enabled:
      process.env.AUTH_RATE_LIMIT === "off"
        ? false
        : process.env.NODE_ENV === "production" || process.env.AUTH_RATE_LIMIT === "on",
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/email": { window: 60, max: 10 },
      "/request-password-reset": { window: 60, max: 5 },
      "/two-factor/verify-totp": { window: 60, max: 10 },
    },
  },
  databaseHooks: {
    user: {
      create: {
        // Only reached by SSO: email/password sign-up is disabled and invitations create
        // users directly. No invitation → no account.
        before: async (user) => {
          const email = user.email.toLowerCase();
          const invitation = await prisma.invitation.findFirst({
            where: { email, status: "PENDING", expiresAt: { gt: new Date() } },
            include: { org: true },
            orderBy: { createdAt: "desc" },
          });
          if (!invitation || !emailDomainAllowed(email, invitation.org.allowedEmailDomains)) {
            throw new APIError("FORBIDDEN", {
              message: "This workspace is invite-only. Ask an admin to invite you.",
            });
          }
          return {
            data: {
              ...user,
              email,
              name: user.name || invitation.name,
              orgId: invitation.orgId,
              orgRole: invitation.orgRole,
              reportingManagerId: invitation.reportingManagerId,
            },
          };
        },
        after: async (user) => {
          await prisma.invitation.updateMany({
            where: { email: user.email.toLowerCase(), status: "PENDING" },
            data: { status: "ACCEPTED", acceptedAt: new Date() },
          });
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          const user = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { deactivatedAt: true },
          });
          if (!user || user.deactivatedAt) {
            throw new APIError("FORBIDDEN", { message: "This account has been deactivated." });
          }
        },
      },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-in/email") return;
      const email = String(
        (ctx.body as { email?: unknown } | undefined)?.email ?? "",
      ).toLowerCase();
      if (email && (await recentFailures(email)) >= LOCKOUT.maxFailures) {
        throw new APIError("TOO_MANY_REQUESTS", {
          message: "Too many failed attempts. Try again in 15 minutes, or reset your password.",
        });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      // §6.3: logins and logouts are audited, with IP and device for Admins.
      const ip = ctx.request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
      const userAgent = ctx.request?.headers.get("user-agent") ?? null;
      const newSession = ctx.context.newSession;
      if (newSession && !isAPIError(ctx.context.returned)) {
        const u = await prisma.user.findUnique({
          where: { id: newSession.user.id },
          select: { orgId: true },
        });
        if (u) {
          await prisma.$transaction(async (tx) => {
            await recordLogin(tx, u.orgId, newSession.user.id);
            await recordEvent(tx, {
              orgId: u.orgId,
              actorId: newSession.user.id,
              action: "auth.login",
              entityType: "user",
              entityId: newSession.user.id,
              changes: { method: ctx.path },
              source: "WEB",
              ip,
              userAgent,
            });
          });
        }
      }
      if (
        (ctx.path === "/two-factor/enable" || ctx.path === "/two-factor/disable") &&
        !isAPIError(ctx.context.returned)
      ) {
        const userId = ctx.context.session?.user.id;
        const u = userId
          ? await prisma.user.findUnique({ where: { id: userId }, select: { orgId: true } })
          : null;
        if (u && userId) {
          await prisma.$transaction((tx) =>
            recordEvent(tx, {
              orgId: u.orgId,
              actorId: userId,
              action:
                ctx.path === "/two-factor/enable" ? "auth.2fa_enable_started" : "auth.2fa_disable",
              entityType: "user",
              entityId: userId,
              source: "WEB",
              ip,
              userAgent,
            }),
          );
        }
      }
      if (ctx.path !== "/sign-in/email") return;
      const email = String(
        (ctx.body as { email?: unknown } | undefined)?.email ?? "",
      ).toLowerCase();
      if (!email) return;
      const returned = ctx.context.returned;
      const failed = isAPIError(returned) && returned.statusCode === 401;
      await prisma.loginAttempt.create({ data: { email, ip, success: !failed } });
    }),
  },
  plugins: [twoFactor({ issuer: "Tasks" }), nextCookies()],
});

export type Auth = typeof auth;
