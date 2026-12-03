/**
 * Comments (SPEC.md §7.1) and manager comments (§7.2).
 *
 * Visibility is enforced by one filter, commentWhere() in access.ts, used by every read here
 * and by search, the inbox and notification delivery. A private manager comment is visible
 * to its author, the workspace's managers, the assignees' reporting managers and Admins with
 * access, and never to the task's assignees, whatever roles they hold.
 */
import type { CommentVisibility, Prisma } from "@prisma/client";
import { keepMentions, mentionIds, sanitizeDoc, type DocNode } from "@/lib/domain/rich-text";
import { initialsOf } from "@/lib/types";
import { commentWhere, isUuid, loadActor } from "./access";
import { recordEvent } from "./audit";
import { prisma } from "./db";
import { notify } from "./notifications/enqueue";
import type { CurrentUser } from "./session";
import { allowed, loadTaskContext, type TaskContext } from "./task-context";

export const REACTIONS = ["👍", "🎉", "❤️", "👀", "✅"] as const;

export type CommentResult<T = object> =
  ({ ok: true } & T) | { ok: false; error: string; code: "NOT_FOUND" | "FORBIDDEN" | "INVALID" };

const notFound = { ok: false, error: "This comment doesn’t exist.", code: "NOT_FOUND" } as const;
const taskNotFound = { ok: false, error: "This task doesn’t exist.", code: "NOT_FOUND" } as const;

export interface CommentView {
  id: string;
  parentId: string | null;
  author: { id: string; name: string; initials: string };
  kind: "REGULAR" | "MANAGER";
  visibility: CommentVisibility;
  body: DocNode;
  createdAt: string;
  editedAt: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  reactions: { emoji: string; count: number; mine: boolean }[];
  revisions: number;
  canEdit: boolean;
  canDelete: boolean;
}

export interface Thread {
  root: CommentView;
  replies: CommentView[];
}

export interface CommentsPayload {
  threads: Thread[];
  count: number;
  canComment: boolean;
  canWriteManager: boolean;
  canWritePrivate: boolean;
  /** People who can be mentioned: workspace members. */
  mentionable: { id: string; name: string }[];
}

const isManagerOf = (user: CurrentUser, workspaceId: string) =>
  user.actor.memberships.get(workspaceId) === "MANAGER";

export async function listComments(
  user: CurrentUser,
  taskId: string,
): Promise<CommentsPayload | null> {
  const t = await loadTaskContext(user, taskId);
  if (!t) return null;
  const rows = await prisma.comment.findMany({
    where: { taskId: t.id, ...commentWhere(user.actor) },
    include: { reactions: true, _count: { select: { revisions: true } } },
    orderBy: { createdAt: "asc" },
  });
  const people = await prisma.user.findMany({
    where: {
      id: {
        in: [...new Set(rows.flatMap((r) => [r.authorId, r.resolvedById ?? r.authorId]))],
      },
    },
    select: { id: true, name: true },
  });
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const view = (r: (typeof rows)[number]): CommentView => {
    const byEmoji = new Map<string, { count: number; mine: boolean }>();
    for (const x of r.reactions) {
      const e = byEmoji.get(x.emoji) ?? { count: 0, mine: false };
      byEmoji.set(x.emoji, { count: e.count + 1, mine: e.mine || x.userId === user.id });
    }
    const name = nameOf.get(r.authorId) ?? "Former member";
    return {
      id: r.id,
      parentId: r.parentId,
      author: { id: r.authorId, name, initials: initialsOf(name) },
      kind: r.kind,
      visibility: r.visibility,
      body: r.body as unknown as DocNode,
      createdAt: r.createdAt.toISOString(),
      editedAt: r.editedAt?.toISOString() ?? null,
      resolvedAt: r.resolvedAt?.toISOString() ?? null,
      resolvedBy: r.resolvedById ? (nameOf.get(r.resolvedById) ?? null) : null,
      reactions: [...byEmoji].map(([emoji, v]) => ({ emoji, ...v })),
      revisions: r._count.revisions,
      canEdit: r.authorId === user.id,
      canDelete: r.authorId === user.id || isManagerOf(user, t.project.workspaceId),
    };
  };
  const roots = rows.filter((r) => !r.parentId || !rows.some((p) => p.id === r.parentId));
  const threads = roots.map((r) => ({
    root: view(r),
    replies: rows.filter((c) => c.parentId === r.id).map(view),
  }));
  const members = await prisma.workspaceMembership.findMany({
    where: { workspaceId: t.project.workspaceId, user: { deactivatedAt: null } },
    select: { user: { select: { id: true, name: true } } },
    orderBy: { user: { name: "asc" } },
  });
  return {
    threads,
    count: rows.length,
    canComment: allowed(user, "task.comment", t),
    canWriteManager: allowed(user, "task.writeManagerComment", t),
    canWritePrivate: allowed(user, "task.viewPrivateManagerComments", t),
    mentionable: members.map((m) => m.user),
  };
}

/** Comments this person can see on a task (the count shown on the Comments tab). */
export async function commentCount(user: CurrentUser, taskId: string): Promise<number> {
  if (!isUuid(taskId)) return 0;
  return prisma.comment.count({ where: { taskId, ...commentWhere(user.actor) } });
}

/** Mentioned people who are members of the workspace and could see this comment. */
async function allowedMentions(
  tx: Prisma.TransactionClient,
  t: TaskContext,
  commentId: string,
  ids: string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  const members = new Set(
    (
      await tx.workspaceMembership.findMany({
        where: { workspaceId: t.project.workspaceId, userId: { in: ids } },
        select: { userId: true },
      })
    ).map((m) => m.userId),
  );
  for (const id of ids.slice(0, 20)) {
    if (!members.has(id)) continue;
    const actor = await loadActor(tx, id);
    if (!actor) continue;
    if ((await tx.comment.count({ where: { id: commentId, ...commentWhere(actor) } })) > 0)
      out.add(id);
  }
  return out;
}

const excerpt = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 200);

export interface NewComment {
  body: unknown;
  parentId?: string | null;
  /** Manager comment; "EVERYONE" shows as "Visible to assignee". */
  manager?: { visibility: CommentVisibility } | null;
}

export async function createComment(
  user: CurrentUser,
  taskId: string,
  input: NewComment,
): Promise<CommentResult<{ id: string }>> {
  const t = await loadTaskContext(user, taskId);
  if (!t || t.deletedAt) return taskNotFound;
  if (!allowed(user, "task.comment", t))
    return { ok: false, error: "You can view this task but not comment on it.", code: "FORBIDDEN" };
  const clean = sanitizeDoc(input.body);
  if (!clean.ok) return { ok: false, error: clean.error, code: "INVALID" };
  if (!clean.doc || !clean.text.trim())
    return { ok: false, error: "Write something first.", code: "INVALID" };

  let visibility: CommentVisibility = "EVERYONE";
  let kind: "REGULAR" | "MANAGER" = "REGULAR";
  let parentId: string | null = null;
  if (input.parentId) {
    const parent = await prisma.comment.findFirst({
      where: { id: input.parentId, taskId: t.id, ...commentWhere(user.actor) },
    });
    if (!parent) return notFound;
    parentId = parent.parentId ?? parent.id;
    // A reply in a private thread is private too, or it would reveal the thread.
    visibility = parent.visibility;
  }
  if (input.manager) {
    if (!allowed(user, "task.writeManagerComment", t))
      return {
        ok: false,
        error: "Only managers can write manager comments on this task.",
        code: "FORBIDDEN",
      };
    kind = "MANAGER";
    if (input.manager.visibility === "PRIVATE") visibility = "PRIVATE";
  }
  if (visibility === "PRIVATE" && !allowed(user, "task.viewPrivateManagerComments", t))
    return {
      ok: false,
      error: "You’re an assignee on this task, so you can’t write private comments on it.",
      code: "FORBIDDEN",
    };

  const result = await prisma.$transaction(async (tx) => {
    const c = await tx.comment.create({
      data: {
        orgId: t.orgId,
        taskId: t.id,
        parentId,
        authorId: user.id,
        kind,
        visibility,
        body: clean.doc as unknown as Prisma.InputJsonValue,
        bodyText: clean.text,
      },
    });
    // §7.1: mentions of non-members (or of people who couldn't see it) become plain text.
    const wanted = mentionIds(clean.doc);
    const ok = await allowedMentions(tx, t, c.id, wanted);
    let text = clean.text;
    if (wanted.some((id) => !ok.has(id))) {
      const kept = keepMentions(clean.doc!, ok);
      const again = sanitizeDoc(kept);
      text = again.ok ? again.text : text;
      await tx.comment.update({
        where: { id: c.id },
        data: {
          body: kept as unknown as Prisma.InputJsonValue,
          bodyText: text,
          mentionIds: [...ok],
        },
      });
    } else if (ok.size) {
      await tx.comment.update({ where: { id: c.id }, data: { mentionIds: [...ok] } });
    }
    await recordEvent(tx, {
      orgId: t.orgId,
      workspaceId: t.project.workspaceId,
      actorId: user.id,
      action: "comment.create",
      entityType: "comment",
      entityId: c.id,
      // Never the text: the audit log is read by Admins who may not see private comments.
      changes: { taskId: t.id, kind, visibility, parentId },
      source: "WEB",
    });
    const url = `/tasks/${t.id}#comment-${c.id}`;
    const common = {
      orgId: t.orgId,
      actorId: user.id,
      workspaceId: t.project.workspaceId,
      taskId: t.id,
      commentId: c.id,
      url,
    };
    if (ok.size)
      await notify(tx, {
        ...common,
        kind: "mention",
        recipients: [...ok],
        title: `${user.name} mentioned you on ${t.key}`,
        body: excerpt(text),
      });
    const threadPeople = parentId
      ? (
          await tx.comment.findMany({
            where: { OR: [{ id: parentId }, { parentId }] },
            select: { authorId: true },
          })
        ).map((x) => x.authorId)
      : [];
    // The relay re-checks each person against this comment, so a private comment never
    // reaches an assignee even though they are listed here.
    await notify(tx, {
      ...common,
      kind: "comment",
      recipients: [...t.assignees.map((a) => a.userId), t.reporterId, ...threadPeople].filter(
        (id) => !ok.has(id),
      ),
      title: `${user.name} commented on ${t.key}`,
      body: excerpt(text),
    });
    return c.id;
  });
  return { ok: true, id: result };
}

async function loadOwnVisible(user: CurrentUser, commentId: string) {
  if (!isUuid(commentId)) return null;
  const c = await prisma.comment.findFirst({
    where: { id: commentId, ...commentWhere(user.actor) },
  });
  if (!c) return null;
  const t = await loadTaskContext(user, c.taskId);
  return t ? { c, t } : null;
}

export async function editComment(
  user: CurrentUser,
  commentId: string,
  body: unknown,
): Promise<CommentResult> {
  const found = await loadOwnVisible(user, commentId);
  if (!found) return notFound;
  const { c, t } = found;
  if (c.authorId !== user.id)
    return { ok: false, error: "Only the author can edit a comment.", code: "FORBIDDEN" };
  const clean = sanitizeDoc(body);
  if (!clean.ok) return { ok: false, error: clean.error, code: "INVALID" };
  if (!clean.doc || !clean.text.trim())
    return { ok: false, error: "A comment can’t be empty. Delete it instead.", code: "INVALID" };
  await prisma.$transaction(async (tx) => {
    await tx.commentRevision.create({
      data: {
        orgId: c.orgId,
        commentId: c.id,
        body: c.body as Prisma.InputJsonValue,
        bodyText: c.bodyText,
      },
    });
    const ok = await allowedMentions(tx, t, c.id, mentionIds(clean.doc));
    const doc = keepMentions(clean.doc!, ok);
    const text = (() => {
      const r = sanitizeDoc(doc);
      return r.ok ? r.text : clean.text;
    })();
    await tx.comment.update({
      where: { id: c.id },
      data: {
        body: doc as unknown as Prisma.InputJsonValue,
        bodyText: text,
        editedAt: new Date(),
        mentionIds: [...new Set([...c.mentionIds, ...ok])],
      },
    });
    await recordEvent(tx, {
      orgId: c.orgId,
      workspaceId: t.project.workspaceId,
      actorId: user.id,
      action: "comment.edit",
      entityType: "comment",
      entityId: c.id,
      changes: { taskId: t.id },
      source: "WEB",
    });
    const added = [...ok].filter((id) => !c.mentionIds.includes(id));
    await notify(tx, {
      orgId: c.orgId,
      kind: "mention",
      actorId: user.id,
      workspaceId: t.project.workspaceId,
      taskId: t.id,
      commentId: c.id,
      recipients: added,
      title: `${user.name} mentioned you on ${t.key}`,
      body: excerpt(text),
      url: `/tasks/${t.id}#comment-${c.id}`,
    });
  });
  return { ok: true };
}

export async function deleteComment(user: CurrentUser, commentId: string): Promise<CommentResult> {
  const found = await loadOwnVisible(user, commentId);
  if (!found) return notFound;
  const { c, t } = found;
  if (c.authorId !== user.id && !isManagerOf(user, t.project.workspaceId))
    return {
      ok: false,
      error: "Only the author or a workspace manager can delete a comment.",
      code: "FORBIDDEN",
    };
  await prisma.$transaction(async (tx) => {
    await tx.comment.update({ where: { id: c.id }, data: { deletedAt: new Date() } });
    await recordEvent(tx, {
      orgId: c.orgId,
      workspaceId: t.project.workspaceId,
      actorId: user.id,
      action: "comment.delete",
      entityType: "comment",
      entityId: c.id,
      changes: { taskId: t.id },
      source: "WEB",
    });
  });
  return { ok: true };
}

export async function toggleReaction(
  user: CurrentUser,
  commentId: string,
  emoji: string,
): Promise<CommentResult> {
  if (!(REACTIONS as readonly string[]).includes(emoji))
    return { ok: false, error: "Pick one of the listed reactions.", code: "INVALID" };
  const found = await loadOwnVisible(user, commentId);
  if (!found) return notFound;
  if (!allowed(user, "task.comment", found.t))
    return { ok: false, error: "You can view this task but not react.", code: "FORBIDDEN" };
  const key = { commentId_userId_emoji: { commentId, userId: user.id, emoji } };
  const existing = await prisma.commentReaction.findUnique({ where: key });
  if (existing) await prisma.commentReaction.delete({ where: key });
  else
    await prisma.commentReaction.create({
      data: { orgId: found.c.orgId, commentId, userId: user.id, emoji },
    });
  return { ok: true };
}

export async function setResolved(
  user: CurrentUser,
  commentId: string,
  resolved: boolean,
): Promise<CommentResult> {
  const found = await loadOwnVisible(user, commentId);
  if (!found) return notFound;
  const { c, t } = found;
  if (!allowed(user, "task.comment", t))
    return {
      ok: false,
      error: "You can view this task but not resolve comments.",
      code: "FORBIDDEN",
    };
  await prisma.$transaction(async (tx) => {
    await tx.comment.update({
      where: { id: c.parentId ?? c.id },
      data: resolved
        ? { resolvedAt: new Date(), resolvedById: user.id }
        : { resolvedAt: null, resolvedById: null },
    });
    await recordEvent(tx, {
      orgId: c.orgId,
      workspaceId: t.project.workspaceId,
      actorId: user.id,
      action: resolved ? "comment.resolve" : "comment.unresolve",
      entityType: "comment",
      entityId: c.parentId ?? c.id,
      changes: { taskId: t.id },
      source: "WEB",
    });
  });
  return { ok: true };
}

/** §7.1 edit history: earlier versions, newest first. */
export async function commentHistory(
  user: CurrentUser,
  commentId: string,
): Promise<{ text: string; replacedAt: string }[] | null> {
  const found = await loadOwnVisible(user, commentId);
  if (!found) return null;
  const rows = await prisma.commentRevision.findMany({
    where: { commentId },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((r) => ({ text: r.bodyText, replacedAt: r.createdAt.toISOString() }));
}
