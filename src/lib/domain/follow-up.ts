/** Follow-ups and check-ins (SPEC.md §7.3). */
import { addDays, atLocal, localParts } from "./working-time";

export type FollowUpState =
  "SCHEDULED" | "SENT" | "RESPONDED" | "MISSED" | "RESPONDED_LATE" | "CANCELLED";
export type FollowUpEvent = "SEND" | "RESPOND" | "MISS" | "CANCEL";

const MOVES: Record<FollowUpState, Partial<Record<FollowUpEvent, FollowUpState>>> = {
  SCHEDULED: { SEND: "SENT", CANCEL: "CANCELLED" },
  SENT: { RESPOND: "RESPONDED", MISS: "MISSED", CANCEL: "CANCELLED" },
  MISSED: { RESPOND: "RESPONDED_LATE", CANCEL: "CANCELLED" },
  RESPONDED: {},
  RESPONDED_LATE: {},
  CANCELLED: {},
};

/** Scheduled → Sent → Responded | Missed; Missed → Responded late; any open → Cancelled. */
export function nextFollowUpState(s: FollowUpState, e: FollowUpEvent): FollowUpState | null {
  return MOVES[s][e] ?? null;
}

/** Two consecutive misses escalate one level up the requester's reporting line. */
export const ESCALATE_AFTER_MISSES = 2;

export interface FollowUpSchedule {
  onceAt?: Date | null;
  recurTimeMin?: number | null;
  recurDays?: readonly number[];
  timeZone: string;
}

/** The next time to ask, strictly after `after`; null when nothing is left to ask. */
export function nextAskAt(s: FollowUpSchedule, after: Date): Date | null {
  if (s.onceAt) return s.onceAt > after ? s.onceAt : null;
  if (s.recurTimeMin == null || !s.recurDays?.length) return null;
  const today = localParts(after, s.timeZone).date;
  for (let i = 0; i < 8; i++) {
    const date = addDays(today, i);
    const [y, m, d] = date.split("-").map(Number) as [number, number, number];
    if (!s.recurDays.includes(new Date(Date.UTC(y, m - 1, d)).getUTCDay())) continue;
    const at = atLocal(date, s.recurTimeMin, s.timeZone);
    if (at > after) return at;
  }
  return null;
}

export function validateFollowUpReply(r: {
  progress: unknown;
  notes: unknown;
  blockers?: unknown;
}):
  | { ok: true; progress: number; notes: string; blockers: string | null }
  | { ok: false; error: string } {
  const p = Number(r.progress);
  if (!Number.isInteger(p) || p < 0 || p > 100)
    return { ok: false, error: "Enter progress as a whole number from 0 to 100." };
  const notes = typeof r.notes === "string" ? r.notes.trim() : "";
  if (!notes) return { ok: false, error: "Add a short note on what changed." };
  const blockers = typeof r.blockers === "string" && r.blockers.trim() ? r.blockers.trim() : null;
  return {
    ok: true,
    progress: p,
    notes: notes.slice(0, 2000),
    blockers: blockers?.slice(0, 2000) ?? null,
  };
}
