import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { can } from "@/lib/auth/policy";
import { isUuid } from "@/server/access";
import { prisma } from "@/server/db";
import { getWorkflow } from "@/server/queries";
import { requireUser } from "@/server/session";
import { WorkspaceSettings } from "./workspace-settings";

export const metadata: Metadata = { title: "Workspace settings" };

export default async function Page({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const user = await requireUser();
  const ws = isUuid(workspaceId)
    ? await prisma.workspace.findFirst({
        where: { id: workspaceId, orgId: user.orgId, archivedAt: null },
      })
    : null;
  // Not manageable looks the same as missing (§2.2).
  if (
    !ws ||
    !can(user.actor, "workspace.manage", {
      kind: "workspace",
      id: ws.id,
      orgId: ws.orgId,
      visibility: ws.visibility,
    })
  )
    notFound();
  const [workflow, fields] = await Promise.all([
    getWorkflow(ws.id),
    prisma.customField.findMany({
      where: { workspaceId: ws.id, archivedAt: null },
      orderBy: { position: "asc" },
    }),
  ]);
  return (
    <WorkspaceSettings
      workspace={{
        id: ws.id,
        name: ws.name,
        reviewRequired: ws.reviewRequired,
        approverMode: ws.approverMode,
        maxSubtaskDepth: ws.maxSubtaskDepth,
      }}
      workflow={workflow}
      fields={fields.map((f) => ({
        id: f.id,
        name: f.name,
        type: f.type,
        options: (f.options as { id: string; label: string }[]) ?? [],
      }))}
    />
  );
}
