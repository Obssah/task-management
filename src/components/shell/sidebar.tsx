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
  Plus,
  Settings,
  Share2,
  ShieldCheck,
  Star,
  Trash2,
  UserCheck,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useLive } from "@/components/app/live";
import { StatusIcon } from "@/components/ui/status";
import type { CurrentUserView, LinkedTask, NavProject, NavWorkspace } from "@/lib/types";
import { cn } from "@/lib/utils";
import { NewProjectDialog } from "./new-project-dialog";

const VIS_ICON = { PUBLIC: Globe, PRIVATE: Lock, RESTRICTED: ShieldCheck } as const;
const VIS_LABEL = { PUBLIC: "Public", PRIVATE: "Private", RESTRICTED: "Restricted" } as const;

function NavItem({
  href,
  icon,
  children,
  badge,
}: {
  href: string;
  icon: ReactNode;
  children: ReactNode;
  badge?: number;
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
      {!!badge && (
        <span
          data-testid="unread-badge"
          className="bg-accent text-accent-fg tabular rounded-full px-1.5 text-[11px] leading-4 font-medium"
        >
          {badge > 99 ? "99+" : badge}
          <span className="sr-only"> unread</span>
        </span>
      )}
    </Link>
  );
}

const projectDot = <span className="bg-border-strong size-2 rounded-sm" />;

function Heading({ children }: { children: ReactNode }) {
  return (
    <p className="text-fg-subtle flex items-center gap-1.5 px-2 pb-1 text-xs font-medium">
      {children}
    </p>
  );
}

export function Sidebar({
  user,
  workspaces,
  shared,
  favorites = [],
  recents = [],
  attendance = false,
  onNavigate,
}: {
  user: CurrentUserView;
  workspaces: NavWorkspace[];
  shared: NavProject[];
  favorites?: NavProject[];
  recents?: LinkedTask[];
  attendance?: boolean;
  onNavigate?: () => void;
}) {
  const [newProjectIn, setNewProjectIn] = useState<{ id: string; name: string } | null>(null);
  const live = useLive();
  const isGuest = user.orgRole === "GUEST";
  const isAdmin = user.orgRole === "ADMIN" || user.orgRole === "SUPER_ADMIN";
  return (
    <nav aria-label="Main" className="flex h-full flex-col gap-4 overflow-y-auto p-3">
      <div className="flex h-8 items-center gap-2 px-2">
        <span className="bg-accent text-accent-fg flex size-6 items-center justify-center rounded-md">
          <ListChecks className="size-4" aria-hidden />
        </span>
        <span className="text-sm font-semibold">[COMPANY]</span>
        <ChevronDown className="text-fg-subtle ml-auto size-4" aria-hidden />
      </div>

      <div className="flex flex-col gap-0.5" onClick={onNavigate}>
        {!isGuest && (
          <>
            <NavItem href="/my-tasks" icon={<ListChecks />}>
              My Tasks
            </NavItem>
            <NavItem href="/inbox" icon={<Inbox />} badge={live?.unread}>
              Inbox
            </NavItem>
            <NavItem href="/attention" icon={<AlertCircle />}>
              Needs attention
            </NavItem>
            <NavItem href="/timesheet" icon={<Clock />}>
              Timesheet
            </NavItem>
            {attendance && (
              <NavItem href="/attendance" icon={<UserCheck />}>
                Attendance
              </NavItem>
            )}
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
          <>
            <NavItem href="/trash" icon={<Trash2 />}>
              Trash
            </NavItem>
            <NavItem href="/gallery" icon={<LayoutGrid />}>
              Component gallery
            </NavItem>
          </>
        )}
      </div>

      {favorites.length > 0 && (
        <div onClick={onNavigate}>
          <Heading>
            Favourites <Star className="size-3" aria-hidden />
          </Heading>
          {favorites.map((p) => (
            <NavItem key={p.id} href={`/projects/${p.id}`} icon={projectDot}>
              {p.name}
            </NavItem>
          ))}
        </div>
      )}

      {recents.length > 0 && (
        <div onClick={onNavigate}>
          <Heading>Recent</Heading>
          {recents.map((t) => (
            <NavItem
              key={t.id}
              href={`/tasks/${t.id}`}
              icon={<StatusIcon status={t.status} category={t.statusCategory} />}
            >
              {t.title}
            </NavItem>
          ))}
        </div>
      )}

      {shared.length > 0 && (
        <div onClick={onNavigate}>
          <Heading>
            Shared with you <Share2 className="size-3" aria-hidden />
          </Heading>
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
            <div className="text-fg-subtle flex items-center gap-1.5 px-2 pb-1 text-xs font-medium">
              <span className="truncate">{w.name}</span>
              <Icon className="size-3 shrink-0" aria-label={VIS_LABEL[w.visibility]} />
              {w.canManage && (
                <span className="ml-auto flex gap-0.5">
                  <button
                    type="button"
                    aria-label={`New project in ${w.name}`}
                    onClick={() => setNewProjectIn({ id: w.id, name: w.name })}
                    className="hover:bg-bg-hover hover:text-fg inline-flex size-5 items-center justify-center rounded"
                  >
                    <Plus className="size-3.5" />
                  </button>
                  <Link
                    href={`/workspaces/${w.id}/settings`}
                    onClick={onNavigate}
                    aria-label={`${w.name} settings`}
                    className="hover:bg-bg-hover hover:text-fg inline-flex size-5 items-center justify-center rounded"
                  >
                    <Settings className="size-3.5" />
                  </Link>
                </span>
              )}
            </div>
            <div onClick={onNavigate}>
              {w.projects.length === 0 && (
                <p className="text-fg-subtle px-2 py-1 text-xs">No projects yet</p>
              )}
              {w.projects.map((p) => (
                <NavItem key={p.id} href={`/projects/${p.id}`} icon={projectDot}>
                  {p.name}
                </NavItem>
              ))}
            </div>
          </div>
        );
      })}
      <NewProjectDialog workspace={newProjectIn} onClose={() => setNewProjectIn(null)} />
    </nav>
  );
}
