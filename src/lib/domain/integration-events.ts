/**
 * Events offered to webhooks, chat integrations and automations (SPEC.md §10). These names are
 * a public contract, separate from internal audit actions, so the audit log can change
 * without breaking anyone's integration.
 */
export const EVENTS = {
  "task.created": "A task is created",
  "task.updated": "A task’s fields change",
  "task.status_changed": "A task moves to another status",
  "task.assigned": "A task’s assignees change",
  "task.deleted": "A task is moved to Trash",
  "task.restored": "A task is restored from Trash",
  "comment.created": "A comment is posted",
  "time.logged": "Time is logged on a task",
} as const;
export type EventName = keyof typeof EVENTS;
export const EVENT_NAMES = Object.keys(EVENTS) as EventName[];

const FROM_ACTION: Record<string, EventName> = {
  "task.create": "task.created",
  "task.update": "task.updated",
  "task.labels": "task.updated",
  "task.field": "task.updated",
  "task.dependency_add": "task.updated",
  "task.dependency_remove": "task.updated",
  "task.move": "task.status_changed",
  "task.assign": "task.assigned",
  "task.trash": "task.deleted",
  "task.restore": "task.restored",
  "comment.create": "comment.created",
  "timer.stop": "time.logged",
  "time.manual_add": "time.logged",
};

export const eventFor = (action: string): EventName | null => FROM_ACTION[action] ?? null;

export const isEventName = (s: string): s is EventName => s in EVENTS;
