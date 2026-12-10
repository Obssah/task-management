import type { Metadata } from "next";
import { Download } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/misc";
import { WhatWeRecord } from "@/components/privacy/what-we-record";
import { activitySettings } from "@/server/activity";
import { prisma } from "@/server/db";
import { isEnabled } from "@/server/flags";
import { myData } from "@/server/privacy";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "My data" };

const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
const fmt = (iso: string | null) => (iso ? when.format(new Date(iso)) : "—");
const ROLE: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  MEMBER: "Member",
  GUEST: "Guest",
  MANAGER: "Manager",
  VIEWER: "Viewer",
};

/** §6.2: everything recorded about the signed-in person, and a download of it. */
export default async function MyDataPage() {
  const user = await requireUser();
  const [d, settings, attendance, org] = await Promise.all([
    myData(user),
    activitySettings(prisma, user.orgId),
    isEnabled(user.orgId, "attendance"),
    prisma.organization.findUniqueOrThrow({
      where: { id: user.orgId },
      select: { attendancePhotoDays: true },
    }),
  ]);
  const h = Math.floor(d.time.minutes / 60);
  return (
    <div className="flex min-h-full flex-col">
      <PageHeader title="My data" />
      <div className="mx-auto w-full max-w-3xl space-y-8 p-4 md:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="text-fg-muted max-w-prose text-sm">
            Everything this app records about you. The download has the full detail: every task you
            opened, every time entry, your comments and your audit log entries.
          </p>
          <a href="/api/me/export" className={buttonVariants({ size: "sm" })} download>
            <Download /> Download my data
          </a>
        </div>

        <section aria-labelledby="me-h" className="space-y-2">
          <h2 id="me-h" className="text-base font-semibold">
            About you
          </h2>
          <dl className="border-border grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 rounded-md border p-3 text-sm">
            <dt className="text-fg-subtle">Name</dt>
            <dd>{d.profile.name}</dd>
            <dt className="text-fg-subtle">Email</dt>
            <dd>{d.profile.email}</dd>
            <dt className="text-fg-subtle">Role</dt>
            <dd>{ROLE[d.profile.role] ?? d.profile.role}</dd>
            <dt className="text-fg-subtle">Reporting manager</dt>
            <dd>{d.profile.manager ?? "—"}</dd>
            <dt className="text-fg-subtle">Workspaces</dt>
            <dd>
              {d.profile.workspaces
                .map((w) => `${w.name} (${ROLE[w.role] ?? w.role})`)
                .join(", ") || "—"}
            </dd>
            <dt className="text-fg-subtle">Time zone</dt>
            <dd>{d.profile.timezone}</dd>
          </dl>
        </section>

        <section aria-labelledby="act-h" className="space-y-2">
          <h2 id="act-h" className="text-base font-semibold">
            Activity recorded about you
          </h2>
          <dl className="border-border grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 rounded-md border p-3 text-sm">
            <dt className="text-fg-subtle">Last sign-in</dt>
            <dd>{d.settings.loginActivity ? fmt(d.activity.lastLoginAt) : "Not recorded"}</dd>
            <dt className="text-fg-subtle">Last active</dt>
            <dd>{d.settings.loginActivity ? fmt(d.activity.lastActiveAt) : "Not recorded"}</dd>
            <dt className="text-fg-subtle">Tasks opened</dt>
            <dd>
              {d.settings.viewTracking
                ? `${d.taskViews.count} task${d.taskViews.count === 1 ? "" : "s"}`
                : "Not recorded"}
            </dd>
            <dt className="text-fg-subtle">Time logged</dt>
            <dd>
              {h}h {d.time.minutes % 60}m in {d.time.entries} entr
              {d.time.entries === 1 ? "y" : "ies"}
            </dd>
            <dt className="text-fg-subtle">Comments</dt>
            <dd>{d.comments}</dd>
            <dt className="text-fg-subtle">Audit log entries</dt>
            <dd>{d.actionCount}</dd>
          </dl>
          {d.taskViews.recent.length > 0 && (
            <details className="text-sm">
              <summary className="text-fg-muted cursor-pointer">Recently opened tasks</summary>
              <ul className="mt-1 space-y-0.5">
                {d.taskViews.recent.map((t) => (
                  <li key={t.key} className="text-fg-muted">
                    <span className="text-fg tabular">{t.key}</span> {t.title} · {fmt(t.at)}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {d.actions.length > 0 && (
            <details className="text-sm">
              <summary className="text-fg-muted cursor-pointer">
                Your latest audit log entries
              </summary>
              <ul className="mt-1 space-y-0.5">
                {d.actions.map((a, i) => (
                  <li key={i} className="text-fg-muted">
                    {fmt(a.at)} · <span className="font-mono text-xs">{a.action}</span>
                    {a.ip ? ` · ${a.ip}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>

        <section aria-labelledby="sees-h" className="space-y-2">
          <h2 id="sees-h" className="text-base font-semibold">
            Who can see your activity
          </h2>
          <ul className="text-fg-muted list-disc space-y-1 pl-5 text-sm">
            {d.whoSees.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </section>

        <WhatWeRecord
          s={{ ...settings, attendancePhotoDays: attendance ? org.attendancePhotoDays : null }}
        />
      </div>
    </div>
  );
}
