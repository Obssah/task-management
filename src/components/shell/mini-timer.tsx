"use client";

/**
 * Top-bar timer (SPEC.md §5.3) and the switch confirmation. The other timer popups load only
 * when one is due (timer-popups.tsx). Every answer goes to the server; other tabs follow
 * through live events.
 */
import { Pause, Play, Square, Timer } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useStore } from "@/components/app/store";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { formatClock } from "@/lib/utils";

const TimerPopups = dynamic(() => import("./timer-popups"), { ssr: false });

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

export function MiniTimer() {
  const {
    timer,
    timers,
    startTimer,
    pauseTimer,
    stopTimer,
    pendingSwitch,
    confirmSwitch,
    cancelSwitch,
    overrun,
  } = useStore();
  const now = useNow(!!timer);
  const task = timer?.task;
  const paused = !timer ? timers.find((t) => t.state === "PAUSED" && !t.reviewPending) : null;
  const needPopups =
    !!overrun || timers.some((t) => t.reviewPending || (t.state === "RUNNING" && t.promptKind));

  return (
    <>
      {timer && task ? (
        <div
          className="border-border bg-bg-subtle flex h-8 items-center gap-1.5 rounded-md border pr-1 pl-2.5"
          role="timer"
          aria-label={`Timer running on ${task.key}`}
        >
          <span className="bg-danger size-1.5 animate-pulse rounded-full" aria-hidden />
          <Link
            href={`/tasks/${task.id}`}
            className="text-fg-muted hover:text-fg hidden max-w-48 truncate text-sm md:block"
          >
            {task.key} {task.title}
          </Link>
          <span className="tabular text-sm font-medium">
            {formatClock(timer.carriedMs + Math.max(0, now - timer.startedAt))}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => void pauseTimer(task.id)}
            aria-label="Pause timer"
          >
            <Pause className="!size-3.5" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => void stopTimer(task.id)}
            aria-label="Stop timer"
          >
            <Square className="!size-3.5 fill-current" />
          </Button>
        </div>
      ) : paused ? (
        <div className="border-border flex h-8 items-center gap-1.5 rounded-md border pr-1 pl-2.5">
          <span className="text-fg-subtle text-xs">Paused</span>
          <Link
            href={`/tasks/${paused.taskId}`}
            className="text-fg-muted hover:text-fg hidden max-w-40 truncate text-sm md:block"
          >
            {paused.key}
          </Link>
          <span className="tabular text-fg-muted text-sm">{formatClock(paused.loggedMs)}</span>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() =>
              void startTimer({ id: paused.taskId, key: paused.key, title: paused.title })
            }
            aria-label={`Resume timer on ${paused.key}`}
          >
            <Play className="!size-3.5" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => void stopTimer(paused.taskId)}
            aria-label="Stop timer"
          >
            <Square className="!size-3.5 fill-current" />
          </Button>
        </div>
      ) : (
        <span className="text-fg-subtle hidden items-center gap-1.5 text-sm md:flex">
          <Timer className="size-4" aria-hidden /> No timer running
        </span>
      )}

      {/* §5.3: starting a timer while another runs. */}
      <Modal
        open={!!pendingSwitch}
        onOpenChange={(o) => !o && cancelSwitch()}
        title="Switch timer?"
        description={`Your timer on ${task?.key ?? "another task"} will pause, and a new one starts on ${pendingSwitch?.key ?? "this task"}.`}
      >
        <div className="flex justify-end gap-2">
          <Button onClick={cancelSwitch}>Keep current</Button>
          <Button variant="primary" onClick={() => void confirmSwitch()} autoFocus>
            Switch timer
          </Button>
        </div>
      </Modal>

      {needPopups && <TimerPopups />}
    </>
  );
}
