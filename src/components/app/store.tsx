"use client";

/**
 * Client state: optimistic task changes and the running timer.
 *
 * Mutations (SPEC.md §3.3): a change is shown at once (an override on the server task), sent
 * to the server, and on success the page re-renders with server truth. On refusal it rolls
 * back with the server’s message; on a version conflict a popup shows what changed (§4.3);
 * on a lost connection it retries for up to 60 seconds before rolling back.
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
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import type { TaskView } from "@/lib/types";

/** Optimistic patch: any task field, including detail-only ones (e.g. `deleted`). */
export type TaskPatch = Partial<TaskView> & Record<string, unknown>;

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
  pendingSwitch: TimerTask | null;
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
  startTimer: (task: TimerTask) => void;
  confirmSwitch: () => void;
  cancelSwitch: () => void;
  stopTimer: () => void;
}

const Ctx = createContext<Store | null>(null);
const RETRY_FOR_MS = 60_000;

const isNetworkError = (e: unknown) =>
  e instanceof TypeError || (e instanceof Error && /fetch|network|Failed to/i.test(e.message));

export function StoreProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [overrides, setOverrides] = useState<Record<string, TaskPatch>>({});
  const [extraLogged, setExtraLogged] = useState<Record<string, number>>({});
  const [timer, setTimer] = useState<RunningTimer | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<TimerTask | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [pending, startTransition] = useTransition();
  const seq = useRef(0);

  const local = useCallback(
    <T extends TaskView>(t: T): T => ({
      ...t,
      ...(overrides[t.id] as Partial<T>),
      loggedMin: t.loggedMin + (extraLogged[t.id] ?? 0),
    }),
    [overrides, extraLogged],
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
      mutate,
      pending,
      startTimer,
      confirmSwitch,
      cancelSwitch: () => setPendingSwitch(null),
      stopTimer,
    }),
    [timer, pendingSwitch, local, mutate, pending, startTimer, confirmSwitch, stopTimer],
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
