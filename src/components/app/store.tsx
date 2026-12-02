"use client";

/**
 * Client state for the design-review build: tasks with optimistic updates and the timer.
 * In later phases this becomes a TanStack Query cache patched by realtime events, and the
 * server owns timer state (SPEC.md §3.3, §5.3).
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { DefaultStatus } from "@/lib/domain/workflow";
import { tasks as initialTasks, type SampleTask } from "@/lib/sample/data";

export interface RunningTimer {
  taskId: string;
  startedAt: number;
  /** Already-elapsed ms from earlier segments of this run. */
  carriedMs: number;
}

interface Store {
  tasks: SampleTask[];
  timer: RunningTimer | null;
  pendingSwitch: string | null;
  setStatus: (taskId: string, status: DefaultStatus) => void;
  startTimer: (taskId: string) => void;
  confirmSwitch: () => void;
  cancelSwitch: () => void;
  stopTimer: () => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState(initialTasks);
  const [timer, setTimer] = useState<RunningTimer | null>(() => ({
    taskId: "t-1",
    startedAt: Date.now(),
    carriedMs: 47 * 60_000,
  }));
  const [pendingSwitch, setPendingSwitch] = useState<string | null>(null);

  const setStatus = useCallback((taskId: string, status: DefaultStatus) => {
    let previous: DefaultStatus | undefined;
    setTasks((ts) =>
      ts.map((t) => {
        if (t.id !== taskId) return t;
        previous = t.status;
        return { ...t, status };
      }),
    );
    const task = initialTasks.find((t) => t.id === taskId);
    toast(`${task?.key ?? "Task"} moved to ${status}`, {
      action: {
        label: "Undo",
        onClick: () =>
          previous &&
          setTasks((ts) => ts.map((t) => (t.id === taskId ? { ...t, status: previous! } : t))),
      },
    });
  }, []);

  const logTime = useCallback((t: RunningTimer) => {
    const mins = Math.round((Date.now() - t.startedAt) / 60_000);
    if (mins > 0)
      setTasks((ts) =>
        ts.map((x) => (x.id === t.taskId ? { ...x, loggedMin: x.loggedMin + mins } : x)),
      );
  }, []);

  const startTimer = useCallback(
    (taskId: string) => {
      if (timer && timer.taskId !== taskId) {
        setPendingSwitch(taskId);
        return;
      }
      if (!timer) setTimer({ taskId, startedAt: Date.now(), carriedMs: 0 });
    },
    [timer],
  );

  const confirmSwitch = useCallback(() => {
    if (!pendingSwitch) return;
    if (timer) logTime(timer);
    setTimer({ taskId: pendingSwitch, startedAt: Date.now(), carriedMs: 0 });
    setPendingSwitch(null);
  }, [pendingSwitch, timer, logTime]);

  const stopTimer = useCallback(() => {
    if (!timer) return;
    logTime(timer);
    setTimer(null);
    toast("Timer stopped. Time saved.");
  }, [timer, logTime]);

  const value = useMemo<Store>(
    () => ({
      tasks,
      timer,
      pendingSwitch,
      setStatus,
      startTimer,
      confirmSwitch,
      cancelSwitch: () => setPendingSwitch(null),
      stopTimer,
    }),
    [tasks, timer, pendingSwitch, setStatus, startTimer, confirmSwitch, stopTimer],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}
