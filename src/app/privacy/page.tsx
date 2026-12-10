import type { Metadata } from "next";
import Link from "next/link";
import { ListChecks } from "lucide-react";
import { WhatWeRecord } from "@/components/privacy/what-we-record";
import { prisma } from "@/server/db";
import { isEnabled } from "@/server/flags";
import { getCurrentUser } from "@/server/session";

export const metadata: Metadata = { title: "Privacy" };
export const dynamic = "force-dynamic";

/** §6.2 privacy page. Public: people can read it before they accept an invitation. */
export default async function PrivacyPage() {
  // One organisation per deployment (§0); signed in, it is always the person's own.
  const user = await getCurrentUser();
  const org = await prisma.organization.findFirst({
    where: user ? { id: user.orgId } : undefined,
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      name: true,
      viewTracking: true,
      readReceipts: true,
      loginActivity: true,
      auditRetentionDays: true,
      activityRetentionDays: true,
      attendancePhotoDays: true,
    },
  });
  const attendance = !!org && (await isEnabled(org.id, "attendance"));
  const s = org ?? {
    name: "",
    viewTracking: true,
    readReceipts: true,
    loginActivity: true,
    auditRetentionDays: 3650,
    activityRetentionDays: 365,
  };
  return (
    <main className="bg-bg mx-auto min-h-dvh max-w-2xl px-4 py-10">
      <span className="bg-accent text-accent-fg mb-4 flex size-8 items-center justify-center rounded-md">
        <ListChecks className="size-5" aria-hidden />
      </span>
      <h1 className="text-xl font-semibold">Privacy</h1>
      <p className="text-fg-muted mt-1 mb-6 text-sm">
        What this task manager records about you, who can see it, and for how long.
      </p>
      <WhatWeRecord
        s={{ ...s, attendancePhotoDays: attendance ? org.attendancePhotoDays : null }}
      />
      <p className="text-fg-subtle mt-8 text-sm">
        <Link href="/" className="underline">
          Back to the app
        </Link>
      </p>
    </main>
  );
}
