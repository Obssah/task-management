import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/ui/misc";
import { EVENTS } from "@/lib/domain/integration-events";
import { prisma } from "@/server/db";
import { listAutomations } from "@/server/integrations/automations";
import { listHooks } from "@/server/integrations/webhooks";
import { getWorkflow } from "@/server/queries";
import { requireUser } from "@/server/session";
import { WorkspaceIntegrations } from "./integrations";

export const metadata: Metadata = { title: "Workspace integrations" };

export default async function Page({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const user = await requireUser();
  // Both services return null unless the person can manage the workspace: 404 (§2.2).
  const [hooks, rules] = await Promise.all([
    listHooks(user, workspaceId),
    listAutomations(user, workspaceId),
  ]);
  if (!hooks || !rules) notFound();
  const [ws, workflow, projects, members] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true } }),
    getWorkflow(workspaceId),
    prisma.project.findMany({
      where: { workspaceId, archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.workspaceMembership.findMany({
      where: { workspaceId, user: { deactivatedAt: null } },
      select: { user: { select: { id: true, name: true } } },
      orderBy: { user: { name: "asc" } },
    }),
  ]);
  return (
    <div>
      <PageHeader
        title={`${ws.name} integrations`}
        actions={
          <Link
            href={`/workspaces/${workspaceId}/settings`}
            className="text-fg-muted hover:text-fg inline-flex items-center gap-1 text-sm"
          >
            <ArrowLeft className="size-4" aria-hidden /> Settings
          </Link>
        }
      />
      <WorkspaceIntegrations
        workspaceId={workspaceId}
        hooks={hooks}
        rules={rules}
        events={Object.entries(EVENTS).map(([key, label]) => ({ key, label }))}
        statuses={workflow.statuses.map((s) => ({ id: s.id, name: s.name }))}
        projects={projects}
        people={members.map((m) => m.user)}
      />
    </div>
  );
}
