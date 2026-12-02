"use server";

/**
 * Task server actions. Thin wrappers: authenticate, coerce input types, call the service,
 * which does all permission, rule, concurrency and audit work (src/server/tasks).
 */
import type { CustomFieldType, Priority, StatusCategory } from "@prisma/client";
import { projectWhere } from "@/server/access";
import { prisma } from "@/server/db";
import { searchTasks } from "@/server/queries";
import { requireUserForAction } from "@/server/session";
import * as svc from "@/server/tasks/service";
import { moveTaskToProject } from "@/server/tasks/move";
import * as settings from "@/server/tasks/settings";

const str = (v: unknown) => String(v ?? "");
const num = (v: unknown) => Number(v);
const optStr = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));

export async function createTaskAction(input: {
  projectId: string;
  title: string;
  parentId?: string | null;
  statusId?: string | null;
  priority?: string;
  assigneeIds?: string[];
  due?: string | null;
}) {
  const user = await requireUserForAction();
  return svc.createTask(user, {
    projectId: str(input.projectId),
    title: str(input.title),
    parentId: optStr(input.parentId),
    statusId: optStr(input.statusId),
    priority: (input.priority as Priority) ?? undefined,
    assigneeIds: (input.assigneeIds ?? []).map(String),
    due: optStr(input.due),
  });
}

export async function updateTaskAction(taskId: string, version: number, patch: svc.FieldPatch) {
  const user = await requireUserForAction();
  return svc.updateTask(user, str(taskId), num(version), patch);
}

export async function setAssigneesAction(
  taskId: string,
  version: number,
  assigneeIds: string[],
  accountableId: string | null,
) {
  const user = await requireUserForAction();
  return svc.setAssignees(
    user,
    str(taskId),
    num(version),
    (assigneeIds ?? []).map(String),
    optStr(accountableId),
  );
}

export async function moveTaskAction(
  taskId: string,
  version: number,
  toStatusId: string,
  opts: { reason?: string | null; override?: boolean } = {},
) {
  const user = await requireUserForAction();
  return svc.moveTask(user, str(taskId), num(version), str(toStatusId), {
    reason: optStr(opts.reason),
    override: !!opts.override,
  });
}

export async function addChecklistItemAction(taskId: string, text: string) {
  const user = await requireUserForAction();
  return svc.addChecklistItem(user, str(taskId), str(text));
}

export async function updateChecklistItemAction(
  taskId: string,
  itemId: string,
  patch: { text?: string; done?: boolean; remove?: boolean },
) {
  const user = await requireUserForAction();
  return svc.updateChecklistItem(user, str(taskId), str(itemId), {
    text: patch.text === undefined ? undefined : str(patch.text),
    done: patch.done === undefined ? undefined : !!patch.done,
    remove: !!patch.remove,
  });
}

export async function addDependencyAction(blockingId: string, blockedId: string) {
  const user = await requireUserForAction();
  return svc.addDependency(user, str(blockingId), str(blockedId));
}

export async function removeDependencyAction(blockingId: string, blockedId: string) {
  const user = await requireUserForAction();
  return svc.removeDependency(user, str(blockingId), str(blockedId));
}

export async function setRelatedAction(taskId: string, otherId: string, related: boolean) {
  const user = await requireUserForAction();
  return svc.setRelated(user, str(taskId), str(otherId), !!related);
}

export async function setLabelsAction(taskId: string, labels: string[]) {
  const user = await requireUserForAction();
  return svc.setLabels(user, str(taskId), (labels ?? []).map(String));
}

export async function setFieldValueAction(taskId: string, fieldId: string, value: unknown) {
  const user = await requireUserForAction();
  return svc.setFieldValue(user, str(taskId), str(fieldId), value);
}

export async function trashTaskAction(taskId: string) {
  const user = await requireUserForAction();
  return svc.trashTask(user, str(taskId));
}

export async function restoreTaskAction(taskId: string) {
  const user = await requireUserForAction();
  return svc.restoreTask(user, str(taskId));
}

export async function duplicateTaskAction(taskId: string) {
  const user = await requireUserForAction();
  return svc.duplicateTask(user, str(taskId));
}

export async function setArchivedAction(taskId: string, version: number, archived: boolean) {
  const user = await requireUserForAction();
  return svc.setArchived(user, str(taskId), num(version), !!archived);
}

export async function setRecurrenceAction(
  taskId: string,
  version: number,
  rule: unknown,
  mode: "SCHEDULE" | "COMPLETION" | null,
) {
  const user = await requireUserForAction();
  return svc.setRecurrence(
    user,
    str(taskId),
    num(version),
    rule,
    mode === "SCHEDULE" || mode === "COMPLETION" ? mode : null,
  );
}

export async function searchForLinkAction(q: string, excludeId: string) {
  const user = await requireUserForAction();
  const hits = await searchTasks(user, str(q), 10);
  return hits
    .filter((h) => h.id !== excludeId)
    .map((h) => ({
      id: h.id,
      key: h.key,
      title: h.title,
      status: h.status,
      statusCategory: h.statusCategory,
    }));
}

// ---------------------------------------------------------------- settings, templates, views

export async function saveTaskAsTemplateAction(taskId: string, name: string) {
  const user = await requireUserForAction();
  return settings.saveTaskAsTemplate(user, str(taskId), str(name));
}

export async function saveProjectAsTemplateAction(projectId: string, name: string) {
  const user = await requireUserForAction();
  return settings.saveProjectAsTemplate(user, str(projectId), str(name));
}

export async function createFromTemplateAction(templateId: string, projectId: string) {
  const user = await requireUserForAction();
  return settings.createFromTemplate(user, str(templateId), str(projectId));
}

export async function listTemplatesAction(workspaceId: string, kind: "TASK" | "PROJECT") {
  const user = await requireUserForAction();
  return settings.listTemplates(user, str(workspaceId), kind === "PROJECT" ? "PROJECT" : "TASK");
}

export async function createProjectAction(
  workspaceId: string,
  name: string,
  key: string,
  templateId: string | null,
) {
  const user = await requireUserForAction();
  return settings.createProject(user, str(workspaceId), str(name), str(key), optStr(templateId));
}

export async function saveViewAction(input: {
  name: string;
  projectId: string | null;
  query: string;
  shared: boolean;
}) {
  const user = await requireUserForAction();
  return settings.saveView(user, {
    name: str(input.name),
    projectId: optStr(input.projectId),
    query: str(input.query),
    shared: !!input.shared,
  });
}

export async function deleteViewAction(viewId: string) {
  const user = await requireUserForAction();
  return settings.deleteView(user, str(viewId));
}

export async function toggleFavoriteAction(kind: "PROJECT" | "TASK", targetId: string) {
  const user = await requireUserForAction();
  return settings.toggleFavorite(user, kind === "TASK" ? "TASK" : "PROJECT", str(targetId));
}

export async function updateWorkflowSettingsAction(
  workspaceId: string,
  input: { reviewRequired?: boolean; approverMode?: string; maxSubtaskDepth?: number },
) {
  const user = await requireUserForAction();
  return settings.updateWorkflowSettings(user, str(workspaceId), {
    reviewRequired: input.reviewRequired,
    approverMode: input.approverMode as "REPORTER" | "MANAGER" | "EITHER" | undefined,
    maxSubtaskDepth: input.maxSubtaskDepth,
  });
}

export async function renameStatusAction(workspaceId: string, statusId: string, name: string) {
  const user = await requireUserForAction();
  return settings.renameStatus(user, str(workspaceId), str(statusId), str(name));
}

export async function addStatusAction(workspaceId: string, name: string, category: string) {
  const user = await requireUserForAction();
  return settings.addStatus(user, str(workspaceId), str(name), category as StatusCategory);
}

export async function setMoveAllowedAction(
  workspaceId: string,
  fromStatusId: string,
  toStatusId: string,
  allowed: boolean,
) {
  const user = await requireUserForAction();
  return settings.setMoveAllowed(
    user,
    str(workspaceId),
    str(fromStatusId),
    str(toStatusId),
    !!allowed,
  );
}

export async function addCustomFieldAction(
  workspaceId: string,
  name: string,
  type: string,
  options: string[],
) {
  const user = await requireUserForAction();
  return settings.addCustomField(
    user,
    str(workspaceId),
    str(name),
    type as CustomFieldType,
    (options ?? []).map(String),
  );
}

export async function archiveCustomFieldAction(workspaceId: string, fieldId: string) {
  const user = await requireUserForAction();
  return settings.archiveCustomField(user, str(workspaceId), str(fieldId));
}

// ---------------------------------------------------------------- moves between projects (§3.5)

export async function moveTargetsAction() {
  const user = await requireUserForAction();
  const projects = await prisma.project.findMany({
    where: { archivedAt: null, ...projectWhere(user.actor) },
    include: { workspace: { select: { id: true, name: true, visibility: true } } },
    orderBy: [{ workspace: { name: "asc" } }, { name: "asc" }],
  });
  // Only projects the user may add tasks to; viewers and guests can't move work in.
  return projects
    .filter((p) => {
      const role = user.actor.memberships.get(p.workspaceId);
      const admin =
        (user.orgRole === "ADMIN" || user.orgRole === "SUPER_ADMIN") &&
        p.workspace.visibility !== "RESTRICTED";
      return (role && role !== "VIEWER") || admin;
    })
    .map((p) => ({
      id: p.id,
      name: p.name,
      key: p.key,
      workspace: p.workspace.name,
      restricted: p.workspace.visibility === "RESTRICTED",
    }));
}

export async function moveTaskToProjectAction(
  taskId: string,
  targetProjectId: string,
  confirm: boolean,
) {
  const user = await requireUserForAction();
  return moveTaskToProject(user, str(taskId), str(targetProjectId), !!confirm);
}
