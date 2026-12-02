"use client";

import {
  AlertCircle,
  BarChart3,
  ChevronDown,
  Clock,
  Settings,
  Globe,
  Inbox,
  LayoutGrid,
  ListChecks,
  Lock,
  ShieldCheck,
  Star,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { notifications, workspaces } from "@/lib/sample/data";
import { attention } from "@/lib/sample/more";
import { cn } from "@/lib/utils";

const VIS_ICON = { PUBLIC: Globe, PRIVATE: Lock, RESTRICTED: ShieldCheck } as const;
const VIS_LABEL = { PUBLIC: "Public", PRIVATE: "Private", RESTRICTED: "Restricted" } as const;

function NavItem({
  href,
  icon,
  children,
  count,
}: {
  href: string;
  icon: ReactNode;
  children: ReactNode;
  count?: number;
}) {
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
      {count ? <span className="text-fg-subtle tabular text-xs">{count}</span> : null}
    </Link>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const unread = notifications.filter((n) => n.unread).length;
  const attentionCount = attention.length;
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
        <NavItem href="/my-tasks" icon={<ListChecks />}>
          My Tasks
        </NavItem>
        <NavItem href="/inbox" icon={<Inbox />} count={unread}>
          Inbox
        </NavItem>
        <NavItem href="/attention" icon={<AlertCircle />} count={attentionCount}>
          Needs attention
        </NavItem>
        <NavItem href="/timesheet" icon={<Clock />}>
          Timesheet
        </NavItem>
        <NavItem href="/dashboard" icon={<BarChart3 />}>
          Dashboard
        </NavItem>
        <NavItem href="/admin" icon={<Settings />}>
          Admin settings
        </NavItem>
        <NavItem href="/gallery" icon={<LayoutGrid />}>
          Component gallery
        </NavItem>
      </div>

      <div>
        <p className="text-fg-subtle px-2 pb-1 text-xs font-medium">Favourites</p>
        <NavItem href="/projects/p-web" icon={<Star />}>
          Web app
        </NavItem>
      </div>

      {workspaces.map((w) => {
        const Icon = VIS_ICON[w.visibility];
        return (
          <div key={w.id}>
            <p className="text-fg-subtle flex items-center gap-1.5 px-2 pb-1 text-xs font-medium">
              {w.name}
              <Icon className="size-3" aria-label={VIS_LABEL[w.visibility]} />
            </p>
            {w.projects.map((p) => (
              <NavItem
                key={p.id}
                href={`/projects/${p.id}`}
                icon={<span className="bg-border-strong size-2 rounded-sm" />}
              >
                {p.name}
              </NavItem>
            ))}
          </div>
        );
      })}
    </nav>
  );
}
