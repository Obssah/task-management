"use client";

/**
 * Client-only state: optimistic status changes and the running timer.
 * Task data itself comes from the server. Status changes and timers are saved to the server
 * from phase 2 and phase 5; until then they last for the browser session (PHASE_REPORT.md).
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { TaskView } from "@/lib/types";

export interface TimerTask {
  id: string;
  key: string;
  title: string;
}

export interface RunningTimer {
  task: TimerTask;
  startedAt: number;
  carriedMs: number;
}

interface Store {
  timer: RunningTimer | null;
  pendingSwitch: TimerTask | null;
  /** Apply local changes (status, time logged this session) to a server task. */
  local: (t: TaskView) => TaskView;
  setStatus: (task: TaskView, status: string) => void;
  startTimer: (task: TimerTask) => void;
  confirmSwitch: () => void;
  cancelSwitch: () => void;
  stopTimer: () => void;
}

const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [extraLogged, setExtraLogged] = useState<Record<string, number>>({});
  const [timer, setTimer] = useState<RunningTimer | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<TimerTask | null>(null);

  const local = useCallback(
    (t: TaskView): TaskView => ({
      ...t,
      status: statuses[t.id] ?? t.status,
      loggedMin: t.loggedMin + (extraLogged[t.id] ?? 0),
    }),
    [statuses, extraLogged],
  );

  const setStatus = useCallback(
    (task: TaskView, status: string) => {
      const previous = statuses[task.id] ?? task.status;
      setStatuses((s) => ({ ...s, [task.id]: status }));
      toast(`${task.key} moved to ${status}`, {
        action: {
          label: "Undo",
          onClick: () => setStatuses((s) => ({ ...s, [task.id]: previous })),
        },
      });
    },
    [statuses],
  );

  const logTime = useCallback((t: RunningTimer) => {
    const mins = Math.round((Date.now() - t.startedAt) / 60_000);
    if (mins > 0) setExtraLogged((x) => ({ ...x, [t.task.id]: (x[t.task.id] ?? 0) + mins }));
  }, []);

  const startTimer = useCallback(
    (task: TimerTask) => {
      if (timer && timer.task.id !== task.id) {
        setPendingSwitch(task);
        return;
      }
      if (!timer) setTimer({ task, startedAt: Date.now(), carriedMs: 0 });
    },
    [timer],
  );

  const confirmSwitch = useCallback(() => {
    if (!pendingSwitch) return;
    if (timer) logTime(timer);
    setTimer({ task: pendingSwitch, startedAt: Date.now(), carriedMs: 0 });
    setPendingSwitch(null);
  }, [pendingSwitch, timer, logTime]);

  const stopTimer = useCallback(() => {
    if (!timer) return;
    logTime(timer);
    setTimer(null);
    toast("Timer stopped.");
  }, [timer, logTime]);

  const value = useMemo<Store>(
    () => ({
      timer,
      pendingSwitch,
      local,
      setStatus,
      startTimer,
      confirmSwitch,
      cancelSwitch: () => setPendingSwitch(null),
      stopTimer,
    }),
    [timer, pendingSwitch, local, setStatus, startTimer, confirmSwitch, stopTimer],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}
