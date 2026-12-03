"use client";

import {
  CalendarDays,
  FolderOpen,
  GanttChart,
  Kanban,
  List,
  Plus,
  Table2,
  Upload,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { singleKeyOn, typingOrBusy } from "@/lib/shortcuts";
import type { Person, TaskDetail as Detail, TaskView, Workflow } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BulkBar } from "./bulk-bar";
import { FilterBar } from "./filter-bar";
import { NewTaskDialog } from "./new-task-dialog";
import { SavedViews, type SavedViewItem } from "./saved-views";
import { TaskBoard } from "./task-board";
import { TaskList } from "./task-list";
import { TaskTable } from "./task-table";
import { WorkflowProvider } from "./workflow-context";

// The panel is only needed when a task is open: its own chunk, still server-rendered.
const TaskDetail = dynamic(() => import("./detail/task-detail").then((m) => m.TaskDetail));

// Separate chunks, but server-rendered so their content paints with the page (LCP, §12).
const CalendarView = dynamic(() => import("./calendar-view"));
const TimelineView = dynamic(() => import("./timeline-view"));

export type Layout = "table" | "board" | "list" | "calendar" | "timeline";
const LAYOUTS: { id: Layout; label: string; icon: typeof Table2 }[] = [
  { id: "table", label: "Table", icon: Table2 },
  { id: "board", label: "Board", icon: Kanban },
  { id: "list", label: "List", icon: List },
  { id: "calendar", label: "Calendar", icon: CalendarDays },
  { id: "timeline", label: "Timeline", icon: GanttChart },
];

export function ProjectView({
  projectId,
  workspaceId,
  title,
  tasks,
  total,
  byStatus,
  limit,
  layout,
  selected,
  today,
  canCreate,
  canImport = false,
  canEdit,
  isManager,
  workflow,
  members,
  labels,
  views,
}: {
  projectId: string;
  workspaceId: string;
  title: string;
  tasks: TaskView[];
  /** Matching top-level tasks in all, and per status; `tasks` may be the first page only. */
  total: number;
  byStatus: Record<string, number>;
  limit: number;
  layout: Layout;
  selected: Detail | null;
  today: string;
  canCreate: boolean;
  /** Imports are on for this workspace and the person can create tasks (§10). */
  canImport?: boolean;
  canEdit: boolean;
  isManager: boolean;
  workflow: Workflow;
  members: Person[];
  labels: string[];
  views: SavedViewItem[];
}) {
  const params = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const base = (() => {
    const p = new URLSearchParams(params.toString());
    p.delete("task");
    return p;
  })();
  const baseHref = `/projects/${projectId}${base.size ? `?${base}` : ""}`;
  const hrefFor = (id: string) => {
    const p = new URLSearchParams(base);
    p.set("task", id);
    return `/projects/${projectId}?${p}`;
  };
  const layoutHref = (l: Layout) => {
    const p = new URLSearchParams(base);
    if (l === "table") p.delete("view");
    else p.set("view", l);
    return `/projects/${projectId}${p.size ? `?${p}` : ""}`;
  };
  // "C" creates a task (§3.3), unless the person is typing, a dialog or menu is open, or
  // single-key shortcuts are switched off (WCAG 2.1.4).
  useEffect(() => {
    if (!canCreate) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "c" || e.shiftKey || !singleKeyOn() || typingOrBusy(e)) return;
      e.preventDefault();
      setCreating(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canCreate]);

  const toggle = (id: string) =>
    setSelection((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const filtered = !!(
    params.get("q") ||
    params.getAll("status").length ||
    params.getAll("priority").length ||
    params.getAll("assignee").length ||
    params.getAll("label").length
  );

  return (
    <WorkflowProvider workflows={{ [workspaceId]: workflow }}>
      <div className="relative flex h-full min-h-0">
        <div className="flex min-w-0 flex-1 flex-col">
          <PageHeader
            title={title}
            meta={
              layout !== "board" && total > tasks.length
                ? `${tasks.length.toLocaleString()} of ${total.toLocaleString()} tasks`
                : `${total.toLocaleString()} ${total === 1 ? "task" : "tasks"}`
            }
            actions={
              canCreate ? (
                <>
                  {canImport && (
                    <Link
                      href={`/projects/${projectId}/import`}
                      className="text-fg-muted hover:bg-bg-hover hover:text-fg inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-sm"
                    >
                      <Upload className="size-4" aria-hidden /> Import
                    </Link>
                  )}
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setCreating(true)}
                    aria-keyshortcuts="c"
                  >
                    <Plus /> New task
                  </Button>
                </>
              ) : undefined
            }
          />
          <div className="border-border flex flex-wrap items-center gap-1 border-b px-4 py-1.5 sm:px-6">
            <nav aria-label="Layout" className="flex flex-wrap gap-1">
              {LAYOUTS.map((l) => (
                <Link
                  key={l.id}
                  href={layoutHref(l.id)}
                  aria-current={layout === l.id ? "page" : undefined}
                  className={cn(
                    "text-fg-muted hover:bg-bg-hover inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-sm",
                    layout === l.id && "bg-bg-hover text-fg font-medium",
                  )}
                >
                  <l.icon className="size-4" aria-hidden />{" "}
                  <span className="hidden sm:inline">{l.label}</span>
                  <span className="sr-only sm:hidden">{l.label}</span>
                </Link>
              ))}
            </nav>
            <span className="bg-border mx-1 hidden h-5 w-px sm:block" aria-hidden />
            <FilterBar statuses={workflow.statuses} members={members} labels={labels} />
            <span className="ml-auto">
              <SavedViews views={views} projectId={projectId} />
            </span>
          </div>
          {canEdit && selection.size > 0 && (
            <BulkBar
              tasks={tasks.filter((t) => selection.has(t.id))}
              statuses={workflow.statuses}
              members={members}
              onClear={() => setSelection(new Set())}
            />
          )}
          <div className="min-h-0 flex-1 overflow-auto">
            {tasks.length === 0 ? (
              <EmptyState
                icon={<FolderOpen />}
                title={filtered ? "No tasks match these filters." : "No tasks in this project yet."}
                action={
                  canCreate && !filtered ? (
                    <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
                      <Plus /> New task
                    </Button>
                  ) : undefined
                }
              />
            ) : layout === "board" ? (
              <TaskBoard
                tasks={tasks}
                statuses={workflow.statuses}
                moves={workflow.moves}
                hrefFor={hrefFor}
                canEdit={canEdit}
                isManager={isManager}
                counts={byStatus}
                allHref={(status) => {
                  const p = new URLSearchParams(base);
                  p.delete("view");
                  p.delete("status");
                  p.set("status", status);
                  return `/projects/${projectId}?${p}`;
                }}
              />
            ) : layout === "list" ? (
              <TaskList tasks={tasks} statuses={workflow.statuses} hrefFor={hrefFor} />
            ) : layout === "calendar" ? (
              <CalendarView tasks={tasks} today={today} hrefFor={hrefFor} />
            ) : layout === "timeline" ? (
              <TimelineView tasks={tasks} today={today} hrefFor={hrefFor} />
            ) : (
              <TaskTable
                tasks={tasks}
                hrefFor={hrefFor}
                selectedId={selected?.id}
                today={today}
                canEdit={canEdit}
                selection={canEdit ? selection : undefined}
                onToggle={toggle}
                onToggleAll={() =>
                  setSelection((s) =>
                    tasks.every((t) => s.has(t.id)) ? new Set() : new Set(tasks.map((t) => t.id)),
                  )
                }
              />
            )}
            {layout !== "board" && total > tasks.length && tasks.length >= limit && (
              <div className="flex items-center justify-center gap-3 p-4 text-sm">
                <span className="text-fg-subtle">
                  Showing {tasks.length.toLocaleString()} of {total.toLocaleString()}
                </span>
                <Link
                  href={(() => {
                    const p = new URLSearchParams(base);
                    p.set("limit", String(limit + 200));
                    return `/projects/${projectId}?${p}`;
                  })()}
                  scroll={false}
                  className={buttonVariants({ size: "sm" })}
                >
                  Show more
                </Link>
              </div>
            )}
          </div>
        </div>
        {selected && (
          <div className="border-border bg-bg shadow-float absolute inset-0 z-20 border-l sm:left-auto sm:w-[min(560px,90%)] xl:static xl:w-[480px] xl:shadow-none">
            <TaskDetail key={selected.id} task={selected} mode="panel" closeHref={baseHref} />
          </div>
        )}
        {canCreate && (
          <NewTaskDialog
            open={creating}
            onOpenChange={setCreating}
            projectId={projectId}
            workspaceId={workspaceId}
            statuses={workflow.statuses}
            members={members}
            hrefFor={hrefFor}
          />
        )}
      </div>
    </WorkflowProvider>
  );
}
