"use server";

/**
 * Start an import (SPEC.md §10). The service re-checks the project, task.create, the imports
 * flag and every value in every row; the worker creates the tasks as this person.
 */
import { revalidatePath } from "next/cache";
import { startImport } from "@/server/integrations/imports";
import { requireUserForAction } from "@/server/session";

export async function startImportAction(input: {
  projectId: string;
  fileName: string;
  source: string;
  rows: unknown[];
}) {
  const user = await requireUserForAction();
  const r = await startImport(user, input);
  if (r.ok) revalidatePath(`/projects/${String(input.projectId)}/import`);
  return r;
}
