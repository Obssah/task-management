import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { projectById } from "@/lib/sample/data";

/**
 * The access check runs here, above the loading boundary, so a missing or restricted project
 * returns a real 404 status before any streaming starts (SPEC.md §2.2).
 */
export default async function ProjectLayout({
  params,
  children,
}: {
  params: Promise<{ projectId: string }>;
  children: ReactNode;
}) {
  const { projectId } = await params;
  if (!projectById(projectId)) notFound();
  return children;
}
