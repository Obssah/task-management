import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { prisma } from "@/server/db";
import { unreadCount } from "@/server/notifications/inbox";
import { getNav } from "@/server/queries";
import { requireUser } from "@/server/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const [nav, unread, prefs] = await Promise.all([
    getNav(user),
    unreadCount(user),
    prisma.notificationSettings.findUnique({ where: { userId: user.id }, select: { sound: true } }),
  ]);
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
      unread={unread}
      sound={prefs?.sound ?? false}
    >
      {children}
    </AppShell>
  );
}
