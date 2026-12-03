/**
 * Back-dated history for the demo dashboard and scorecards (SPEC.md §9): about sixteen weeks
 * of completed work in the demo projects, with status history (including pauses and the odd
 * reopen), estimates, logged time and answered follow-ups. Deterministic: the same people,
 * dates relative to today, and numbers from a fixed pseudo-random sequence.
 *
 * Status history is normally written by a database trigger at the moment of each change, so
 * this switches the trigger off while it inserts the back-dated rows itself.
 */
import type { Prisma } from "@prisma/client";
import { addDays, atLocal } from "../src/lib/domain/working-time";

const TZ = "Africa/Addis_Ababa";
const WEEKS = 16;
/** History tasks are numbered from here, clear of the hand-written demo tasks. */
export const HISTORY_FROM = 900;

type Who = "abebe" | "sara" | "daniel" | "hanna";
interface Project {
  key: string;
  id: string;
  statuses: Record<string, string>;
  people: Who[];
}

/** Mulberry32: small, fast, deterministic. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TITLES = [
  "Update the onboarding checklist",
  "Review vendor contract terms",
  "Fix date picker on Safari",
  "Draft release notes",
  "Tidy up the settings page copy",
  "Add empty states to reports",
  "Check accessibility of the board",
  "Prepare the monthly KPI summary",
  "Migrate old attachments",
  "Write the handover guide",
  "Reconcile invoices for the quarter",
  "Improve search ranking",
];

export async function seedHistory(
  tx: Prisma.TransactionClient,
  orgId: string,
  ids: Record<Who, string>,
  projects: Project[],
  now = new Date(),
) {
  const rand = rng(20261203);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(now);
  const first = addDays(today, -WEEKS * 7);
  // Time entries for one person never overlap (§5.6): one cursor per person per day, and
  // nothing on days that already hold the hand-written demo entries.
  const busy = await tx.timeEntry.findMany({
    where: { orgId },
    select: { userId: true, startedAt: true },
  });
  const busyDays = new Set(
    busy.map(
      (b) =>
        `${b.userId}|${new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(b.startedAt)}`,
    ),
  );
  const dayCursor = new Map<string, number>();
  const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
  const working = (d: string) => dow(d) >= 1 && dow(d) <= 5;
  const prevWorking = (d: string) => {
    let x = d;
    while (!working(x)) x = addDays(x, -1);
    return x;
  };
  /** Place `min` minutes for a person on or before `day`, within 09:00–17:00 local. */
  function place(userId: string, day: string, min: number, notBefore: string) {
    const out: { start: Date; end: Date }[] = [];
    let left = min;
    let d = prevWorking(day);
    for (let guard = 0; left > 0 && guard < 40 && d >= notBefore; guard++) {
      const key = `${userId}|${d}`;
      if (!busyDays.has(key)) {
        const used = dayCursor.get(key) ?? 0;
        const free = 8 * 60 - used;
        if (free >= 30) {
          const chunk = Math.min(left, free, 180);
          const start = atLocal(d, 9 * 60 + used, TZ);
          out.push({ start, end: new Date(start.getTime() + chunk * 60_000) });
          dayCursor.set(key, used + chunk + 15);
          left -= chunk;
        }
      }
      d = prevWorking(addDays(d, -1));
    }
    return out;
  }

  await tx.$executeRawUnsafe("ALTER TABLE tasks DISABLE TRIGGER task_status_history");
  const changes: Prisma.TaskStatusChangeCreateManyInput[] = [];
  const entries: Prisma.TimeEntryCreateManyInput[] = [];
  const counters = new Map<string, number>();
  let made = 0;
  const doneTasks: { id: string; who: Who; done: Date }[] = [];

  for (let day = first; day < today; day = addDays(day, 1)) {
    if (!working(day)) continue;
    // Two or three completions a working day across the team, a little busier lately.
    const weekIdx = Math.floor((Date.parse(day) - Date.parse(first)) / (7 * 86_400_000));
    const n = rand() < 0.35 + weekIdx * 0.02 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const p = pick(projects);
      const who = pick(p.people);
      const num = (counters.get(p.key) ?? HISTORY_FROM) + 1;
      counters.set(p.key, num);
      const leadDays = 2 + Math.floor(rand() * 14);
      const created = atLocal(addDays(day, -leadDays), 9 * 60 + Math.floor(rand() * 120), TZ);
      const activeAt = new Date(created.getTime() + (0.3 + rand() * 0.4) * leadDays * 86_400_000);
      const done = atLocal(day, 10 * 60 + Math.floor(rand() * 420), TZ);
      // About four in five on time.
      const dueDay =
        rand() < 0.8
          ? addDays(day, Math.floor(rand() * 4))
          : addDays(day, -1 - Math.floor(rand() * 4));
      const baseline = 60 * (1 + Math.floor(rand() * 8));
      const logged = Math.round(baseline * (0.6 + rand() * 0.8));
      const paused = rand() < 0.2;
      const reopened = rand() < 0.06;
      const review = rand() < 0.5;
      const task = await tx.task.create({
        data: {
          orgId,
          projectId: p.id,
          number: num,
          title: pick(TITLES),
          statusId: p.statuses.Done!,
          priority: pick(["LOW", "MEDIUM", "MEDIUM", "HIGH", "URGENT"] as const),
          reporterId: ids[pick(p.people)],
          accountableAssigneeId: ids[who],
          dueAt: atLocal(dueDay, 23 * 60 + 59, TZ),
          estimateBaselineMin: baseline,
          estimateCurrentMin: rand() < 0.2 ? Math.round(baseline * 1.25) : baseline,
          firstActiveAt: activeAt,
          completedAt: done,
          createdAt: created,
          updatedAt: done,
          assignees: { create: [{ orgId, userId: ids[who] }] },
        },
      });
      made++;
      doneTasks.push({ id: task.id, who, done });
      const seq: [Date, string][] = [
        [created, "To do"],
        [activeAt, "In progress"],
      ];
      const span = done.getTime() - activeAt.getTime();
      if (paused) {
        seq.push([new Date(activeAt.getTime() + span * 0.3), "Blocked"]);
        seq.push([new Date(activeAt.getTime() + span * 0.45), "In progress"]);
      }
      if (review) seq.push([new Date(activeAt.getTime() + span * 0.8), "In review"]);
      if (reopened) {
        seq.push([new Date(activeAt.getTime() + span * 0.85), "Done"]);
        seq.push([new Date(activeAt.getTime() + span * 0.9), "In progress"]);
      }
      seq.push([done, "Done"]);
      const category: Record<string, "NOT_STARTED" | "ACTIVE" | "REVIEW" | "PAUSED" | "DONE"> = {
        "To do": "NOT_STARTED",
        "In progress": "ACTIVE",
        "In review": "REVIEW",
        Blocked: "PAUSED",
        Done: "DONE",
      };
      seq.forEach(([at, name], k) => {
        const prev = seq[k - 1];
        changes.push({
          orgId,
          taskId: task.id,
          fromStatusId: prev ? p.statuses[prev[1]]! : null,
          fromCategory: prev ? category[prev[1]] : null,
          toStatusId: p.statuses[name]!,
          toCategory: category[name]!,
          toName: name,
          at,
        });
      });
      const notBefore = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(activeAt);
      for (const s of place(ids[who], day, logged, notBefore))
        entries.push({
          orgId,
          userId: ids[who],
          taskId: task.id,
          startedAt: s.start,
          endedAt: s.end,
          source: "TIMER",
          timezone: TZ,
        });
    }
  }
  await tx.$executeRawUnsafe("ALTER TABLE tasks ENABLE TRIGGER task_status_history");
  await tx.taskStatusChange.createMany({ data: changes });
  await tx.timeEntry.createMany({ data: entries });

  // Follow-ups answered over the period (§9 responsiveness), most within the hour.
  for (const who of ["daniel", "sara"] as const) {
    const mine = doneTasks.filter((t) => t.who === who);
    for (let i = 0; i < mine.length; i += 3) {
      const t = mine[i]!;
      const sent = new Date(t.done.getTime() - 2 * 86_400_000);
      const answered = rand() < 0.85;
      const fu = await tx.followUp.create({
        data: {
          orgId,
          taskId: t.id,
          requesterId: who === "daniel" ? ids.sara : ids.abebe,
          assigneeId: ids[who],
          onceAt: sent,
          cancelledAt: t.done,
        },
      });
      await tx.followUpRequest.create({
        data: {
          orgId,
          followUpId: fu.id,
          assigneeId: ids[who],
          state: answered ? "RESPONDED" : "CANCELLED", // the task was finished; open requests close with it
          dueAt: sent,
          sentAt: sent,
          respondBy: new Date(sent.getTime() + 4 * 3_600_000),
          respondedAt: answered ? new Date(sent.getTime() + (10 + rand() * 120) * 60_000) : null,
          progress: answered ? 50 : null,
        },
      });
    }
  }
  return { tasks: made, entries: entries.length, counters };
}
