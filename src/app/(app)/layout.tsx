import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { getNav } from "@/server/queries";
import { requireUser } from "@/server/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const nav = await getNav(user);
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
    >
      {children}
    </AppShell>
  );
}
