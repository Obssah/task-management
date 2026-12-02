"use client";

import { Square, Timer } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useStore } from "@/components/app/store";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { taskById } from "@/lib/sample/data";
import { formatClock } from "@/lib/utils";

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
  const { timer, stopTimer, pendingSwitch, confirmSwitch, cancelSwitch } = useStore();
  const now = useNow(!!timer);
  const task = timer ? taskById(timer.taskId) : undefined;
  const pending = pendingSwitch ? taskById(pendingSwitch) : undefined;

  return (
    <>
      {timer && task ? (
        <div
          className="border-border bg-bg-subtle flex h-8 items-center gap-2 rounded-md border pr-1 pl-2.5"
          role="timer"
          aria-label="Running timer"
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
          <Button size="icon-sm" variant="ghost" onClick={stopTimer} aria-label="Stop timer">
            <Square className="!size-3.5 fill-current" />
          </Button>
        </div>
      ) : (
        <span className="text-fg-subtle hidden items-center gap-1.5 text-sm md:flex">
          <Timer className="size-4" aria-hidden /> No timer running
        </span>
      )}

      {/* §5.3 / §8.2 action popup: starting a timer while another runs. */}
      <Dialog open={!!pendingSwitch} onOpenChange={(o) => !o && cancelSwitch()}>
        <DialogContent
          title="Switch timer?"
          description={`Your timer on ${task?.key ?? "another task"} will pause, and a new one starts on ${pending?.key ?? "this task"}.`}
        >
          <div className="flex justify-end gap-2">
            <Button onClick={cancelSwitch}>Keep current</Button>
            <Button variant="primary" onClick={confirmSwitch} autoFocus>
              Switch timer
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
