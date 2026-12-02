"use client";

import {
  AlertCircle,
  BarChart3,
  ChevronDown,
  Clock,
  Globe,
  Inbox,
  LayoutGrid,
  ListChecks,
  Lock,
  Settings,
  Share2,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import type { CurrentUserView, NavProject, NavWorkspace } from "@/lib/types";
import { cn } from "@/lib/utils";

const VIS_ICON = { PUBLIC: Globe, PRIVATE: Lock, RESTRICTED: ShieldCheck } as const;
const VIS_LABEL = { PUBLIC: "Public", PRIVATE: "Private", RESTRICTED: "Restricted" } as const;

function NavItem({ href, icon, children }: { href: string; icon: ReactNode; children: ReactNode }) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "text-fg-muted hover:bg-bg-hover hover:text-fg flex h-8 items-center gap-2 rounded-md px-2 text-sm [&_svg]:size-4 [&_svg]:shrink-0",
        active && "bg-bg-hover text-fg font-medium",
      )}
    >
      {icon}
      <span className="flex-1 truncate">{children}</span>
    </Link>
  );
}

const projectDot = <span className="bg-border-strong size-2 rounded-sm" />;

export function Sidebar({
  user,
  workspaces,
  shared,
  onNavigate,
}: {
  user: CurrentUserView;
  workspaces: NavWorkspace[];
  shared: NavProject[];
  onNavigate?: () => void;
}) {
  const isGuest = user.orgRole === "GUEST";
  const isAdmin = user.orgRole === "ADMIN" || user.orgRole === "SUPER_ADMIN";
  return (
    <nav
      aria-label="Main"
      className="flex h-full flex-col gap-4 overflow-y-auto p-3"
      onClick={onNavigate}
    >
      <div className="flex h-8 items-center gap-2 px-2">
        <span className="bg-accent text-accent-fg flex size-6 items-center justify-center rounded-md">
          <ListChecks className="size-4" aria-hidden />
        </span>
        <span className="text-sm font-semibold">[COMPANY]</span>
        <ChevronDown className="text-fg-subtle ml-auto size-4" aria-hidden />
      </div>

      <div className="flex flex-col gap-0.5">
        {!isGuest && (
          <NavItem href="/my-tasks" icon={<ListChecks />}>
            My Tasks
          </NavItem>
        )}
        {/* Screens below still run on phase-0 sample data; they connect in later phases. */}
        {!isGuest && (
          <>
            <NavItem href="/inbox" icon={<Inbox />}>
              Inbox
            </NavItem>
            <NavItem href="/attention" icon={<AlertCircle />}>
              Needs attention
            </NavItem>
            <NavItem href="/timesheet" icon={<Clock />}>
              Timesheet
            </NavItem>
            <NavItem href="/dashboard" icon={<BarChart3 />}>
              Dashboard
            </NavItem>
          </>
        )}
        {isAdmin && (
          <NavItem href="/admin" icon={<Settings />}>
            Admin settings
          </NavItem>
        )}
        {!isGuest && (
          <NavItem href="/gallery" icon={<LayoutGrid />}>
            Component gallery
          </NavItem>
        )}
      </div>

      {shared.length > 0 && (
        <div>
          <p className="text-fg-subtle flex items-center gap-1.5 px-2 pb-1 text-xs font-medium">
            Shared with you <Share2 className="size-3" aria-hidden />
          </p>
          {shared.map((p) => (
            <NavItem key={p.id} href={`/projects/${p.id}`} icon={projectDot}>
              {p.name}
            </NavItem>
          ))}
        </div>
      )}

      {workspaces.map((w) => {
        const Icon = VIS_ICON[w.visibility];
        return (
          <div key={w.id}>
            <p className="text-fg-subtle flex items-center gap-1.5 px-2 pb-1 text-xs font-medium">
              {w.name}
              <Icon className="size-3" aria-label={VIS_LABEL[w.visibility]} />
            </p>
            {w.projects.length === 0 && (
              <p className="text-fg-subtle px-2 py-1 text-xs">No projects yet</p>
            )}
            {w.projects.map((p) => (
              <NavItem key={p.id} href={`/projects/${p.id}`} icon={projectDot}>
                {p.name}
              </NavItem>
            ))}
          </div>
        );
      })}
    </nav>
  );
}
