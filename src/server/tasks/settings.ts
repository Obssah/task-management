/**
 * Workspace configuration (SPEC.md §4.1, §3.1, §3.2, §2.5): statuses and moves, review and
 * approval, nesting depth, custom fields, projects, templates. Workspace Managers and Admins.
 */
import { randomUUID } from "node:crypto";
import {
  Prisma,
  type ApproverMode,
  type CustomFieldType,
  type StatusCategory,
  type TemplateKind,
} from "@prisma/client";
import { can } from "@/lib/auth/policy";
import { docFromText, sanitizeDoc } from "@/lib/domain/rich-text";
import { isUuid, projectWhere, taskWhere } from "../access";
import { recordEvent } from "../audit";
import { recordTaskView } from "../activity";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { createTask } from "./service";

export type SettingsResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

async function manageable(user: CurrentUser, workspaceId: string) {
  if (!isUuid(workspaceId)) return null;
  const w = await prisma.workspace.findFirst({
    where: { id: workspaceId, orgId: user.orgId, archivedAt: null },
  });
  if (!w) return null;
  return can(user.actor, "workspace.manage", {
    kind: "workspace",
    id: w.id,
    orgId: w.orgId,
    visibility: w.visibility,
  })
    ? w
    : null;
}

const audit = (
  tx: Prisma.TransactionClient,
  user: CurrentUser,
  workspaceId: string,
  action: string,
  changes: Prisma.InputJsonValue,
) =>
  recordEvent(tx, {
    orgId: user.orgId,
    workspaceId,
    actorId: user.id,
    action,
    entityType: "workspace",
    entityId: workspaceId,
    changes,
    source: "WEB",
  });

// ------------------------------------------------------------------ workflow

export async function updateWorkflowSettings(
  user: CurrentUser,
  workspaceId: string,
  input: { reviewRequired?: boolean; approverMode?: ApproverMode; maxSubtaskDepth?: number },
): Promise<SettingsResult> {
  const w = await manageable(user, workspaceId);
  if (!w) return fail("You can’t change this workspace’s settings.");
  const data: Prisma.WorkspaceUpdateInput = {};
  if (input.reviewRequired !== undefined) data.reviewRequired = !!input.reviewRequired;
  if (input.approverMode !== undefined) {
    if (!["REPORTER", "MANAGER", "EITHER"].includes(input.approverMode))
      return fail("Choose who approves.");
    data.approverMode = input.approverMode;
  }
  if (input.maxSubtaskDepth !== undefined) {
    const d = Number(input.maxSubtaskDepth);
    if (!Number.isInteger(d) || d < 1 || d > 10) return fail("Nesting depth is between 1 and 10.");
    data.maxSubtaskDepth = d;
  }
  await prisma.$transaction(async (tx) => {
    await tx.workspace.update({ where: { id: w.id }, data });
    await audit(tx, user, w.id, "workspace.workflow_settings", {
      from: {
        reviewRequired: w.reviewRequired,
        approverMode: w.approverMode,
        maxSubtaskDepth: w.maxSubtaskDepth,
      },
      to: input,
    } as Prisma.InputJsonValue);
  });
  return { ok: true };
}

export async function renameStatus(
  user: CurrentUser,
  workspaceId: string,
  statusId: string,
  name: string,
): Promise<SettingsResult> {
  const w = await manageable(user, workspaceId);
  if (!w) return fail("You can’t change this workspace’s settings.");
  const clean = name.trim().slice(0, 40);
  if (!clean) return fail("Give the status a name.");
  const s = await prisma.status.findFirst({ where: { id: statusId, workspaceId: w.id } });
  if (!s) return fail("That status doesn’t exist.");
  try {
    await prisma.$transaction(async (tx) => {
      await tx.status.update({ where: { id: s.id }, data: { name: clean } });
      await audit(tx, user, w.id, "workspace.status_rename", { from: s.name, to: clean });
    });
  } catch {
    return fail("Another status already has that name.");
  }
  return { ok: true };
}

/** §4.1: add a status inside an existing category; it gets the same moves as its category siblings. */
export async function addStatus(
  user: CurrentUser,
  workspaceId: string,
  name: string,
  category: StatusCategory,
): Promise<SettingsResult<{ id: string }>> {
  const w = await manageable(user, workspaceId);
  if (!w) return fail("You can’t change this workspace’s settings.");
  const clean = name.trim().slice(0, 40);
  if (!clean) return fail("Give the status a name.");
  const statuses = await prisma.status.findMany({
    where: { workspaceId: w.id },
    orderBy: { position: "asc" },
  });
  const sibling = statuses.find((s) => s.category === category);
  if (!sibling) return fail("Choose an existing category.");
  try {
    const id = await prisma.$transaction(async (tx) => {
      const st = await tx.status.create({
        data: {
          orgId: w.orgId,
          workspaceId: w.id,
          name: clean,
          category,
          position: (statuses.at(-1)?.position ?? 0) + 1,
        },
      });
      const [from, to] = await Promise.all([
        tx.statusMove.findMany({ where: { fromStatusId: sibling.id } }),
        tx.statusMove.findMany({ where: { toStatusId: sibling.id } }),
      ]);
      await tx.statusMove.createMany({
        data: [
          ...from.map((m) => ({
            orgId: w.orgId,
            workspaceId: w.id,
            fromStatusId: st.id,
            toStatusId: m.toStatusId,
          })),
          ...to.map((m) => ({
            orgId: w.orgId,
            workspaceId: w.id,
            fromStatusId: m.fromStatusId,
            toStatusId: st.id,
          })),
        ],
        skipDuplicates: true,
      });
      await audit(tx, user, w.id, "workspace.status_add", { name: clean, category });
      return st.id;
    });
    return { ok: true, id };
  } catch {
    return fail("Another status already has that name.");
  }
}

/** §4.1: managers may remove (and re-allow) moves; never leave a status with no way out. */
export async function setMoveAllowed(
  user: CurrentUser,
  workspaceId: string,
  fromStatusId: string,
  toStatusId: string,
  allowed: boolean,
): Promise<SettingsResult> {
  const w = await manageable(user, workspaceId);
  if (!w) return fail("You can’t change this workspace’s settings.");
  const [from, to] = await Promise.all([
    prisma.status.findFirst({ where: { id: fromStatusId, workspaceId: w.id } }),
    prisma.status.findFirst({ where: { id: toStatusId, workspaceId: w.id } }),
  ]);
  if (!from || !to || from.id === to.id) return fail("Choose two different statuses.");
  if (!allowed) {
    const out = await prisma.statusMove.count({ where: { fromStatusId: from.id } });
    if (out <= 1 && from.category !== "PAUSED")
      return fail(`Tasks in “${from.name}” need at least one way to move on.`);
  }
  await prisma.$transaction(async (tx) => {
    if (allowed)
      await tx.statusMove.upsert({
        where: { fromStatusId_toStatusId: { fromStatusId: from.id, toStatusId: to.id } },
        create: { orgId: w.orgId, workspaceId: w.id, fromStatusId: from.id, toStatusId: to.id },
        update: {},
      });
    else await tx.statusMove.deleteMany({ where: { fromStatusId: from.id, toStatusId: to.id } });
    await audit(tx, user, w.id, allowed ? "workspace.move_allow" : "workspace.move_remove", {
      from: from.name,
      to: to.name,
    });
  });
  return { ok: true };
}

// ------------------------------------------------------------------ custom fields

const FIELD_TYPES: CustomFieldType[] = [
  "TEXT",
  "NUMBER",
  "SELECT",
  "MULTI_SELECT",
  "DATE",
  "PERSON",
  "URL",
  "CHECKBOX",
];

export async function addCustomField(
  user: CurrentUser,
  workspaceId: string,
  name: string,
  type: CustomFieldType,
  optionLabels: string[] = [],
): Promise<SettingsResult<{ id: string }>> {
  const w = await manageable(user, workspaceId);
  if (!w) return fail("You can’t change this workspace’s settings.");
  const clean = name.trim().slice(0, 40);
  if (!clean) return fail("Give the field a name.");
  if (!FIELD_TYPES.includes(type)) return fail("Choose a field type.");
  const options = [...new Set(optionLabels.map((o) => o.trim().slice(0, 40)).filter(Boolean))].map(
    (label) => ({ id: randomUUID().slice(0, 8), label }),
  );
  if ((type === "SELECT" || type === "MULTI_SELECT") && options.length < 2)
    return fail("Add at least two options.");
  const count = await prisma.customField.count({ where: { workspaceId: w.id } });
  try {
    const f = await prisma.$transaction(async (tx) => {
      const created = await tx.customField.create({
        data: { orgId: w.orgId, workspaceId: w.id, name: clean, type, options, position: count },
      });
      await audit(tx, user, w.id, "workspace.field_add", { name: clean, type });
      return created;
    });
    return { ok: true, id: f.id };
  } catch {
    return fail("Another field already has that name.");
  }
}

export async function archiveCustomField(
  user: CurrentUser,
  workspaceId: string,
  fieldId: string,
): Promise<SettingsResult> {
  const w = await manageable(user, workspaceId);
  if (!w) return fail("You can’t change this workspace’s settings.");
  const f = await prisma.customField.findFirst({ where: { id: fieldId, workspaceId: w.id } });
  if (!f) return fail("That field doesn’t exist.");
  await prisma.$transaction(async (tx) => {
    await tx.customField.update({ where: { id: f.id }, data: { archivedAt: new Date() } });
    await audit(tx, user, w.id, "workspace.field_archive", { name: f.name });
  });
  return { ok: true };
}

// ------------------------------------------------------------------ projects & templates

export async function createProject(
  user: CurrentUser,
  workspaceId: string,
  name: string,
  key: string,
  templateId?: string | null,
): Promise<SettingsResult<{ id: string }>> {
  const w = await manageable(user, workspaceId);
  if (!w) return fail("Only workspace managers and admins create projects.");
  const clean = name.trim().slice(0, 80);
  const k = key.trim().toUpperCase();
  if (!clean) return fail("Give the project a name.");
  if (!/^[A-Z][A-Z0-9]{1,5}$/.test(k))
    return fail("Use a key of 2–6 letters or digits, starting with a letter, like WEB.");
  let project;
  try {
    project = await prisma.$transaction(async (tx) => {
      const p = await tx.project.create({
        data: { orgId: w.orgId, workspaceId: w.id, name: clean, key: k },
      });
      await audit(tx, user, w.id, "project.create", {
        name: clean,
        key: k,
        templateId: templateId ?? null,
      });
      return p;
    });
  } catch {
    return fail(`The key ${k} is already used by another project.`);
  }
  if (templateId) {
    const t = await prisma.template.findFirst({
      where: { id: templateId, workspaceId: w.id, kind: "PROJECT" },
    });
    const payload = t?.payload as { tasks?: TemplateTask[] } | undefined;
    for (const task of payload?.tasks ?? [])
      await createFromTemplateTask(user, project.id, task, null);
  }
  return { ok: true, id: project.id };
}

interface TemplateTask {
  title: string;
  description?: unknown;
  priority?: "URGENT" | "HIGH" | "MEDIUM" | "LOW";
  estimateMin?: number | null;
  checklist?: string[];
  labels?: string[];
  subtasks?: TemplateTask[];
}

async function snapshot(taskId: string, depth = 0): Promise<TemplateTask> {
  const t = await prisma.task.findUniqueOrThrow({
    where: { id: taskId },
    include: {
      checklist: { orderBy: { position: "asc" } },
      labels: { include: { label: true } },
      subtasks: { where: { deletedAt: null }, select: { id: true }, orderBy: { number: "asc" } },
    },
  });
  return {
    title: t.title,
    description: t.description ?? undefined,
    priority: t.priority,
    estimateMin: t.estimateCurrentMin,
    checklist: t.checklist.map((c) => c.text),
    labels: t.labels.map((l) => l.label.name),
    subtasks: depth < 4 ? await Promise.all(t.subtasks.map((s) => snapshot(s.id, depth + 1))) : [],
  };
}

/** §2.5: a template copies structure only: never members, assignees, time or history. */
export async function saveTaskAsTemplate(
  user: CurrentUser,
  taskId: string,
  name: string,
): Promise<SettingsResult<{ id: string }>> {
  if (!isUuid(taskId)) return fail("This task doesn’t exist.");
  const t = await prisma.task.findFirst({
    where: { id: taskId, ...taskWhere(user.actor) },
    include: { project: true },
  });
  if (!t) return fail("This task doesn’t exist.");
  const clean = name.trim().slice(0, 80) || t.title;
  const payload = await snapshot(t.id);
  const tpl = await prisma.$transaction(async (tx) => {
    const created = await tx.template.create({
      data: {
        orgId: t.orgId,
        workspaceId: t.project.workspaceId,
        kind: "TASK",
        name: clean,
        payload: payload as unknown as Prisma.InputJsonValue,
        createdById: user.id,
      },
    });
    await audit(tx, user, t.project.workspaceId, "template.create", {
      kind: "TASK",
      name: clean,
      from: t.id,
    });
    return created;
  });
  return { ok: true, id: tpl.id };
}

export async function saveProjectAsTemplate(
  user: CurrentUser,
  projectId: string,
  name: string,
): Promise<SettingsResult<{ id: string }>> {
  if (!isUuid(projectId)) return fail("This project doesn’t exist.");
  const p = await prisma.project.findFirst({
    where: { id: projectId, ...projectWhere(user.actor) },
  });
  if (!p || !(await manageable(user, p.workspaceId)))
    return fail("Only workspace managers and admins save project templates.");
  const roots = await prisma.task.findMany({
    where: { projectId: p.id, parentId: null, deletedAt: null, archivedAt: null },
    select: { id: true },
    orderBy: { number: "asc" },
    take: 200,
  });
  const payload = { tasks: await Promise.all(roots.map((r) => snapshot(r.id))) };
  const tpl = await prisma.$transaction(async (tx) => {
    const created = await tx.template.create({
      data: {
        orgId: p.orgId,
        workspaceId: p.workspaceId,
        kind: "PROJECT",
        name: name.trim().slice(0, 80) || p.name,
        payload: payload as unknown as Prisma.InputJsonValue,
        createdById: user.id,
      },
    });
    await audit(tx, user, p.workspaceId, "template.create", {
      kind: "PROJECT",
      name: created.name,
      from: p.id,
    });
    return created;
  });
  return { ok: true, id: tpl.id };
}

async function createFromTemplateTask(
  user: CurrentUser,
  projectId: string,
  t: TemplateTask,
  parentId: string | null,
): Promise<string | null> {
  const desc = sanitizeDoc(t.description ?? null);
  const r = await createTask(user, {
    projectId,
    parentId,
    title: t.title,
    priority: t.priority,
    estimateMin: t.estimateMin ?? null,
    description: desc.ok ? desc.doc : docFromText(""),
  });
  if (!r.ok) return null;
  const task = await prisma.task.findUniqueOrThrow({
    where: { id: r.id },
    include: { project: true },
  });
  await prisma.$transaction(async (tx) => {
    await tx.checklistItem.createMany({
      data: (t.checklist ?? []).slice(0, 100).map((text, position) => ({
        orgId: task.orgId,
        taskId: task.id,
        text: String(text).slice(0, 500),
        position,
      })),
    });
    for (const name of (t.labels ?? []).slice(0, 20)) {
      const label = await tx.label.upsert({
        where: { workspaceId_name: { workspaceId: task.project.workspaceId, name } },
        create: { orgId: task.orgId, workspaceId: task.project.workspaceId, name },
        update: {},
      });
      await tx.taskLabel.create({
        data: { orgId: task.orgId, taskId: task.id, labelId: label.id },
      });
    }
  });
  for (const sub of (t.subtasks ?? []).slice(0, 100))
    await createFromTemplateTask(user, projectId, sub, task.id);
  return task.id;
}

export async function createFromTemplate(
  user: CurrentUser,
  templateId: string,
  projectId: string,
): Promise<SettingsResult<{ id: string }>> {
  if (!isUuid(templateId) || !isUuid(projectId)) return fail("That template doesn’t exist.");
  const p = await prisma.project.findFirst({
    where: { id: projectId, ...projectWhere(user.actor) },
  });
  if (!p) return fail("This project doesn’t exist.");
  const tpl = await prisma.template.findFirst({
    where: { id: templateId, workspaceId: p.workspaceId, kind: "TASK" },
  });
  if (!tpl) return fail("That template isn’t available in this workspace.");
  const id = await createFromTemplateTask(user, p.id, tpl.payload as unknown as TemplateTask, null);
  return id ? { ok: true, id } : fail("You can’t add tasks to this project.");
}

export async function listTemplates(user: CurrentUser, workspaceId: string, kind: TemplateKind) {
  const w = await prisma.workspace.findFirst({ where: { id: workspaceId, orgId: user.orgId } });
  if (
    !w ||
    !can(user.actor, "workspace.view", {
      kind: "workspace",
      id: w.id,
      orgId: w.orgId,
      visibility: w.visibility,
    })
  )
    return [];
  return prisma.template.findMany({
    where: { workspaceId, kind },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

// ------------------------------------------------------------------ saved views, favourites, recents

export async function saveView(
  user: CurrentUser,
  input: { name: string; projectId: string | null; query: string; shared: boolean },
): Promise<SettingsResult<{ id: string }>> {
  const name = input.name.trim().slice(0, 60);
  if (!name) return fail("Name the view.");
  if (input.projectId) {
    const p = await prisma.project.findFirst({
      where: { id: isUuid(input.projectId) ? input.projectId : "", ...projectWhere(user.actor) },
    });
    if (!p) return fail("This project doesn’t exist.");
  }
  // Only the query string is stored; whoever opens the view sees only what they may see (§3.3).
  const query = input.query.replace(/^\?/, "").slice(0, 2000);
  const v = await prisma.savedView.create({
    data: {
      orgId: user.orgId,
      ownerId: user.id,
      projectId: input.projectId,
      name,
      config: { query },
      shared: !!input.shared && !!input.projectId,
    },
  });
  return { ok: true, id: v.id };
}

export async function deleteView(user: CurrentUser, viewId: string): Promise<SettingsResult> {
  const { count } = await prisma.savedView.deleteMany({
    where: { id: isUuid(viewId) ? viewId : "", ownerId: user.id },
  });
  return count ? { ok: true } : fail("You can only delete your own views.");
}

export async function listViews(user: CurrentUser, projectId: string | null) {
  return prisma.savedView.findMany({
    where: {
      orgId: user.orgId,
      projectId,
      OR: [{ ownerId: user.id }, ...(projectId ? [{ shared: true }] : [])],
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, config: true, shared: true, ownerId: true },
  });
}

export async function toggleFavorite(
  user: CurrentUser,
  kind: "PROJECT" | "TASK",
  targetId: string,
): Promise<SettingsResult<{ favorite: boolean }>> {
  if (!isUuid(targetId)) return fail("Not found.");
  const visible =
    kind === "PROJECT"
      ? await prisma.project.count({ where: { id: targetId, ...projectWhere(user.actor) } })
      : await prisma.task.count({ where: { id: targetId, ...taskWhere(user.actor) } });
  if (!visible) return fail("Not found.");
  const key = { userId_kind_targetId: { userId: user.id, kind, targetId } };
  const existing = await prisma.favorite.findUnique({ where: key });
  if (existing) await prisma.favorite.delete({ where: key });
  else
    await prisma.favorite.create({ data: { orgId: user.orgId, userId: user.id, kind, targetId } });
  return { ok: true, favorite: !existing };
}

export async function recordVisit(user: CurrentUser, taskId: string) {
  await Promise.all([
    prisma.recentTask.upsert({
      where: { userId_taskId: { userId: user.id, taskId } },
      create: { orgId: user.orgId, userId: user.id, taskId },
      update: { visitedAt: new Date() },
    }),
    // §6.1 last opened / seen by (throttled, and off when view tracking is off).
    recordTaskView(prisma, user.orgId, user.id, taskId),
  ]);
}
