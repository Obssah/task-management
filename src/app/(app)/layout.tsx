import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { PrivacyNotice } from "@/components/shell/privacy-notice";
import { attendanceAccess } from "@/server/attendance/scope";
import { prisma } from "@/server/db";
import { unreadCount } from "@/server/notifications/inbox";
import { getNav } from "@/server/queries";
import { requireUser } from "@/server/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const [nav, unread, prefs, me, attendance] = await Promise.all([
    getNav(user),
    unreadCount(user),
    prisma.notificationSettings.findUnique({ where: { userId: user.id }, select: { sound: true } }),
    prisma.user.findUnique({
      where: { id: user.id },
      select: {
        privacyNoticeAt: true,
        org: { select: { viewTracking: true, readReceipts: true, loginActivity: true } },
      },
    }),
    attendanceAccess(user),
  ]);
  const signals = me?.org
    ? [
        ...(me.org.viewTracking ? ["when you open a task"] : []),
        ...(me.org.readReceipts ? ["whether you’ve seen the latest comment"] : []),
        ...(me.org.loginActivity ? ["when you sign in and are active"] : []),
      ]
    : [];
  return (
    <AppShell
      user={{
        id: user.id,
        name: user.name,
        email: user.email,
        initials: user.initials,
        orgRole: user.orgRole,
      }}
      workspaces={nav.workspaces}
      shared={nav.shared}
      favorites={nav.favorites}
      recents={nav.recents}
      attendance={attendance.on}
      unread={unread}
      sound={prefs?.sound ?? false}
    >
      {children}
      {me && !me.privacyNoticeAt && <PrivacyNotice signals={signals} attendance={attendance.on} />}
    </AppShell>
  );
}
