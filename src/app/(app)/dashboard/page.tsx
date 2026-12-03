import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { listExports, listSchedules } from "@/server/kpi/exports";
import { getDashboard } from "@/server/kpi/report";
import { requireUser } from "@/server/session";
import { Dashboard } from "./dashboard";

export const metadata: Metadata = { title: "Dashboard" };

/** §9 dashboard: KPIs and charts for the widest scope the viewer has, with filters. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireUser();
  const sp = await searchParams;
  const [d, exports, schedules] = await Promise.all([
    getDashboard(user, {
      scope: sp.scope,
      range: sp.range,
      from: sp.from,
      to: sp.to,
      workspaceId: sp.ws,
      projectId: sp.project,
      userId: sp.user,
      priority: sp.priority,
      label: sp.label,
    }),
    listExports(user),
    listSchedules(user),
  ]);
  if (!d) notFound();
  return (
    <Dashboard d={d} exports={exports} schedules={schedules} timezone={user.timezone || "UTC"} />
  );
}
