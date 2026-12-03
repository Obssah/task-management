import type { Metadata } from "next";
import { Clock, Layers, Shield, Users } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/misc";
import { initialsOf } from "@/lib/types";
import { cn } from "@/lib/utils";
import { workspaceWhere } from "@/server/access";
import { prisma } from "@/server/db";
import { requireUser } from "@/server/session";
import { trackingSettings, whoIsTracked } from "@/server/time/tracking";
import { TrackingSection } from "./admin";
import { SecuritySection } from "./security-section";
import { UsersSection, type AdminUserRow } from "./users-section";
import { WorkspacesSection, type AdminWorkspace } from "./workspaces-section";

export const metadata: Metadata = { title: "Admin settings" };

type Section = "users" | "workspaces" | "security" | "tracking";

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string }>;
}) {
  const user = await requireUser();
  const isSuper = user.orgRole === "SUPER_ADMIN";
  if (user.orgRole !== "ADMIN" && !isSuper) notFound();
  const requested = (await searchParams).section as Section | undefined;
  const sections: { id: Section; label: string; icon: typeof Users }[] = [
    { id: "users", label: "Users", icon: Users },
    { id: "workspaces", label: "Workspaces", icon: Layers },
    ...(isSuper ? [{ id: "security" as const, label: "Security", icon: Shield }] : []),
    { id: "tracking", label: "Time tracking", icon: Clock },
  ];
  const section: Section = sections.some((s) => s.id === requested) ? requested! : "users";

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader title="Admin settings" />
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav
          aria-label="Settings sections"
          className="border-border flex gap-1 overflow-x-auto border-b p-2 md:w-52 md:flex-col md:border-r md:border-b-0 md:p-3"
        >
          {sections.map((s) => (
            <Link
              key={s.id}
              href={`/admin?section=${s.id}`}
              aria-current={section === s.id ? "page" : undefined}
              className={cn(
                "text-fg-muted hover:bg-bg-hover hover:text-fg flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-sm",
                section === s.id && "bg-bg-hover text-fg font-medium",
              )}
            >
              <s.icon className="size-4" aria-hidden /> {s.label}
            </Link>
          ))}
        </nav>
        <div className="min-w-0 flex-1">
          {section === "users" && <UsersData isSuper={isSuper} orgId={user.orgId} meId={user.id} />}
          {section === "workspaces" && (
            <WorkspacesData
              userId={user.id}
              isSuper={isSuper}
              orgId={user.orgId}
              actor={user.actor}
            />
          )}
          {section === "security" && isSuper && <SecurityData orgId={user.orgId} />}
          {section === "tracking" && <TrackingData />}
        </div>
      </div>
    </div>
  );
}

async function UsersData({
  isSuper,
  orgId,
  meId,
}: {
  isSuper: boolean;
  orgId: string;
  meId: string;
}) {
  const [users, invitations] = await Promise.all([
    prisma.user.findMany({
      where: { orgId },
      orderBy: [{ deactivatedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
      include: {
        sessions: { select: { updatedAt: true }, orderBy: { updatedAt: "desc" }, take: 1 },
      },
    }),
    prisma.invitation.findMany({
      where: { orgId, status: "PENDING", expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const rows: AdminUserRow[] = users.map((u) => ({
    id: u.id,
    name: u.name,
    initials: initialsOf(u.name),
    email: u.email,
    orgRole: u.orgRole,
    managerId: u.reportingManagerId,
    active: !u.deactivatedAt,
    twoFactor: u.twoFactorEnabled,
    lastActive: u.sessions[0]?.updatedAt.toISOString() ?? null,
  }));
  return (
    <UsersSection
      users={rows}
      meId={meId}
      isSuper={isSuper}
      invitations={invitations.map((i) => ({
        id: i.id,
        email: i.email,
        name: i.name,
        orgRole: i.orgRole,
        expiresAt: i.expiresAt.toISOString(),
      }))}
    />
  );
}

async function WorkspacesData({
  userId,
  isSuper,
  orgId,
  actor,
}: {
  userId: string;
  isSuper: boolean;
  orgId: string;
  actor: Parameters<typeof workspaceWhere>[0];
}) {
  // Super Admins manage restricted membership, so they see every workspace's name and members.
  // Everyone else sees only workspaces they could open anyway (§2.1).
  const where = isSuper ? { orgId, archivedAt: null } : workspaceWhere(actor);
  const [workspaces, people] = await Promise.all([
    prisma.workspace.findMany({
      where,
      orderBy: { name: "asc" },
      include: {
        memberships: {
          include: { user: { select: { id: true, name: true, email: true, deactivatedAt: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
    }),
    prisma.user.findMany({
      where: { orgId, deactivatedAt: null, orgRole: { not: "GUEST" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, email: true },
    }),
  ]);
  const data: AdminWorkspace[] = workspaces.map((w) => ({
    id: w.id,
    name: w.name,
    visibility: w.visibility,
    canManage: w.visibility === "RESTRICTED" ? isSuper : true,
    isMember: w.memberships.some((m) => m.userId === userId),
    members: w.memberships.map((m) => ({
      userId: m.userId,
      name: m.user.name,
      initials: initialsOf(m.user.name),
      email: m.user.email,
      role: m.role,
    })),
  }));
  return <WorkspacesSection workspaces={data} people={people} isSuper={isSuper} />;
}

async function SecurityData({ orgId }: { orgId: string }) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
  return (
    <SecuritySection
      allowedEmailDomains={org.allowedEmailDomains}
      require2faRoles={org.require2faRoles}
      require2faRestricted={org.require2faRestricted}
    />
  );
}

async function TrackingData() {
  const user = await requireUser();
  const settings = await trackingSettings(user);
  if (!settings) notFound();
  const first = settings.workspaces[0]?.id;
  const who = first ? ((await whoIsTracked(user, first)) ?? []) : [];
  return <TrackingSection settings={settings} initialWho={who} />;
}
