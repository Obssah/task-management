"use server";

/**
 * Collaboration server actions (SPEC.md §7, §8). Thin wrappers: authenticate, coerce input,
 * call the service, which does every permission and visibility check.
 */
import { applyApproval } from "@/server/tasks/service";
import { decideApproval, pendingApprovals } from "@/server/approvals";
import * as comments from "@/server/comments";
import * as followUps from "@/server/follow-ups";
import * as inbox from "@/server/notifications/inbox";
import * as settings from "@/server/notifications/settings";
import { requireUserForAction } from "@/server/session";
import { SNOOZE_PRESETS, type SnoozePreset } from "@/lib/domain/notifications";

const str = (v: unknown) => String(v ?? "");

// ---------------------------------------------------------------- comments (§7.1, §7.2)

export async function listCommentsAction(taskId: string) {
  return comments.listComments(await requireUserForAction(), str(taskId));
}

export async function createCommentAction(
  taskId: string,
  input: { body: unknown; parentId?: string | null; private?: boolean; manager?: boolean },
) {
  const user = await requireUserForAction();
  return comments.createComment(user, str(taskId), {
    body: input.body,
    parentId: input.parentId ? str(input.parentId) : null,
    manager: input.manager ? { visibility: input.private ? "PRIVATE" : "EVERYONE" } : null,
  });
}

export async function editCommentAction(commentId: string, body: unknown) {
  return comments.editComment(await requireUserForAction(), str(commentId), body);
}

export async function deleteCommentAction(commentId: string) {
  return comments.deleteComment(await requireUserForAction(), str(commentId));
}

export async function reactAction(commentId: string, emoji: string) {
  return comments.toggleReaction(await requireUserForAction(), str(commentId), str(emoji));
}

export async function resolveCommentAction(commentId: string, resolved: boolean) {
  return comments.setResolved(await requireUserForAction(), str(commentId), resolved === true);
}

export async function commentHistoryAction(commentId: string) {
  return comments.commentHistory(await requireUserForAction(), str(commentId));
}

// ---------------------------------------------------------------- follow-ups (§7.3)

export async function listFollowUpsAction(taskId: string) {
  return followUps.listFollowUps(await requireUserForAction(), str(taskId));
}

export async function createFollowUpAction(taskId: string, input: followUps.FollowUpInput) {
  const user = await requireUserForAction();
  return followUps.createFollowUp(user, str(taskId), {
    assigneeId: input.assigneeId ? str(input.assigneeId) : undefined,
    onceAt: input.onceAt ? str(input.onceAt) : undefined,
    recurTime: input.recurTime ? str(input.recurTime) : undefined,
    recurDays: Array.isArray(input.recurDays) ? input.recurDays.map(Number) : undefined,
    windowHours: input.windowHours ? Number(input.windowHours) : undefined,
    note: input.note ? str(input.note) : undefined,
  });
}

export async function cancelFollowUpAction(followUpId: string) {
  return followUps.cancelFollowUp(await requireUserForAction(), str(followUpId));
}

export async function pendingAsksAction() {
  return followUps.pendingAsks(await requireUserForAction());
}

export async function respondFollowUpAction(
  requestId: string,
  reply: { progress: unknown; notes: unknown; blockers?: unknown },
) {
  return followUps.respondToFollowUp(await requireUserForAction(), str(requestId), reply);
}

// ---------------------------------------------------------------- approvals (§7.4)

export async function taskApprovalsAction(taskId: string) {
  const user = await requireUserForAction();
  return pendingApprovals(user, { taskId: str(taskId), mine: false });
}

export async function decideApprovalAction(approvalId: string, approve: boolean, comment: string) {
  const user = await requireUserForAction();
  return decideApproval(
    user,
    str(approvalId),
    approve === true,
    comment ? str(comment) : null,
    (tx, a) => applyApproval(tx, a, user),
  );
}

// ---------------------------------------------------------------- inbox (§8.1)

export async function inboxAction(filter: "all" | "unread" | "snoozed" = "all") {
  const user = await requireUserForAction();
  return {
    items: await inbox.listInbox(user, { filter }),
    unread: await inbox.unreadCount(user),
  };
}

export async function unreadCountAction() {
  return inbox.unreadCount(await requireUserForAction());
}

export async function markReadAction(ids: string[], read = true) {
  await inbox.markRead(await requireUserForAction(), (ids ?? []).map(String), read !== false);
}

export async function markAllReadAction() {
  return inbox.markAllRead(await requireUserForAction());
}

export async function snoozeAction(id: string, preset: string | null) {
  const user = await requireUserForAction();
  const until =
    preset && (SNOOZE_PRESETS as readonly string[]).includes(preset)
      ? inbox.snoozeUntil(preset as SnoozePreset, user.timezone)
      : null;
  await inbox.snooze(user, str(id), until);
  return { until: until?.toISOString() ?? null };
}

// ---------------------------------------------------------------- preferences (§8.1, §8.2)

export async function saveMySettingsAction(input: settings.SettingsInput) {
  return settings.saveMySettings(await requireUserForAction(), input);
}

export async function saveOrgDefaultsAction(
  rows: { kind: string; push: boolean; email: boolean; mandatory: boolean }[],
) {
  return settings.saveOrgDefaults(await requireUserForAction(), Array.isArray(rows) ? rows : []);
}
