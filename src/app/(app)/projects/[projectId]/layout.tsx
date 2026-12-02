import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { getProject } from "@/server/queries";
import { requireUser } from "@/server/session";

/**
 * The access check runs here, above the loading boundary, so a missing or inaccessible
 * project returns a real 404 status before any streaming starts (SPEC.md §2.2, D7).
 */
export default async function ProjectLayout({
  params,
  children,
}: {
  params: Promise<{ projectId: string }>;
  children: ReactNode;
}) {
  const { projectId } = await params;
  const user = await requireUser();
  if (!(await getProject(user, projectId))) notFound();
  return children;
}
