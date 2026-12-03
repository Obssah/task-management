"use server";

import { allow } from "@/server/rate-limit";
import { searchTasks } from "@/server/queries";
import { requireUserForAction } from "@/server/session";

export interface SearchHit {
  id: string;
  key: string;
  title: string;
  status: string;
  statusCategory: string;
}

/** Command-palette task search. Results are filtered by the caller's access inside the query. */
export async function searchTasksAction(q: string): Promise<SearchHit[]> {
  const user = await requireUserForAction();
  if (!(await allow("search", user.id))) return [];
  const tasks = await searchTasks(user, String(q).slice(0, 200));
  return tasks.map((t) => ({
    id: t.id,
    key: t.key,
    title: t.title,
    status: t.status,
    statusCategory: t.statusCategory,
  }));
}
