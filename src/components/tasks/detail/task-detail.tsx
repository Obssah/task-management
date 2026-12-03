"use client";

import {
  Archive,
  ArrowRightLeft,
  Calendar,
  CheckSquare,
  Clock,
  Copy,
  Flag,
  Hash,
  LayoutTemplate,
  Link2,
  Maximize2,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Repeat,
  Square,
  Star,
  Tag,
  Trash2,
  User,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import {
  addChecklistItemAction,
  addDependencyAction,
  createTaskAction,
  duplicateTaskAction,
  removeDependencyAction,
  restoreTaskAction,
  saveTaskAsTemplateAction,
  searchForLinkAction,
  setArchivedAction,
  setAssigneesAction,
  setFieldValueAction,
  setLabelsAction,
  setRecurrenceAction,
  setRelatedAction,
  toggleFavoriteAction,
  trashTaskAction,
  updateChecklistItemAction,
  updateTaskAction,
} from "@/app/actions/tasks";
import { addManualEntryAction } from "@/app/actions/time";
import { useStore, type ActionResult } from "@/components/app/store";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Avatar } from "@/components/ui/misc";
import { PRIORITY_META, StatusIcon } from "@/components/ui/status";
import type { CustomFieldView, LinkedTask, Priority, TaskDetail as Detail } from "@/lib/types";
import { cn, formatDuration, parseDuration } from "@/lib/utils";
import { StatusMenu } from "../status-menu";
import { TimeSummary } from "../time-summary";
import { WorkflowProvider } from "../workflow-context";
import { fieldClass, InlineText, Row } from "./controls";
import { WhenVisible } from "@/components/ui/when-visible";
import { MoveDialog } from "./move-dialog";
import { RichTextView } from "./rich-text-view";

const DescriptionEditor = dynamic(() => import("./description-editor"), {
  ssr: false,
  loading: () => <div className="border-border min-h-28 rounded-md border" aria-busy="true" />,
});

// Collaboration loads after the panel paints, so it never weighs on the first screen (§12).
const Comments = dynamic(() => import("./comments").then((m) => m.Comments), {
  ssr: false,
  loading: () => <div className="border-border min-h-24 border-t py-4" aria-busy="true" />,
});
const FollowUps = dynamic(() => import("./follow-ups").then((m) => m.FollowUps), {
  ssr: false,
});
const TimePanel = dynamic(() => import("./time-panel").then((m) => m.TimePanel), {
  ssr: false,
  loading: () => <div className="min-h-16" aria-busy="true" />,
});
const TaskHistory = dynamic(() => import("./history").then((m) => m.TaskHistory), {
  ssr: false,
  loading: () => <div className="min-h-16" aria-busy="true" />,
});
const EntryDialog = dynamic(() => import("./time-dialogs").then((m) => m.EntryDialog), {
  ssr: false,
});
const ApprovalBanner = dynamic(() => import("./approvals").then((m) => m.ApprovalBanner), {
  ssr: false,
});

const PRIORITIES: Priority[] = ["URGENT", "HIGH", "MEDIUM", "LOW"];

export function TaskDetail({
  task: raw,
  mode,
  closeHref,
}: {
  task: Detail;
  mode: "panel" | "page";
  closeHref?: string;
}) {
  const { local, mutate, timer, timers, startTimer, pauseTimer, stopTimer } = useStore();
  const router = useRouter();
  const task = local(raw);
  const ro = !task.canEdit || task.deleted;
  const [editingDesc, setEditingDesc] = useState(false);
  const [saved, setSaved] = useState<"idle" | "saving" | "saved">("idle");

  /** Field edit with optimistic display and version check. */
  const edit = (
    label: string,
    patch: Parameters<typeof updateTaskAction>[2],
    view: Partial<Detail> = {},
  ) =>
    mutate(task.id, view, (v) => updateTaskAction(task.id, v ?? task.version, patch), {
      label,
      version: task.version,
    });

  const plain = (label: string, run: () => Promise<ActionResult>, success?: string) =>
    mutate(task.id, {}, run, { label, success });

  const running = timer?.task.id === task.id;
  const paused = !running && timers.some((t) => t.taskId === task.id && t.state === "PAUSED");
  const liveMs = useLiveExtra(running ? timer!.startedAt : null, task.loggedMin);
  const canTrack =
    !ro && task.canTrack && ["NOT_STARTED", "ACTIVE", "REVIEW"].includes(task.statusCategory);
  const [logOpen, setLogOpen] = useState(false);
  const [showEntries, setShowEntries] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const over = task.estimateMin !== null && task.loggedMin > task.estimateMin;

  // Keyboard flow (WCAG 2.4.3): a task opened from a row or card takes focus, so nobody has
  // to Tab past the whole list to reach it; Escape closes it and focus goes back to the row.
  const articleRef = useRef<HTMLElement>(null);
  const id = task.id;
  useEffect(() => {
    if (mode !== "panel") return;
    if (document.activeElement?.closest("[data-task-row]"))
      articleRef.current?.focus({ preventScroll: true });
    return () => {
      setTimeout(() => {
        const a = document.activeElement;
        if (a && a !== document.body) return;
        document
          .querySelector<HTMLElement>(`[data-task-row="${id}"]`)
          ?.focus({ preventScroll: true });
      }, 0);
    };
  }, [mode, id]);
  const onEscape = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape" || !closeHref || e.defaultPrevented) return;
    const t = e.target as HTMLElement;
    // Only Escape pressed in the panel itself; fields, editors, menus and dialogs use their own.
    if (!articleRef.current?.contains(t) || t.closest("input, textarea, select, [contenteditable]"))
      return;
    e.preventDefault();
    router.push(closeHref, { scroll: false });
  };

  return (
    <WorkflowProvider
      workflows={{
        [task.workspaceId]: {
          statuses: task.statuses,
          moves: { [task.statusId]: task.moves.map((m) => m.id) },
        },
      }}
    >
      <article
        ref={articleRef}
        tabIndex={-1}
        onKeyDown={onEscape}
        className="flex h-full flex-col outline-none"
        aria-labelledby={`task-title-${task.id}`}
      >
        <header className="border-border flex h-12 shrink-0 items-center gap-2 border-b px-4">
          <nav aria-label="Location" className="text-fg-subtle min-w-0 truncate text-sm">
            {task.workspaceName} / {task.projectName} /{" "}
            {task.parent && (
              <>
                <Link href={`/tasks/${task.parent.id}`} className="hover:underline">
                  {task.parent.key}
                </Link>{" "}
                /{" "}
              </>
            )}
            <span className="tabular">{task.key}</span>
          </nav>
          <div className="ml-auto flex items-center gap-1">
            {!task.deleted && (
              <Button
                size="icon"
                variant="ghost"
                aria-pressed={task.favorite}
                aria-label={task.favorite ? "Remove from favourites" : "Add to favourites"}
                onClick={() => plain("favourite", () => toggleFavoriteAction("TASK", task.id))}
              >
                <Star className={cn(task.favorite && "text-warning fill-current")} />
              </Button>
            )}
            {!ro && <TaskMenu task={task} />}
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
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div
            className={
              mode === "page" ? "mx-auto max-w-3xl px-4 py-6 sm:px-6" : "px-4 py-5 sm:px-6"
            }
          >
            {task.deleted && (
              <p
                role="status"
                className="border-warning/40 bg-warning-subtle mb-4 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm"
              >
                This task is in Trash.
                {task.canEdit && (
                  <Button
                    size="sm"
                    onClick={() => plain("restore", () => restoreTaskAction(task.id), "Restored")}
                  >
                    Restore
                  </Button>
                )}
              </p>
            )}
            {task.needsReassignment && !task.deleted && (
              <p
                role="status"
                className="border-warning/40 bg-warning-subtle mb-4 rounded-md border px-3 py-2 text-sm"
              >
                This task needs a new owner: its accountable assignee left or lost access.
              </p>
            )}
            {task.previousOccurrenceOpen && (
              <p
                role="status"
                className="border-border bg-bg-subtle text-fg-muted mb-4 rounded-md border px-3 py-2 text-sm"
              >
                The previous occurrence of this recurring task is still open.
              </p>
            )}

            <h2 id={`task-title-${task.id}`} className="text-xl font-semibold">
              {ro ? (
                task.title
              ) : (
                <InlineText
                  label="Title"
                  value={task.title}
                  onSave={(v) => v && edit("title", { title: v }, { title: v })}
                  className="py-0.5 text-xl font-semibold"
                />
              )}
            </h2>

            {!task.deleted && <ApprovalBanner taskId={task.id} />}

            <section aria-label="Properties" className="border-border mt-4 border-b pb-4">
              <Row icon={<CheckSquare />} label="Status">
                <StatusMenu task={task} isManager={task.isManager} readOnly={ro} />
                {task.blockedReason && task.statusCategory === "PAUSED" && (
                  <p className="text-fg-muted mt-0.5 px-1.5 text-xs">{task.blockedReason}</p>
                )}
              </Row>
              <Row icon={<Flag />} label="Priority" htmlFor={`prio-${task.id}`}>
                <select
                  id={`prio-${task.id}`}
                  className={fieldClass}
                  disabled={ro}
                  value={task.priority}
                  onChange={(e) => {
                    const p = e.target.value as Priority;
                    void mutate(
                      task.id,
                      { priority: p },
                      (v) => updateTaskAction(task.id, v ?? task.version, { priority: p }),
                      {
                        version: task.version,
                        label: "priority",
                        success: `Priority set to ${PRIORITY_META[p].label}`,
                      },
                    );
                  }}
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {PRIORITY_META[p].label}
                    </option>
                  ))}
                </select>
              </Row>
              <Row icon={<User />} label="Assignees">
                <AssigneePicker task={task} readOnly={ro} />
              </Row>
              <Row icon={<Calendar />} label="Due" htmlFor={`due-${task.id}`}>
                <div className="flex flex-wrap items-center gap-1">
                  <input
                    id={`due-${task.id}`}
                    type="date"
                    className={cn(fieldClass, "w-40")}
                    disabled={ro}
                    value={task.due ?? ""}
                    onChange={(e) =>
                      edit(
                        "due date",
                        { due: e.target.value || null, dueTime: task.dueTime },
                        { due: e.target.value || null },
                      )
                    }
                  />
                  {task.due && (
                    <input
                      type="time"
                      aria-label="Due time (optional)"
                      className={cn(fieldClass, "w-28")}
                      disabled={ro}
                      value={task.dueTime ?? ""}
                      onChange={(e) =>
                        edit(
                          "due time",
                          { due: task.due, dueTime: e.target.value || null },
                          { dueTime: e.target.value || null },
                        )
                      }
                    />
                  )}
                </div>
              </Row>
              <Row icon={<Calendar />} label="Start" htmlFor={`start-${task.id}`}>
                <input
                  id={`start-${task.id}`}
                  type="date"
                  className={cn(fieldClass, "w-40")}
                  disabled={ro}
                  value={task.startDate ?? ""}
                  onChange={(e) =>
                    edit(
                      "start date",
                      { startDate: e.target.value || null },
                      { startDate: e.target.value || null },
                    )
                  }
                />
              </Row>
              <Row icon={<Clock />} label="Estimate">
                {ro ? (
                  <span className="tabular px-1.5">
                    {task.estimateMin ? formatDuration(task.estimateMin * 60_000) : "—"}
                  </span>
                ) : (
                  <InlineText
                    label="Estimate"
                    placeholder="e.g. 2h 30m"
                    value={task.estimateMin ? formatDuration(task.estimateMin * 60_000) : ""}
                    onSave={(v) => {
                      const m = v ? parseDuration(v) : null;
                      if (v && m === null)
                        return void toast.error("Write the estimate like 2h 30m, 90m or 1.5h.");
                      void edit("estimate", { estimateMin: m }, { estimateMin: m });
                    }}
                  />
                )}
              </Row>
              <Row icon={<Tag />} label="Labels">
                <LabelEditor task={task} readOnly={ro} />
              </Row>
              <Row icon={<Repeat />} label="Repeats">
                <RecurrenceEditor task={task} readOnly={ro} />
              </Row>
              {task.fields.map((f) => (
                <Row key={f.id} icon={<Hash />} label={f.name} htmlFor={`f-${f.id}`}>
                  <FieldEditor field={f} task={task} readOnly={ro} />
                </Row>
              ))}
            </section>

            <section className="border-border border-b py-4" aria-labelledby={`time-h-${task.id}`}>
              <div className="mb-3 flex items-center justify-between">
                <h3 id={`time-h-${task.id}`} className="text-sm font-medium">
                  Time
                </h3>
                {running ? (
                  <div className="flex gap-1.5">
                    <Button size="sm" onClick={() => void pauseTimer(task.id)}>
                      <Pause /> Pause
                    </Button>
                    <Button size="sm" onClick={() => void stopTimer(task.id)}>
                      <Square className="fill-current" /> Stop
                    </Button>
                  </div>
                ) : (
                  <div className="flex gap-1.5">
                    {!ro && task.canTrack && (
                      <Button size="sm" variant="ghost" onClick={() => setLogOpen(true)}>
                        <Plus /> Log time
                      </Button>
                    )}
                    {paused && (
                      <Button size="sm" onClick={() => void stopTimer(task.id)}>
                        <Square className="fill-current" /> Stop
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!canTrack}
                      onClick={() =>
                        void startTimer({ id: task.id, key: task.key, title: task.title })
                      }
                    >
                      <Play /> {paused ? "Resume" : "Start timer"}
                    </Button>
                  </div>
                )}
              </div>
              <TimeSummary task={task} extraMs={liveMs} />
              {!task.trackingOn && (
                <p className="text-fg-subtle mt-2 text-sm">Time tracking is off for this task.</p>
              )}
              {task.projectedFinish && (
                <p className="text-fg-muted mt-2 text-sm">
                  At the assignee’s working hours, the remaining estimate runs out{" "}
                  <span className="text-fg font-medium">
                    {new Intl.DateTimeFormat(undefined, {
                      weekday: "long",
                      day: "numeric",
                      month: "short",
                      hour: "numeric",
                      minute: "2-digit",
                    }).format(new Date(task.projectedFinish))}
                  </span>
                  .
                </p>
              )}
              {(over || task.overrunReason) && (
                <div className="mt-3">
                  <p className="text-fg-subtle mb-1 text-xs">Overrun reason</p>
                  {ro ? (
                    <p className="text-sm">{task.overrunReason ?? "—"}</p>
                  ) : (
                    <InlineText
                      label="Overrun reason"
                      placeholder="Why did it take longer?"
                      value={task.overrunReason ?? ""}
                      onSave={(v) =>
                        edit(
                          "overrun reason",
                          { overrunReason: v || null },
                          { overrunReason: v || null },
                        )
                      }
                    />
                  )}
                </div>
              )}
              {showEntries ? (
                <TimePanel
                  taskId={task.id}
                  version={task.version}
                  isManager={task.isManager}
                  tracking={task.tracking}
                  readOnly={ro}
                  refreshKey={task.loggedMin}
                />
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  className="mt-2 -ml-2"
                  onClick={() => setShowEntries(true)}
                  aria-expanded={false}
                >
                  Show entries and history
                </Button>
              )}
              {logOpen && (
                <EntryDialog
                  open={logOpen}
                  onClose={() => setLogOpen(false)}
                  title="Log time"
                  submit={async (v) => {
                    const r = await addManualEntryAction(task.id, v);
                    if (!r.ok) return r.error;
                    toast(
                      r.pending ? "Logged. It counts once a manager approves it." : "Time logged.",
                    );
                    router.refresh();
                    return null;
                  }}
                />
              )}
            </section>

            <section className="border-border border-b py-4" aria-labelledby={`desc-h-${task.id}`}>
              <div className="mb-2 flex items-center justify-between">
                <h3 id={`desc-h-${task.id}`} className="text-sm font-medium">
                  Description
                </h3>
                <span role="status" aria-live="polite" className="text-fg-subtle text-xs">
                  {saved === "saving" ? "Saving…" : saved === "saved" ? "Saved" : ""}
                </span>
              </div>
              {editingDesc ? (
                <DescriptionEditor
                  initial={task.descriptionDoc}
                  onDone={() => setEditingDesc(false)}
                  onSave={async (doc) => {
                    setSaved("saving");
                    const r = await mutate(
                      task.id,
                      {},
                      (v) => updateTaskAction(task.id, v ?? task.version, { description: doc }),
                      { version: task.version, label: "description" },
                    );
                    setSaved(r.ok ? "saved" : "idle");
                  }}
                />
              ) : task.descriptionDoc ? (
                <div
                  role={ro ? undefined : "button"}
                  tabIndex={ro ? undefined : 0}
                  aria-label={ro ? undefined : "Edit description"}
                  onClick={() => !ro && setEditingDesc(true)}
                  onKeyDown={(e) => !ro && e.key === "Enter" && setEditingDesc(true)}
                  className={cn("rounded-md px-1 py-0.5", !ro && "hover:bg-bg-subtle cursor-text")}
                >
                  <RichTextView doc={task.descriptionDoc} />
                </div>
              ) : ro ? (
                <p className="text-fg-subtle text-sm">No description.</p>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingDesc(true)}
                  className="border-border text-fg-subtle hover:border-border-strong w-full rounded-md border border-dashed px-3 py-3 text-left text-sm"
                >
                  Add a description…
                </button>
              )}
            </section>

            <Checklist task={task} readOnly={ro} />
            <Subtasks task={task} readOnly={ro} />
            <Links task={task} readOnly={ro} />

            <WhenVisible
              placeholder={
                <section
                  className="border-border border-t py-4"
                  aria-labelledby={`act-h-${task.id}`}
                >
                  <h3 id={`act-h-${task.id}`} className="text-sm font-medium">
                    Comments
                  </h3>
                </section>
              }
            >
              {!task.deleted && (
                <FollowUps
                  taskId={task.id}
                  assignees={task.assignees}
                  accountableId={task.accountableId}
                />
              )}
              <Comments taskId={task.id} headingId={`act-h-${task.id}`} />
            </WhenVisible>
            <section className="border-border border-t py-4" aria-labelledby={`hist-h-${task.id}`}>
              <div className="mb-2 flex items-center justify-between">
                <h3 id={`hist-h-${task.id}`} className="text-sm font-medium">
                  History
                </h3>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={showHistory}
                  onClick={() => setShowHistory((v) => !v)}
                >
                  {showHistory ? "Hide history" : "Show history"}
                </Button>
              </div>
              {showHistory && <TaskHistory taskId={task.id} version={task.version} canEdit={!ro} />}
            </section>
            <button type="button" className="sr-only" onClick={() => router.refresh()}>
              Refresh task
            </button>
          </div>
        </div>
      </article>
    </WorkflowProvider>
  );
}

// ------------------------------------------------------------------ assignees

function AssigneePicker({ task, readOnly }: { task: Detail; readOnly: boolean }) {
  const { mutate } = useStore();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [accountable, setAccountable] = useState<string | null>(null);
  const summary =
    task.assignees.length === 0 ? (
      <span className="text-fg-subtle">Unassigned</span>
    ) : (
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {task.assignees.map((p) => (
          <span key={p.id} className="inline-flex items-center gap-1.5">
            <Avatar person={p} size="sm" />
            {p.name}
            {p.id === task.accountableId && task.assignees.length > 1 && (
              <span className="text-fg-subtle text-xs">(accountable)</span>
            )}
          </span>
        ))}
      </span>
    );
  if (readOnly) return <div className="px-1.5">{summary}</div>;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setChosen(task.assignees.map((a) => a.id));
          setAccountable(task.accountableId);
          setOpen(true);
        }}
        className="hover:bg-bg-hover w-full rounded-md px-1.5 py-0.5 text-left"
      >
        <span className="sr-only">Change assignees: </span>
        {summary}
      </button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Assignees"
        description="One person is accountable for delivery; the others help (§3.1)."
      >
        <fieldset className="max-h-72 space-y-1 overflow-y-auto">
          <legend className="sr-only">Workspace members</legend>
          {task.members.map((m) => {
            const on = chosen.includes(m.id);
            return (
              <div
                key={m.id}
                className="hover:bg-bg-subtle flex items-center gap-2 rounded-md px-2 py-1"
              >
                <input
                  id={`as-${m.id}`}
                  type="checkbox"
                  checked={on}
                  onChange={() => {
                    const next = on ? chosen.filter((c) => c !== m.id) : [...chosen, m.id];
                    setChosen(next);
                    if (!next.includes(accountable ?? "")) setAccountable(next[0] ?? null);
                  }}
                />
                <label htmlFor={`as-${m.id}`} className="flex flex-1 items-center gap-2 text-sm">
                  <Avatar person={m} size="sm" /> {m.name}
                </label>
                {on && chosen.length > 1 && (
                  <label className="text-fg-muted flex items-center gap-1 text-xs">
                    <input
                      type="radio"
                      name="accountable"
                      checked={accountable === m.id}
                      onChange={() => setAccountable(m.id)}
                    />
                    Accountable
                  </label>
                )}
              </div>
            );
          })}
        </fieldset>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => {
              setOpen(false);
              const people = task.members.filter((m) => chosen.includes(m.id));
              void mutate(
                task.id,
                { assignees: people, accountableId: accountable },
                (v) => setAssigneesAction(task.id, v ?? task.version, chosen, accountable),
                {
                  version: task.version,
                  label: "assignees",
                  success: "Assignees updated",
                },
              );
            }}
          >
            Save
          </Button>
        </div>
      </Modal>
    </>
  );
}

// ------------------------------------------------------------------ labels

function LabelEditor({ task, readOnly }: { task: Detail; readOnly: boolean }) {
  const { mutate } = useStore();
  const [draft, setDraft] = useState("");
  const save = (labels: string[]) =>
    mutate(task.id, { labels }, () => setLabelsAction(task.id, labels), { label: "labels" });
  return (
    <div className="flex flex-wrap items-center gap-1 px-1.5">
      {task.labels.map((l) => (
        <span
          key={l}
          className="border-border text-fg-muted inline-flex h-6 items-center gap-1 rounded border px-1.5 text-xs"
        >
          {l}
          {!readOnly && (
            <button
              type="button"
              aria-label={`Remove label ${l}`}
              onClick={() => void save(task.labels.filter((x) => x !== l))}
              className="text-fg-subtle hover:text-fg"
            >
              <X className="size-3" />
            </button>
          )}
        </span>
      ))}
      {!readOnly && (
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === ",") && draft.trim()) {
              e.preventDefault();
              void save([...task.labels, draft.trim()]);
              setDraft("");
            }
          }}
          placeholder={task.labels.length ? "Add" : "Add a label"}
          aria-label="Add a label"
          className="placeholder:text-fg-subtle h-6 w-24 bg-transparent text-xs outline-none"
        />
      )}
      {readOnly && task.labels.length === 0 && <span className="text-fg-subtle">—</span>}
    </div>
  );
}

// ------------------------------------------------------------------ recurrence

function RecurrenceEditor({ task, readOnly }: { task: Detail; readOnly: boolean }) {
  const { mutate } = useStore();
  const [open, setOpen] = useState(false);
  const rule = (task.recurrenceRule ?? null) as {
    freq?: string;
    interval?: number;
    weekdays?: number[];
    monthDay?: number;
  } | null;
  const [freq, setFreq] = useState(rule?.freq ?? "WEEKLY");
  const [interval, setIntervalN] = useState(rule?.interval ?? 1);
  const [weekdays, setWeekdays] = useState<number[]>(rule?.weekdays ?? []);
  const [mode, setMode] = useState<"SCHEDULE" | "COMPLETION">(task.recurrenceMode ?? "SCHEDULE");
  const label = task.recurrence
    ? `${task.recurrence}${task.recurrenceMode === "COMPLETION" ? ", after completion" : ""}`
    : "Doesn’t repeat";
  if (readOnly) return <span className="px-1.5">{label}</span>;
  const save = (r: unknown, m: "SCHEDULE" | "COMPLETION" | null) =>
    mutate(task.id, {}, (v) => setRecurrenceAction(task.id, v ?? task.version, r, m), {
      version: task.version,
      label: "repeat",
      success: m ? "Repeat schedule saved" : "No longer repeats",
    });
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="hover:bg-bg-hover w-full rounded-md px-1.5 py-0.5 text-left"
      >
        {label}
      </button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Repeat"
        description="Each occurrence is a fresh copy: checklist and subtasks start again."
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setOpen(false);
            void save({ freq, interval, weekdays: freq === "WEEKLY" ? weekdays : undefined }, mode);
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Every</span>
              <Input
                type="number"
                min={1}
                max={365}
                value={interval}
                onChange={(e) => setIntervalN(Number(e.target.value) || 1)}
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="font-medium">Unit</span>
              <select
                value={freq}
                onChange={(e) => setFreq(e.target.value)}
                className="border-border-strong bg-bg-elevated h-8 rounded-md border px-2 text-sm"
              >
                <option value="DAILY">day(s)</option>
                <option value="WEEKLY">week(s)</option>
                <option value="MONTHLY">month(s)</option>
              </select>
            </label>
          </div>
          {freq === "WEEKLY" && (
            <fieldset className="flex flex-wrap gap-2">
              <legend className="mb-1 text-sm font-medium">On</legend>
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => (
                <label key={d} className="flex items-center gap-1 text-sm">
                  <input
                    type="checkbox"
                    checked={weekdays.includes(i + 1)}
                    onChange={() =>
                      setWeekdays((w) =>
                        w.includes(i + 1) ? w.filter((x) => x !== i + 1) : [...w, i + 1],
                      )
                    }
                  />
                  {d}
                </label>
              ))}
            </fieldset>
          )}
          <fieldset className="grid gap-1 text-sm">
            <legend className="mb-1 font-medium">Create the next one</legend>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="mode"
                checked={mode === "SCHEDULE"}
                onChange={() => setMode("SCHEDULE")}
              />{" "}
              On schedule, even if this one is still open
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="mode"
                checked={mode === "COMPLETION"}
                onChange={() => setMode("COMPLETION")}
              />{" "}
              When this one is completed
            </label>
          </fieldset>
          <div className="flex justify-between gap-2 pt-1">
            {task.recurrence ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  void save(null, null);
                }}
              >
                Stop repeating
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" variant="primary">
                Save
              </Button>
            </div>
          </div>
        </form>
      </Modal>
    </>
  );
}

// ------------------------------------------------------------------ custom fields

function FieldEditor({
  field,
  task,
  readOnly,
}: {
  field: CustomFieldView;
  task: Detail;
  readOnly: boolean;
}) {
  const { mutate } = useStore();
  // Optimistic: show the new value at once; the server's answer replaces it.
  const save = (value: unknown) =>
    mutate(
      task.id,
      { fields: task.fields.map((f) => (f.id === field.id ? { ...f, value } : f)) },
      () => setFieldValueAction(task.id, field.id, value),
      { label: field.name },
    );
  const v = field.value;
  const id = `f-${field.id}`;
  const shown = () => {
    if (v === null || v === undefined) return "—";
    if (field.type === "SELECT") return field.options.find((o) => o.id === v)?.label ?? "—";
    if (field.type === "MULTI_SELECT")
      return (v as string[])
        .map((x) => field.options.find((o) => o.id === x)?.label)
        .filter(Boolean)
        .join(", ");
    if (field.type === "PERSON") return task.members.find((m) => m.id === v)?.name ?? "—";
    if (field.type === "CHECKBOX") return v ? "Yes" : "No";
    return String(v);
  };
  if (readOnly) return <span className="px-1.5">{shown()}</span>;
  switch (field.type) {
    case "SELECT":
    case "PERSON":
      return (
        <select
          id={id}
          className={fieldClass}
          value={(v as string) ?? ""}
          onChange={(e) => void save(e.target.value || null)}
        >
          <option value="">—</option>
          {(field.type === "SELECT"
            ? field.options
            : task.members.map((m) => ({ id: m.id, label: m.name }))
          ).map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case "MULTI_SELECT":
      return (
        <div className="flex flex-wrap gap-2 px-1.5">
          {field.options.map((o) => {
            const on = Array.isArray(v) && (v as string[]).includes(o.id);
            return (
              <label key={o.id} className="flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() =>
                    void save(
                      on
                        ? (v as string[]).filter((x) => x !== o.id)
                        : [...((v as string[]) ?? []), o.id],
                    )
                  }
                />
                {o.label}
              </label>
            );
          })}
        </div>
      );
    case "CHECKBOX":
      return (
        <input
          id={id}
          type="checkbox"
          className="mx-1.5"
          checked={v === true}
          onChange={(e) => void save(e.target.checked)}
        />
      );
    case "DATE":
      return (
        <input
          id={id}
          type="date"
          className={cn(fieldClass, "w-40")}
          value={(v as string) ?? ""}
          onChange={(e) => void save(e.target.value || null)}
        />
      );
    default:
      return (
        <InlineText
          id={id}
          label={field.name}
          value={v === null || v === undefined ? "" : String(v)}
          onSave={(x) => void save(x || null)}
        />
      );
  }
}

// ------------------------------------------------------------------ checklist

function Checklist({ task, readOnly }: { task: Detail; readOnly: boolean }) {
  const { mutate } = useStore();
  const [draft, setDraft] = useState("");
  const done = task.checklistItems.filter((c) => c.done).length;
  return (
    <section className="border-border border-b py-4" aria-labelledby={`cl-h-${task.id}`}>
      <h3 id={`cl-h-${task.id}`} className="mb-2 flex items-center gap-2 text-sm font-medium">
        Checklist{" "}
        {task.checklistItems.length > 0 && (
          <span className="text-fg-subtle tabular">
            {done}/{task.checklistItems.length}
          </span>
        )}
      </h3>
      <ul className="space-y-0.5">
        {task.checklistItems.map((c) => (
          <li
            key={c.id}
            className="group hover:bg-bg-subtle flex items-center gap-2 rounded-md px-1 py-0.5"
          >
            <input
              id={`cl-${c.id}`}
              type="checkbox"
              checked={c.done}
              disabled={readOnly}
              onChange={() =>
                void mutate(
                  task.id,
                  {},
                  () => updateChecklistItemAction(task.id, c.id, { done: !c.done }),
                  { label: "checklist" },
                )
              }
            />
            <label
              htmlFor={`cl-${c.id}`}
              className={cn("flex-1 text-sm", c.done && "text-fg-subtle line-through")}
            >
              {c.text}
            </label>
            {!readOnly && (
              <button
                type="button"
                aria-label={`Remove “${c.text}”`}
                onClick={() =>
                  void mutate(
                    task.id,
                    {},
                    () => updateChecklistItemAction(task.id, c.id, { remove: true }),
                    { label: "checklist" },
                  )
                }
                className="opacity-0 group-hover:opacity-100 focus:opacity-100"
              >
                <X className="text-fg-subtle size-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && (
        <form
          className="mt-1"
          onSubmit={(e) => {
            e.preventDefault();
            const text = draft.trim();
            if (!text) return;
            setDraft("");
            void mutate(task.id, {}, () => addChecklistItemAction(task.id, text), {
              label: "checklist",
            });
          }}
        >
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add an item and press Enter"
            aria-label="Add a checklist item"
            className="h-7"
          />
        </form>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ subtasks

function Subtasks({ task, readOnly }: { task: Detail; readOnly: boolean }) {
  const { mutate } = useStore();
  const [draft, setDraft] = useState("");
  return (
    <section className="border-border border-b py-4" aria-labelledby={`sub-h-${task.id}`}>
      <h3 id={`sub-h-${task.id}`} className="mb-2 flex items-center gap-2 text-sm font-medium">
        Subtasks{" "}
        {task.subtaskList.length > 0 && (
          <span className="text-fg-subtle tabular">
            {task.subtasks.done}/{task.subtasks.total}
          </span>
        )}
      </h3>
      <LinkList items={task.subtaskList} empty="No subtasks." />
      {!readOnly && (
        <form
          className="mt-1"
          onSubmit={(e) => {
            e.preventDefault();
            const title = draft.trim();
            if (!title) return;
            setDraft("");
            void mutate(
              task.id,
              {},
              () => createTaskAction({ projectId: task.projectId, parentId: task.id, title }),
              { label: "subtask", success: "Subtask added" },
            );
          }}
        >
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add a subtask and press Enter"
            aria-label="Add a subtask"
            className="h-7"
          />
        </form>
      )}
    </section>
  );
}

function LinkList({
  items,
  empty,
  onRemove,
}: {
  items: LinkedTask[];
  empty: string;
  onRemove?: (t: LinkedTask) => void;
}) {
  if (!items.length) return <p className="text-fg-subtle px-1 text-sm">{empty}</p>;
  return (
    <ul className="space-y-0.5">
      {items.map((s) => (
        <li
          key={s.id}
          className="group hover:bg-bg-subtle flex items-center gap-2 rounded-md px-1 py-0.5"
        >
          <StatusIcon status={s.status} category={s.statusCategory} />
          <Link
            href={`/tasks/${s.id}`}
            className="flex min-w-0 flex-1 items-center gap-2 text-sm hover:underline"
          >
            <span className="text-fg-subtle tabular shrink-0 text-xs">{s.key}</span>
            <span
              className={cn(
                "truncate",
                (s.statusCategory === "DONE" || s.statusCategory === "CANCELLED") &&
                  "text-fg-subtle",
              )}
            >
              {s.title}
            </span>
          </Link>
          {onRemove && (
            <button
              type="button"
              aria-label={`Remove link to ${s.key}`}
              onClick={() => onRemove(s)}
              className="opacity-0 group-hover:opacity-100 focus:opacity-100"
            >
              <X className="text-fg-subtle size-3.5" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ dependencies & related

function Links({ task, readOnly }: { task: Detail; readOnly: boolean }) {
  const { mutate } = useStore();
  const [picker, setPicker] = useState<null | "blocker" | "blocking" | "related">(null);
  const add = (other: LinkedTask) => {
    const kind = picker;
    setPicker(null);
    if (kind === "blocker")
      void mutate(task.id, {}, () => addDependencyAction(other.id, task.id), {
        label: "dependency",
        success: `${task.key} now waits for ${other.key}`,
      });
    if (kind === "blocking")
      void mutate(task.id, {}, () => addDependencyAction(task.id, other.id), {
        label: "dependency",
        success: `${other.key} now waits for ${task.key}`,
      });
    if (kind === "related")
      void mutate(task.id, {}, () => setRelatedAction(task.id, other.id, true), {
        label: "related task",
      });
  };
  return (
    <section className="py-4" aria-labelledby={`links-h-${task.id}`}>
      <h3 id={`links-h-${task.id}`} className="mb-2 flex items-center gap-2 text-sm font-medium">
        <Link2 className="text-fg-subtle size-4" aria-hidden /> Dependencies and related
      </h3>
      <div className="grid gap-3">
        <LinkGroup title="Blocked by" onAdd={readOnly ? undefined : () => setPicker("blocker")}>
          <LinkList
            items={task.blockedBy}
            empty="Nothing."
            onRemove={
              readOnly
                ? undefined
                : (o) =>
                    void mutate(task.id, {}, () => removeDependencyAction(o.id, task.id), {
                      label: "dependency",
                    })
            }
          />
        </LinkGroup>
        <LinkGroup title="Blocking" onAdd={readOnly ? undefined : () => setPicker("blocking")}>
          <LinkList
            items={task.blocking}
            empty="Nothing."
            onRemove={
              readOnly
                ? undefined
                : (o) =>
                    void mutate(task.id, {}, () => removeDependencyAction(task.id, o.id), {
                      label: "dependency",
                    })
            }
          />
        </LinkGroup>
        <LinkGroup title="Related" onAdd={readOnly ? undefined : () => setPicker("related")}>
          <LinkList
            items={task.related}
            empty="Nothing."
            onRemove={
              readOnly
                ? undefined
                : (o) =>
                    void mutate(task.id, {}, () => setRelatedAction(task.id, o.id, false), {
                      label: "related task",
                    })
            }
          />
        </LinkGroup>
      </div>
      <TaskPicker
        open={!!picker}
        onOpenChange={(o) => !o && setPicker(null)}
        title={
          picker === "blocker"
            ? "This task is blocked by…"
            : picker === "blocking"
              ? "This task is blocking…"
              : "Related task"
        }
        excludeId={task.id}
        onPick={add}
      />
    </section>
  );
}

function LinkGroup({
  title,
  onAdd,
  children,
}: {
  title: string;
  onAdd?: () => void;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <p className="text-fg-subtle text-xs font-medium">{title}</p>
        {onAdd && (
          <Button size="sm" variant="ghost" onClick={onAdd} aria-label={`Add: ${title}`}>
            <Plus /> Add
          </Button>
        )}
      </div>
      {children}
    </div>
  );
}

function TaskPicker({
  open,
  onOpenChange,
  title,
  excludeId,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  excludeId: string;
  onPick: (t: LinkedTask) => void;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<LinkedTask[]>([]);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description="Search by title or key, like WEB-102."
    >
      <form
        className="grid gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setHits(await searchForLinkAction(q, excludeId));
          setBusy(false);
        }}
      >
        <div className="flex gap-2">
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus
            aria-label="Search tasks"
            placeholder="Search tasks"
          />
          <Button type="submit" disabled={busy}>
            Search
          </Button>
        </div>
        <ul className="max-h-64 overflow-y-auto">
          {hits.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                onClick={() => onPick(h)}
                className="hover:bg-bg-hover flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm"
              >
                <StatusIcon status={h.status} category={h.statusCategory} />
                <span className="text-fg-subtle tabular text-xs">{h.key}</span>
                <span className="truncate">{h.title}</span>
              </button>
            </li>
          ))}
          {!busy && hits.length === 0 && q && (
            <li className="text-fg-muted px-2 py-3 text-sm">No tasks found.</li>
          )}
        </ul>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ menu

function TaskMenu({ task }: { task: Detail }) {
  const { mutate } = useStore();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [templateName, setTemplateName] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const item =
    "flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-bg-hover [&_svg]:size-4 [&_svg]:text-fg-subtle";
  return (
    <>
      <Button size="icon" variant="ghost" aria-label="More actions" onClick={() => setOpen(true)}>
        <MoreHorizontal />
      </Button>
      <Modal open={open} onOpenChange={setOpen} title={`${task.key} actions`}>
        <div className="grid gap-0.5">
          <button
            type="button"
            className={item}
            onClick={async () => {
              setOpen(false);
              const r = await duplicateTaskAction(task.id);
              if (r.ok) {
                toast(`Created ${r.key}`);
                router.push(`/tasks/${r.id}`);
              } else toast.error(r.error);
            }}
          >
            <Copy /> Duplicate
          </button>
          <button
            type="button"
            className={item}
            onClick={() => {
              setOpen(false);
              setTemplateName(task.title);
            }}
          >
            <LayoutTemplate /> Save as template
          </button>
          <button
            type="button"
            className={item}
            onClick={() => {
              setOpen(false);
              void mutate(
                task.id,
                { archived: !task.archived },
                (v) => setArchivedAction(task.id, v ?? task.version, !task.archived),
                {
                  version: task.version,
                  label: "archive",
                  success: task.archived
                    ? "Unarchived"
                    : "Archived. It’s hidden from views but kept.",
                },
              );
            }}
          >
            <Archive /> {task.archived ? "Unarchive" : "Archive"}
          </button>
          {!task.parentId && (
            <button
              type="button"
              className={item}
              onClick={() => {
                setOpen(false);
                setMoving(true);
              }}
            >
              <ArrowRightLeft /> Move to another project…
            </button>
          )}
          <button
            type="button"
            className={cn(item, "text-danger [&_svg]:text-danger")}
            onClick={() => {
              setOpen(false);
              void mutate(task.id, { deleted: true }, () => trashTaskAction(task.id), {
                label: "trash",
                success: task.subtaskList.length
                  ? `Moved to Trash with its ${task.subtaskList.length} subtask(s)`
                  : "Moved to Trash",
                undo: () => restoreTaskAction(task.id),
              });
            }}
          >
            <Trash2 /> Move to Trash
          </button>
        </div>
      </Modal>
      <MoveDialog
        open={moving}
        onOpenChange={setMoving}
        taskId={task.id}
        currentProjectId={task.projectId}
      />
      <Modal
        open={templateName !== null}
        onOpenChange={(o) => !o && setTemplateName(null)}
        title="Save as template"
        description="Copies the structure: title, description, checklist, labels and subtasks. Never people, time or history."
      >
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const name = templateName ?? "";
            setTemplateName(null);
            const r = await saveTaskAsTemplateAction(task.id, name);
            if (r.ok) toast(`Template “${name}” saved`);
            else toast.error(r.error);
          }}
        >
          <label className="grid gap-1">
            <span className="text-sm font-medium">Template name</span>
            <Input
              value={templateName ?? ""}
              onChange={(e) => setTemplateName(e.target.value)}
              required
              autoFocus
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setTemplateName(null)}>Cancel</Button>
            <Button type="submit" variant="primary">
              Save template
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}

/**
 * Time the running timer adds after the page's own figure was computed: the server counts the
 * open segment up to render time, so only what has run since is added, ticking every 15 s.
 */
function useLiveExtra(startedAt: number | null, loggedMin: number) {
  const [tick, setTick] = useState<{ base: number; now: number; key: string } | null>(null);
  const key = `${startedAt}:${loggedMin}`;
  useEffect(() => {
    if (startedAt === null) return;
    // The page's figure is as of now; count only what runs from here.
    const base = Date.now();
    const id = window.setInterval(() => setTick({ base, now: Date.now(), key }), 15_000);
    return () => window.clearInterval(id);
  }, [startedAt, key]);
  if (startedAt === null || !tick || tick.key !== key) return 0;
  return Math.max(0, tick.now - Math.max(startedAt, tick.base));
}
