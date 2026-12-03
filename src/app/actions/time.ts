"use server";

/**
 * Time-tracking server actions (SPEC.md §5). Thin wrappers: authenticate, coerce input, call the
 * service, which does every permission, tracking and visibility check.
 */
import * as entries from "@/server/time/entries";
import * as sheets from "@/server/time/timesheets";
import * as timers from "@/server/time/timers";
import * as tracking from "@/server/time/tracking";
import { requireUserForAction } from "@/server/session";

const str = (v: unknown) => String(v ?? "");

// ---------------------------------------------------------------- timers (§5.3, §5.4)

export async function startTimerAction(taskId: string, confirmSwitch = false) {
  return timers.startTimer(await requireUserForAction(), str(taskId), {
    confirmSwitch: confirmSwitch === true,
  });
}

export async function pauseTimerAction(taskId: string) {
  return timers.pauseTimer(await requireUserForAction(), str(taskId));
}

export async function stopTimerAction(taskId: string) {
  return timers.stopTimer(await requireUserForAction(), str(taskId));
}

export async function answerPromptAction(taskId: string, keepGoing: boolean) {
  return timers.answerPrompt(await requireUserForAction(), str(taskId), keepGoing === true);
}

export async function resolveReviewAction(taskId: string, keep: boolean) {
  return timers.resolveReview(await requireUserForAction(), str(taskId), keep === true);
}

// ---------------------------------------------------------------- entries (§5.5, §5.6)

export async function addManualEntryAction(taskId: string, input: entries.ManualEntryInput) {
  const i = input ?? {};
  return entries.addManualEntry(await requireUserForAction(), str(taskId), {
    date: i.date,
    start: i.start,
    end: i.end,
    durationMin: i.durationMin,
    note: i.note,
  });
}

export async function editEntryAction(entryId: string, edit: entries.EntryEdit) {
  const e = edit ?? {};
  return entries.editEntry(await requireUserForAction(), str(entryId), {
    date: e.date,
    start: e.start,
    end: e.end,
    note: e.note,
    reason: e.reason,
  });
}

export async function deleteEntryAction(entryId: string, reason?: string) {
  return entries.deleteEntry(await requireUserForAction(), str(entryId), reason);
}

// ---------------------------------------------------------------- timesheets (§5.6)

export async function weekAction(userId: string | null, weekStart: string | null) {
  return sheets.getWeek(
    await requireUserForAction(),
    userId ? str(userId) : null,
    weekStart ? str(weekStart) : null,
  );
}

export async function submitWeekAction(weekStart: string) {
  return sheets.submitWeek(await requireUserForAction(), str(weekStart));
}

export async function decideWeekAction(timesheetId: string, approve: boolean, comment: string) {
  return sheets.decideWeek(
    await requireUserForAction(),
    str(timesheetId),
    approve === true,
    comment ? str(comment) : null,
  );
}

// ---------------------------------------------------------------- settings (§5.1, §5.4)

export async function setTaskTrackingAction(taskId: string, value: string | null) {
  return tracking.setTaskTracking(
    await requireUserForAction(),
    str(taskId),
    str(value ?? "INHERIT"),
  );
}

export async function setOverrunReasonAction(taskId: string, reason: string) {
  return entries.setOverrunReason(await requireUserForAction(), str(taskId), reason);
}
