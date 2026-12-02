"use client";

import {
  Calendar,
  CheckSquare,
  Maximize2,
  MessageSquare,
  Pause,
  Play,
  User,
  X,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useStore } from "@/components/app/store";
import { Button } from "@/components/ui/button";
import { Avatar, Label } from "@/components/ui/misc";
import { PriorityBadge } from "@/components/ui/status";
import { projectById, userById, type SampleTask } from "@/lib/sample/data";
import { formatShortDate } from "@/lib/utils";
import { StatusMenu } from "./status-menu";
import { TimeSummary } from "./time-summary";

function Prop({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_1fr] items-center gap-2 py-1 text-sm">
      <span className="text-fg-subtle flex items-center gap-2 [&_svg]:size-4">
        {icon}
        {label}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function TaskDetail({
  task,
  mode,
  closeHref,
}: {
  task: SampleTask;
  mode: "panel" | "page";
  closeHref?: string;
}) {
  const { timer, startTimer, stopTimer } = useStore();
  const project = projectById(task.projectId);
  const running = timer?.taskId === task.id;
  const canTrack = !["Done", "Cancelled", "Blocked", "On hold"].includes(task.status);

  return (
    <article className="flex h-full flex-col" aria-labelledby={`task-title-${task.id}`}>
      <div className="border-border flex h-12 shrink-0 items-center gap-2 border-b px-4">
        <span className="text-fg-subtle truncate text-sm">
          {project?.workspace.name} / {project?.name} / <span className="tabular">{task.key}</span>
        </span>
        <div className="ml-auto flex items-center gap-1">
          {mode === "panel" && (
            <Link
              href={`/tasks/${task.id}`}
              className="text-fg-muted hover:bg-bg-hover inline-flex size-8 items-center justify-center rounded-md"
              aria-label="Open as full page"
            >
              <Maximize2 className="size-4" />
            </Link>
          )}
          {closeHref && (
            <Link
              href={closeHref}
              scroll={false}
              className="text-fg-muted hover:bg-bg-hover inline-flex size-8 items-center justify-center rounded-md"
              aria-label="Close task"
            >
              <X className="size-4" />
            </Link>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          className={mode === "page" ? "mx-auto max-w-3xl px-4 py-6 sm:px-6" : "px-4 py-5 sm:px-6"}
        >
          <h2 id={`task-title-${task.id}`} className="text-xl font-semibold">
            {task.title}
          </h2>

          <div className="border-border mt-4 border-b pb-4">
            <Prop icon={<CheckSquare />} label="Status">
              <StatusMenu task={task} />
            </Prop>
            <Prop icon={<span className="size-4" />} label="Priority">
              <PriorityBadge priority={task.priority} />
            </Prop>
            <Prop icon={<User />} label="Assignees">
              <span className="flex flex-wrap items-center gap-2">
                {task.assigneeIds.map((id) => (
                  <span key={id} className="inline-flex items-center gap-1.5">
                    <Avatar userId={id} size="sm" />
                    {userById(id)?.name}
                    {id === task.accountableId && task.assigneeIds.length > 1 && (
                      <span className="text-fg-subtle text-xs">(accountable)</span>
                    )}
                  </span>
                ))}
              </span>
            </Prop>
            <Prop icon={<Calendar />} label="Due">
              <span className="tabular">
                {task.due ? (
                  formatShortDate(task.due)
                ) : (
                  <span className="text-fg-subtle">No due date</span>
                )}
              </span>
            </Prop>
            <Prop icon={<span className="size-4" />} label="Labels">
              <span className="flex flex-wrap gap-1">
                {task.labels.map((l) => (
                  <Label key={l}>{l}</Label>
                ))}
              </span>
            </Prop>
          </div>

          <section className="border-border border-b py-4" aria-labelledby="time-h">
            <div className="mb-3 flex items-center justify-between">
              <h3 id="time-h" className="text-sm font-medium">
                Time
              </h3>
              {running ? (
                <Button size="sm" onClick={stopTimer}>
                  <Pause /> Stop timer
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!canTrack}
                  onClick={() => startTimer(task.id)}
                >
                  <Play /> Start timer
                </Button>
              )}
            </div>
            <TimeSummary task={task} />
          </section>

          <section className="border-border border-b py-4" aria-labelledby="desc-h">
            <h3 id="desc-h" className="mb-2 text-sm font-medium">
              Description
            </h3>
            <p className="text-fg-muted text-sm leading-6">{task.description}</p>
          </section>

          <section className="py-4" aria-labelledby="sub-h">
            <h3 id="sub-h" className="mb-2 flex items-center gap-2 text-sm font-medium">
              Subtasks{" "}
              <span className="text-fg-subtle tabular">
                {task.subtasks.done}/{task.subtasks.total}
              </span>
            </h3>
            {task.subtasks.total === 0 ? (
              <p className="text-fg-subtle text-sm">No subtasks.</p>
            ) : (
              <div className="bg-bg-muted h-1.5 overflow-hidden rounded-full">
                <div
                  className="bg-success h-full"
                  style={{ width: `${(task.subtasks.done / task.subtasks.total) * 100}%` }}
                />
              </div>
            )}
          </section>

          <section className="border-border border-t py-4" aria-labelledby="act-h">
            <h3 id="act-h" className="mb-3 flex items-center gap-2 text-sm font-medium">
              <MessageSquare className="text-fg-subtle size-4" aria-hidden /> Comments
              <span className="text-fg-subtle tabular">{task.comments}</span>
            </h3>
            <div className="border-border text-fg-subtle rounded-md border px-3 py-2 text-sm">
              Write a comment…
            </div>
          </section>
        </div>
      </div>
    </article>
  );
}
