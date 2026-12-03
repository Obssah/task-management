"use client";

import { useCallback, useEffect, useState } from "react";
import { TASK_EVENT } from "@/components/app/live";

/** Loads task data and reloads it when a live event of one of these entity types arrives. */
export function useTaskData<T>(
  taskId: string,
  fetcher: (id: string) => Promise<T>,
  refreshOn: string[],
) {
  const [data, setData] = useState<T | null>(null);
  const load = useCallback(() => {
    fetcher(taskId)
      .then(setData)
      .catch(() => {});
  }, [taskId, fetcher]);
  const key = refreshOn.join(",");
  useEffect(() => {
    load();
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ entityType?: string }>).detail;
      if (d?.entityType && key.split(",").includes(d.entityType)) load();
    };
    window.addEventListener(TASK_EVENT, on);
    return () => window.removeEventListener(TASK_EVENT, on);
  }, [load, key]);
  return [data, load] as const;
}
