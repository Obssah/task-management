import type { Metadata } from "next";
import { headers } from "next/headers";
import { LogOut, Monitor, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/misc";
import { auth } from "@/server/auth";
import { prisma } from "@/server/db";
import { requireUser } from "@/server/session";
import { revokeSessionAction, signOutAction, signOutEverywhereAction } from "./actions";
import { TwoFactorPanel } from "./two-factor";

export const metadata: Metadata = { title: "Security" };

const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

function device(ua: string | null) {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Mac OS/.test(ua)
      ? "macOS"
      : /Android/.test(ua)
        ? "Android"
        : /iPhone|iPad/.test(ua)
          ? "iOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${browser} on ${os}` : browser;
}

export default async function SecurityPage({
  searchParams,
}: {
  searchParams: Promise<{ required?: string }>;
}) {
  const user = await requireUser({ allowWithout2fa: true });
  const { required } = await searchParams;
  const current = await auth.api.getSession({ headers: await headers() });
  const sessions = await prisma.session.findMany({
    where: { userId: user.id, expiresAt: { gt: new Date() } },
    orderBy: { updatedAt: "desc" },
  });

  return (
    <div>
      <PageHeader
        title="Security"
        meta={user.email}
        actions={
          <form action={signOutAction}>
            <Button type="submit" size="sm">
              <LogOut /> Sign out
            </Button>
          </form>
        }
      />
      <div className="max-w-3xl space-y-8 px-4 py-6 sm:px-6">
        {required && !user.twoFactorEnabled && (
          <p
            role="alert"
            className="border-warning/40 bg-warning-subtle flex gap-2 rounded-md border px-3 py-2 text-sm"
          >
            <ShieldAlert className="text-warning mt-0.5 size-4 shrink-0" aria-hidden />
            Your role requires two-factor authentication. Set it up below to continue.
          </p>
        )}

        <TwoFactorPanel enabled={user.twoFactorEnabled} />

        <section aria-labelledby="sessions-h" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="sessions-h" className="text-base font-semibold">
                Where you’re signed in
              </h2>
              <p className="text-fg-muted text-sm">Sign out of any device you don’t recognise.</p>
            </div>
            <form action={signOutEverywhereAction}>
              <Button type="submit" size="sm" variant="danger">
                Sign out everywhere
              </Button>
            </form>
          </div>
          <ul className="divide-border border-border divide-y rounded-md border">
            {sessions.map((s) => {
              const isCurrent = s.id === current?.session.id;
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                  <Monitor className="text-fg-subtle size-4" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      {device(s.userAgent)}
                      {isCurrent && (
                        <span className="text-success ml-2 text-xs font-medium">This device</span>
                      )}
                    </p>
                    <p className="text-fg-subtle text-xs">
                      Signed in {when.format(s.createdAt)} · last active {when.format(s.updatedAt)}
                      {s.ipAddress ? ` · ${s.ipAddress}` : ""}
                    </p>
                  </div>
                  {!isCurrent && (
                    <form action={revokeSessionAction.bind(null, s.id)}>
                      <Button type="submit" size="sm" variant="ghost">
                        Sign out
                      </Button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
