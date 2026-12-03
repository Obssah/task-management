"use client";

/**
 * Client state: optimistic task changes and the person's timers.
 *
 * Mutations (SPEC.md §3.3): a change is shown at once (an override on the server task), sent
 * to the server, and on success the page re-renders with server truth. On refusal it rolls
 * back with the server’s message; on a version conflict a popup shows what changed (§4.3);
 * on a lost connection it retries for up to 60 seconds before rolling back.
 *
 * Timers (SPEC.md §5.3): the server owns them. Every tab asks for them on load, on focus, on
 * reconnect, every 30 seconds and on a live timer event; that request is also the heartbeat
 * the server uses to notice idle and closed apps (§5.4). Elapsed time is shown from server
 * timestamps corrected for this device's clock offset.
 */
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { toast } from "@/lib/toast";
import { pauseTimerAction, startTimerAction, stopTimerAction } from "@/app/actions/time";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import type { TaskView } from "@/lib/types";
import type { TimerView } from "@/server/time/timers";
import { TASK_EVENT } from "./live";

/** Optimistic patch: any task field, including detail-only ones (e.g. `deleted`). */
export type TaskPatch = Partial<TaskView> & Record<string, unknown>;

export interface TimerTask {
  id: string;
  key: string;
  title: string;
}

export interface RunningTimer {
  task: TimerTask;
  /** Start of the open segment, on this device's clock. */
  startedAt: number;
  /** The person's earlier time on the task. */
  carriedMs: number;
}

export type { TimerView };

const SYNC_MS = 30_000;

export type ActionResult =
  | { ok: true; version?: number }
  | { ok: false; error: string; code?: string; current?: Record<string, unknown> };

interface Conflict {
  label: string;
  current: Record<string, unknown>;
  retry: (version: number) => Promise<ActionResult>;
  rollback: () => void;
}

interface MutateOptions {
  /** Shown in the conflict popup and the Undo toast, e.g. "priority". */
  label: string;
  /** The task version the screen is showing. */
  version?: number;
  /** Show an Undo toast that runs this action. */
  undo?: () => Promise<ActionResult>;
  success?: string;
}

interface Store {
  timer: RunningTimer | null;
  /** Every timer the person has (running and paused), from the server. */
  timers: TimerView[];
  /** Server time minus device time, ms. */
  skew: number;
  pendingSwitch: TimerTask | null;
  /** Task that just went over its estimate with no reason (§5.5). */
  overrun: TimerTask | null;
  clearOverrun: () => void;
  syncTimers: (heartbeat?: boolean) => Promise<void>;
  setTimers: (timers: TimerView[]) => void;
  /** Apply pending optimistic changes to a server task. */
  local: <T extends TaskView>(t: T) => T;
  /** Run a server action with an optimistic patch. Resolves to the final result. */
  /**
   * Run a server action with an optimistic patch. `run` receives the version to write against:
   * undefined on the first try (use the task's own), the newer version after "Apply mine".
   */
  mutate: (
    taskId: string | null,
    patch: TaskPatch,
    run: (version?: number) => Promise<ActionResult>,
    opts: MutateOptions,
  ) => Promise<ActionResult>;
  pending: boolean;
  startTimer: (task: TimerTask) => Promise<void>;
  confirmSwitch: () => Promise<void>;
  cancelSwitch: () => void;
  pauseTimer: (taskId: string) => Promise<void>;
  /** Stop the given timer, or the running one. */
  stopTimer: (taskId?: string) => Promise<void>;
}

const Ctx = createContext<Store | null>(null);
const RETRY_FOR_MS = 60_000;

const isNetworkError = (e: unknown) =>
  e instanceof TypeError || (e instanceof Error && /fetch|network|Failed to/i.test(e.message));

export function StoreProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [overrides, setOverrides] = useState<Record<string, TaskPatch>>({});
  const [timers, setTimers] = useState<TimerView[]>([]);
  const [skew, setSkew] = useState(0);
  const [pendingSwitch, setPendingSwitch] = useState<TimerTask | null>(null);
  const [overrun, setOverrun] = useState<TimerTask | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [pending, startTransition] = useTransition();
  const seq = useRef(0);

  const local = useCallback(
    <T extends TaskView>(t: T): T => ({
      ...t,
      ...(overrides[t.id] as Partial<T>),
    }),
    [overrides],
  );

  const clear = useCallback((taskId: string | null, token: number) => {
    if (!taskId) return;
    setOverrides((o) => {
      const cur = o[taskId] as (TaskPatch & { __token?: number }) | undefined;
      if (!cur || cur.__token !== token) return o; // a newer change owns this override
      const next = { ...o };
      delete next[taskId];
      return next;
    });
  }, []);

  // Per task: the newest version our own saves produced, and a queue so edits to the same
  // task go one after another. Without these, two quick edits by the same person would
  // conflict with each other (the second would carry the version the first replaced).
  const versions = useRef<Record<string, number>>({});
  const queues = useRef<Record<string, Promise<unknown>>>({});

  // Saves in flight. Leaving the page while one is pending would drop it, so the browser
  // asks first (SPEC.md UI/UX: input is never lost on navigation).
  const inflight = useRef(0);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (inflight.current > 0) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const mutate = useCallback<Store["mutate"]>(
    async (taskId, patch, run, opts) => {
      inflight.current += 1;
      try {
        return await runMutation(taskId, patch, run, opts);
      } finally {
        inflight.current -= 1;
      }
    },
    // runMutation is declared below; it is recreated only when its own deps change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  async function runMutation(
    ...[taskId, patch, run, opts]: Parameters<Store["mutate"]>
  ): Promise<ActionResult> {
    const token = ++seq.current;
    if (taskId)
      setOverrides((o) => ({ ...o, [taskId]: { ...o[taskId], ...patch, __token: token } }));
    const previous = taskId ? (queues.current[taskId] ?? Promise.resolve()) : Promise.resolve();
    let release: () => void = () => {};
    if (taskId) queues.current[taskId] = new Promise<void>((r) => (release = r));
    await previous.catch(() => {});
    const started = Date.now();
    let offlineToast: string | number | undefined;
    let result: ActionResult;
    for (;;) {
      try {
        // Newest of: our own last save, or the version the screen is showing.
        const known = taskId ? Math.max(versions.current[taskId] ?? 0, opts.version ?? 0) : 0;
        result = await run(known || undefined);
        if (taskId && result.ok && typeof result.version === "number") {
          versions.current[taskId] = Math.max(versions.current[taskId] ?? 0, result.version);
        }
        break;
      } catch (e) {
        if (isNetworkError(e) && Date.now() - started < RETRY_FOR_MS) {
          offlineToast ??= toast.loading("Connection lost. Reconnecting… your change is kept.", {
            duration: Infinity,
          });
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }
        result = {
          ok: false,
          error: isNetworkError(e)
            ? "We couldn’t reach the server for a minute, so your change wasn’t saved."
            : "Something went wrong. Your change wasn’t saved.",
        };
        break;
      }
    }
    if (offlineToast !== undefined) toast.dismiss(offlineToast);
    release();

    if (result.ok) {
      startTransition(() => {
        router.refresh();
        clear(taskId, token);
      });
      if (opts.undo) {
        const undo = opts.undo;
        toast(opts.success ?? `Saved ${opts.label}`, {
          action: {
            label: "Undo",
            onClick: () =>
              void undo().then((r) =>
                r.ok ? startTransition(() => router.refresh()) : toast.error(r.error),
              ),
          },
        });
      } else if (opts.success) toast(opts.success);
      return result;
    }
    if (result.code === "CONFLICT" && result.current) {
      // Keep the override visible until the person decides.
      setConflict({
        label: opts.label,
        current: result.current,
        rollback: () => {
          clear(taskId, token);
          startTransition(() => router.refresh());
        },
        retry: (version) => run(version),
      });
      return result;
    }
    clear(taskId, token);
    toast.error(result.error);
    return result;
  }

  const syncTimers = useCallback(async (heartbeat = true) => {
    const sent = Date.now();
    try {
      const res = await fetch(`/api/timers${heartbeat ? "" : "?heartbeat=0"}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!res.ok) return;
      const r = (await res.json()) as { timers: TimerView[]; serverNow: string };
      const got = Date.now();
      // Server time at the midpoint of the round trip.
      setSkew(Date.parse(r.serverNow) - (sent + got) / 2);
      setTimers(r.timers);
    } catch {
      // Offline: keep showing what we had; the next sync corrects it.
    }
  }, []);

  useEffect(() => {
    const first = window.setTimeout(() => void syncTimers(), 0);
    const every = window.setInterval(() => void syncTimers(), SYNC_MS);
    const now = () => void syncTimers();
    const onVisible = () => document.visibilityState === "visible" && now();
    const onEvent = (e: Event) => {
      const d = (e as CustomEvent<{ action?: string; entityType?: string }>).detail;
      if (d?.action?.startsWith("timer.") || d?.action === "access.revoked") void syncTimers(false);
    };
    window.addEventListener("focus", now);
    window.addEventListener("online", now);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(TASK_EVENT, onEvent);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
      window.removeEventListener("focus", now);
      window.removeEventListener("online", now);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(TASK_EVENT, onEvent);
    };
  }, [syncTimers]);

  const timer = useMemo<RunningTimer | null>(() => {
    const r = timers.find((t) => t.state === "RUNNING" && t.segmentStartedAt);
    if (!r) return null;
    return {
      task: { id: r.taskId, key: r.key, title: r.title },
      startedAt: Date.parse(r.segmentStartedAt!) - skew,
      carriedMs: r.loggedMs,
    };
  }, [timers, skew]);

  const refresh = useCallback(() => startTransition(() => router.refresh()), [router]);

  const start = useCallback(
    async (task: TimerTask, confirmSwitch: boolean) => {
      const r = await startTimerAction(task.id, confirmSwitch).catch(() => null);
      if (!r) return void toast.error("You’re offline. The timer didn’t start.");
      if (r.ok) {
        setTimers(r.timers);
        setPendingSwitch(null);
        refresh();
        return;
      }
      if (r.code === "SWITCH_NEEDED") return void setPendingSwitch(task);
      if (r.code === "CONFLICT") void syncTimers(false);
      toast.error(r.error);
    },
    [refresh, syncTimers],
  );

  const startTimer = useCallback((task: TimerTask) => start(task, false), [start]);

  const confirmSwitch = useCallback(async () => {
    if (pendingSwitch) await start(pendingSwitch, true);
  }, [pendingSwitch, start]);

  const pauseTimer = useCallback(
    async (taskId: string) => {
      const r = await pauseTimerAction(taskId).catch(() => null);
      if (!r) return void toast.error("You’re offline. The timer is still running.");
      if (r.ok) setTimers(r.timers);
      else {
        toast.error(r.error);
        void syncTimers(false);
      }
      refresh();
    },
    [refresh, syncTimers],
  );

  const stopTimer = useCallback(
    async (taskId?: string) => {
      const target = taskId ?? timer?.task.id;
      if (!target) return;
      const view = timers.find((t) => t.taskId === target);
      const r = await stopTimerAction(target).catch(() => null);
      if (!r) return void toast.error("You’re offline. The timer is still running.");
      if (!r.ok) {
        toast.error(r.error);
        void syncTimers(false);
        return;
      }
      setTimers(r.timers);
      refresh();
      if (r.overrun && view) setOverrun({ id: view.taskId, key: view.key, title: view.title });
      else toast("Timer stopped.");
    },
    [timer, timers, refresh, syncTimers],
  );

  const value = useMemo<Store>(
    () => ({
      timer,
      timers,
      skew,
      pendingSwitch,
      overrun,
      clearOverrun: () => setOverrun(null),
      syncTimers,
      setTimers,
      local,
      mutate,
      pending,
      startTimer,
      confirmSwitch,
      cancelSwitch: () => setPendingSwitch(null),
      pauseTimer,
      stopTimer,
    }),
    [
      timer,
      timers,
      skew,
      pendingSwitch,
      overrun,
      syncTimers,
      local,
      mutate,
      pending,
      startTimer,
      confirmSwitch,
      pauseTimer,
      stopTimer,
    ],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {/* §4.3 / §8.2: edit conflict action popup. */}
      <Modal
        open={!!conflict}
        onOpenChange={(o) => {
          if (!o && conflict) {
            conflict.rollback();
            setConflict(null);
          }
        }}
        title="Someone else just changed this task"
        description={`Your change to ${conflict?.label ?? "this task"} wasn’t saved because the task changed first. Here is what it says now.`}
      >
        <dl className="border-border mb-4 grid grid-cols-[100px_1fr] gap-x-3 gap-y-1 rounded-md border p-3 text-sm">
          {conflict &&
            Object.entries(conflict.current)
              .filter(([k, v]) => k !== "version" && v !== undefined)
              .map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-fg-subtle capitalize">{k === "dueAt" ? "Due" : k}</dt>
                  <dd className="truncate">
                    {v === null ? "—" : k === "dueAt" ? String(v).slice(0, 10) : String(v)}
                  </dd>
                </div>
              ))}
        </dl>
        <div className="flex justify-end gap-2">
          <Button
            onClick={() => {
              conflict?.rollback();
              setConflict(null);
            }}
          >
            Keep theirs
          </Button>
          <Button
            variant="primary"
            onClick={async () => {
              const c = conflict;
              setConflict(null);
              if (!c) return;
              const r = await c.retry(Number(c.current.version));
              if (r.ok) startTransition(() => router.refresh());
              else toast.error(r.error);
              c.rollback();
            }}
          >
            Apply mine
          </Button>
        </div>
      </Modal>
    </Ctx.Provider>
  );
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}
