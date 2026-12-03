"use client";

/**
 * Task comments (SPEC.md §7.1) and manager comments (§7.2).
 *
 * What arrives here was already filtered on the server: a private manager comment is never
 * sent to an assignee, so nothing in this component decides visibility.
 */
import {
  Check,
  CornerDownRight,
  History,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  ShieldCheck,
  SmilePlus,
  Trash2,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import {
  commentHistoryAction,
  createCommentAction,
  deleteCommentAction,
  editCommentAction,
  listCommentsAction,
  reactAction,
  resolveCommentAction,
} from "@/app/actions/collab";
import { TASK_EVENT } from "@/components/app/live";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Avatar } from "@/components/ui/misc";
import { cn, timeAgo } from "@/lib/utils";
import type { CommentsPayload, CommentView } from "@/server/comments";
import { RichTextView } from "./rich-text-view";

const Composer = dynamic(() => import("./comment-composer"), {
  ssr: false,
  loading: () => <div className="border-border min-h-24 rounded-md border" aria-busy="true" />,
});

const REACTIONS = ["👍", "🎉", "❤️", "👀", "✅"];

export function Comments({ taskId, headingId }: { taskId: string; headingId: string }) {
  const [data, setData] = useState<CommentsPayload | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    listCommentsAction(taskId)
      .then((d) => {
        setData(d);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [taskId]);

  useEffect(() => {
    load();
    // Someone else commented, reacted or resolved: refresh (events carry ids only).
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ entityType?: string }>).detail;
      if (d?.entityType === "comment" || d?.entityType === "follow_up_request") load();
    };
    window.addEventListener(TASK_EVENT, on);
    return () => window.removeEventListener(TASK_EVENT, on);
  }, [load]);

  return (
    <section className="border-border border-t py-4" aria-labelledby={headingId}>
      <h3 id={headingId} className="mb-3 flex items-center gap-2 text-sm font-medium">
        <MessageSquare className="text-fg-subtle size-4" aria-hidden /> Comments
        {data && data.count > 0 && (
          <span className="text-fg-subtle tabular font-normal">{data.count}</span>
        )}
      </h3>
      {failed ? (
        <p className="text-fg-subtle text-sm">
          Couldn’t load comments.{" "}
          <button className="text-accent-text underline" onClick={load}>
            Try again
          </button>
        </p>
      ) : !data ? (
        <div className="space-y-3" aria-busy="true">
          <div className="bg-bg-muted h-10 animate-pulse rounded-md" />
          <div className="bg-bg-muted h-10 animate-pulse rounded-md" />
        </div>
      ) : (
        <>
          {data.threads.length === 0 && (
            <p className="text-fg-subtle mb-3 text-sm">No comments yet.</p>
          )}
          <ol className="space-y-4">
            {data.threads.map((t) => (
              <Thread key={t.root.id} thread={t} data={data} taskId={taskId} reload={load} />
            ))}
          </ol>
          {data.canComment && <NewComment taskId={taskId} data={data} onPosted={load} />}
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- new comment

function NewComment({
  taskId,
  data,
  onPosted,
}: {
  taskId: string;
  data: CommentsPayload;
  onPosted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"comment" | "private" | "visible">("comment");
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="border-border text-fg-subtle hover:border-border-strong mt-4 block w-full rounded-md border px-3 py-2 text-left text-sm"
      >
        Write a comment…
      </button>
    );
  const manager = mode !== "comment";
  return (
    <div className="mt-4">
      <Composer
        people={data.mentionable}
        placeholder={
          mode === "private"
            ? "Private manager note… not shown to assignees"
            : "Write a comment… Type @ to mention someone"
        }
        submitLabel={manager ? "Add manager note" : "Comment"}
        onCancel={() => setOpen(false)}
        extra={
          data.canWriteManager ? (
            <label className="flex items-center gap-1.5 text-xs">
              <span className="text-fg-muted">Post as</span>
              <select
                aria-label="Comment type"
                value={mode}
                onChange={(e) => setMode(e.target.value as typeof mode)}
                className="border-border bg-bg h-7 rounded border px-1 text-xs"
              >
                <option value="comment">Comment</option>
                {data.canWritePrivate && <option value="private">Manager note · Private</option>}
                <option value="visible">Manager note · Visible to assignee</option>
              </select>
            </label>
          ) : undefined
        }
        onSubmit={async (body) => {
          const r = await createCommentAction(taskId, {
            body,
            manager,
            private: mode === "private",
          }).catch(() => null);
          if (!r?.ok) {
            toast.error(r?.error ?? "Couldn’t post. Try again.");
            return false;
          }
          onPosted();
          return true;
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------- thread

function Thread({
  thread,
  data,
  taskId,
  reload,
}: {
  thread: CommentsPayload["threads"][number];
  data: CommentsPayload;
  taskId: string;
  reload: () => void;
}) {
  const [replying, setReplying] = useState(false);
  const [expanded, setExpanded] = useState(!thread.root.resolvedAt);
  const resolved = !!thread.root.resolvedAt;
  return (
    <li className={cn(resolved && "opacity-80")}>
      <CommentItem
        c={thread.root}
        data={data}
        reload={reload}
        root
        onReply={data.canComment && !resolved ? () => setReplying(true) : undefined}
        collapsed={!expanded}
        onToggle={() => setExpanded((x) => !x)}
        replyCount={thread.replies.length}
      />
      {expanded && (thread.replies.length > 0 || replying) && (
        <ol className="border-border mt-2 ml-3.5 space-y-3 border-l pl-4">
          {thread.replies.map((r) => (
            <li key={r.id}>
              <CommentItem c={r} data={data} reload={reload} />
            </li>
          ))}
          {replying && (
            <li>
              <Composer
                people={data.mentionable}
                label="Reply"
                placeholder="Reply…"
                submitLabel="Reply"
                onCancel={() => setReplying(false)}
                onSubmit={async (body) => {
                  const r = await createCommentAction(taskId, {
                    body,
                    parentId: thread.root.id,
                  }).catch(() => null);
                  if (!r?.ok) {
                    toast.error(r?.error ?? "Couldn’t reply. Try again.");
                    return false;
                  }
                  setReplying(false);
                  reload();
                  return true;
                }}
              />
            </li>
          )}
        </ol>
      )}
    </li>
  );
}

function CommentItem({
  c,
  data,
  reload,
  root,
  onReply,
  collapsed,
  onToggle,
  replyCount = 0,
}: {
  c: CommentView;
  data: CommentsPayload;
  reload: () => void;
  root?: boolean;
  onReply?: () => void;
  collapsed?: boolean;
  onToggle?: () => void;
  replyCount?: number;
}) {
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const [picker, setPicker] = useState(false);
  const [history, setHistory] = useState<{ text: string; replacedAt: string }[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isPrivate = c.kind === "MANAGER" && c.visibility === "PRIVATE";

  const run = async (p: Promise<{ ok: boolean; error?: string } | null>) => {
    const r = await p.catch(() => null);
    if (!r?.ok) toast.error((r && "error" in r && r.error) || "Something went wrong.");
    reload();
  };

  return (
    <article
      data-testid="comment"
      data-private={isPrivate ? "true" : undefined}
      className={cn(
        "group flex gap-3",
        c.kind === "MANAGER" && "bg-bg-subtle -mx-2 rounded-md px-2 py-2",
        isPrivate && "border-warning/40 border border-dashed",
      )}
    >
      <Avatar person={c.author} size="sm" />
      <div className="min-w-0 flex-1">
        <header className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="text-sm font-medium">{c.author.name}</span>
          <time
            dateTime={c.createdAt}
            className="text-fg-subtle"
            title={new Date(c.createdAt).toLocaleString()}
          >
            {timeAgo(c.createdAt)}
          </time>
          {c.kind === "MANAGER" && (
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded border px-1 font-medium",
                isPrivate ? "border-warning/40 text-warning" : "border-border text-fg-muted",
              )}
            >
              {isPrivate ? (
                <>
                  <Lock className="size-3" aria-hidden /> Manager · Private
                </>
              ) : (
                <>
                  <ShieldCheck className="size-3" aria-hidden /> Manager · Visible to assignee
                </>
              )}
            </span>
          )}
          {c.editedAt && (
            <button
              type="button"
              className="text-fg-subtle hover:text-fg underline-offset-2 hover:underline"
              onClick={async () => setHistory((await commentHistoryAction(c.id)) ?? [])}
            >
              edited
            </button>
          )}
          {root && c.resolvedAt && (
            <span className="text-success inline-flex items-center gap-1">
              <Check className="size-3" aria-hidden /> Resolved
            </span>
          )}
          <span className="relative ml-auto">
            {(c.canEdit || c.canDelete || root) && (
              <button
                type="button"
                aria-label="Comment actions"
                aria-haspopup="menu"
                aria-expanded={menu}
                onClick={() => setMenu((m) => !m)}
                className="text-fg-subtle hover:bg-bg-hover rounded p-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus:opacity-100 aria-expanded:opacity-100"
              >
                <MoreHorizontal className="size-4" />
              </button>
            )}
            {menu && (
              <span
                role="menu"
                className="border-border bg-bg absolute top-6 right-0 z-20 flex w-40 flex-col rounded-md border p-1 shadow-lg"
                onKeyDown={(e) => e.key === "Escape" && setMenu(false)}
              >
                {c.canEdit && (
                  <MenuItem
                    icon={<Pencil />}
                    onClick={() => {
                      setMenu(false);
                      setEditing(true);
                    }}
                  >
                    Edit
                  </MenuItem>
                )}
                {root && data.canComment && (
                  <MenuItem
                    icon={c.resolvedAt ? <RotateCcw /> : <Check />}
                    onClick={() => {
                      setMenu(false);
                      void run(resolveCommentAction(c.id, !c.resolvedAt));
                    }}
                  >
                    {c.resolvedAt ? "Reopen thread" : "Resolve thread"}
                  </MenuItem>
                )}
                {c.revisions > 0 && (
                  <MenuItem
                    icon={<History />}
                    onClick={async () => {
                      setMenu(false);
                      setHistory((await commentHistoryAction(c.id)) ?? []);
                    }}
                  >
                    Edit history
                  </MenuItem>
                )}
                {c.canDelete && (
                  <MenuItem
                    icon={<Trash2 />}
                    danger
                    onClick={() => {
                      setMenu(false);
                      setConfirmDelete(true);
                    }}
                  >
                    Delete
                  </MenuItem>
                )}
              </span>
            )}
          </span>
        </header>

        {collapsed ? (
          <button
            type="button"
            onClick={onToggle}
            className="text-fg-subtle mt-1 text-sm hover:underline"
          >
            Show resolved thread{replyCount ? ` (${replyCount + 1} comments)` : ""}
          </button>
        ) : editing ? (
          <div className="mt-1">
            <Composer
              people={data.mentionable}
              initial={c.body}
              label="Edit comment"
              submitLabel="Save"
              onCancel={() => setEditing(false)}
              onSubmit={async (body) => {
                const r = await editCommentAction(c.id, body).catch(() => null);
                if (!r?.ok) {
                  toast.error(r?.error ?? "Couldn’t save. Try again.");
                  return false;
                }
                setEditing(false);
                reload();
                return false;
              }}
            />
          </div>
        ) : (
          <div className="mt-0.5 text-sm">
            <RichTextView doc={c.body} />
          </div>
        )}

        {!collapsed && !editing && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {c.reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                aria-pressed={r.mine}
                aria-label={`${r.emoji} ${r.count}${r.mine ? ", including you" : ""}`}
                onClick={() => void run(reactAction(c.id, r.emoji))}
                className={cn(
                  "border-border inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs",
                  r.mine && "border-accent bg-accent/10",
                )}
              >
                <span aria-hidden>{r.emoji}</span>
                <span className="tabular">{r.count}</span>
              </button>
            ))}
            {data.canComment && (
              <span className="relative">
                <button
                  type="button"
                  aria-label="Add reaction"
                  aria-expanded={picker}
                  onClick={() => setPicker((p) => !p)}
                  className="text-fg-subtle hover:bg-bg-hover inline-flex h-6 items-center rounded-full px-1.5"
                >
                  <SmilePlus className="size-3.5" />
                </button>
                {picker && (
                  <span className="border-border bg-bg absolute bottom-7 left-0 z-20 flex gap-0.5 rounded-md border p-1 shadow-lg">
                    {REACTIONS.map((e) => (
                      <button
                        key={e}
                        type="button"
                        aria-label={`React ${e}`}
                        className="hover:bg-bg-hover rounded px-1.5 py-0.5"
                        onClick={() => {
                          setPicker(false);
                          void run(reactAction(c.id, e));
                        }}
                      >
                        {e}
                      </button>
                    ))}
                  </span>
                )}
              </span>
            )}
            {onReply && (
              <button
                type="button"
                onClick={onReply}
                className="text-fg-subtle hover:text-fg inline-flex h-6 items-center gap-1 px-1 text-xs"
              >
                <CornerDownRight className="size-3.5" aria-hidden /> Reply
              </button>
            )}
            {root && c.resolvedAt && onToggle && (
              <button
                type="button"
                onClick={onToggle}
                className="text-fg-subtle hover:text-fg px-1 text-xs"
              >
                Hide
              </button>
            )}
          </div>
        )}
      </div>

      <Modal
        open={history !== null}
        onOpenChange={(o) => !o && setHistory(null)}
        title="Edit history"
        description="Earlier versions of this comment, newest first."
      >
        {history && history.length === 0 ? (
          <p className="text-fg-subtle text-sm">No earlier versions.</p>
        ) : (
          <ol className="max-h-80 space-y-3 overflow-y-auto">
            {history?.map((h, i) => (
              <li key={i} className="border-border rounded-md border p-2">
                <p className="text-fg-subtle mb-1 text-xs">
                  Replaced {new Date(h.replacedAt).toLocaleString()}
                </p>
                <p className="text-sm whitespace-pre-wrap">{h.text}</p>
              </li>
            ))}
          </ol>
        )}
      </Modal>
      <Modal
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this comment?"
        description={root && replyCount ? "Its replies stay on the task." : "This can’t be undone."}
      >
        <div className="flex justify-end gap-2">
          <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
          <Button
            variant="danger"
            onClick={() => {
              setConfirmDelete(false);
              void run(deleteCommentAction(c.id));
            }}
          >
            Delete
          </Button>
        </div>
      </Modal>
    </article>
  );
}

function MenuItem({
  icon,
  children,
  onClick,
  danger,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn(
        "hover:bg-bg-hover flex h-8 items-center gap-2 rounded px-2 text-left text-sm [&_svg]:size-4",
        danger ? "text-danger" : "text-fg",
      )}
    >
      {icon}
      {children}
    </button>
  );
}
