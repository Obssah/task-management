/**
 * §9 scorecard: an admin-weighted mix of on-time rate, estimate accuracy, throughput, reopen
 * rate and follow-up responsiveness, shown as a monthly trend with its parts, never as a bare
 * number or a ranking. Hidden below the minimum sample. Managers add context notes; the
 * person scored sees the same card and the notes.
 *
 * Only work in workspaces the viewer can see counts (§2.2), so a manager outside a restricted
 * workspace sees a score built from the rest. The page says so.
 */
import {
  median,
  monthPeriod,
  monthsBack,
  parseWeights,
  rate,
  scorecard,
  delivery,
  SCORE_COMPONENTS,
  type Score,
  type ScoreComponent,
  type Weights,
} from "@/lib/domain/kpi";
import { localDate } from "@/lib/domain/timer";
import { workspaceWhere } from "../access";
import { recordEvent } from "../audit";
import { prisma } from "../db";
import type { CurrentUser } from "../session";
import { dayWindow } from "./facts";
import { factCountsByMonth, taskConds, taskFacts, type Applied } from "./report";
import { canNoteScorecard, canSeeScorecard } from "./scope";

export const TREND_MONTHS = 6;

export interface ScorecardMonth {
  month: string;
  completed: number;
  score: Score;
  /** Raw measures behind the parts, for the table. */
  onTimeRate: number | null;
  estimateAccuracy: number | null;
  throughputPerWeek: number;
  peerMedianThroughput: number | null;
  reopenRate: number | null;
  responseRate: number | null;
}

export interface ScorecardView {
  person: { id: string; name: string };
  self: boolean;
  months: ScorecardMonth[];
  weights: Weights;
  minSample: number;
  canNote: boolean;
  notes: { id: string; period: string; body: string; author: string; createdAt: string }[];
  /** People whose scorecards this viewer may open (for the person switcher). */
  people: { id: string; name: string }[];
}

export async function scorecardPeople(viewer: CurrentUser) {
  const isAdmin = viewer.orgRole === "ADMIN" || viewer.orgRole === "SUPER_ADMIN";
  const managed = [...viewer.actor.memberships]
    .filter(([, r]) => r === "MANAGER")
    .map(([id]) => id);
  return prisma.user.findMany({
    where: {
      orgId: viewer.orgId,
      deactivatedAt: null,
      orgRole: { not: "GUEST" },
      ...(isAdmin
        ? {}
        : {
            OR: [
              { id: viewer.id },
              { reportingManagerId: viewer.id },
              { memberships: { some: { workspaceId: { in: managed } } } },
            ],
          }),
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function getScorecard(
  viewer: CurrentUser,
  subjectId: string | null,
  now = new Date(),
): Promise<ScorecardView | null> {
  const id = subjectId ?? viewer.id;
  if (viewer.orgRole === "GUEST" || !(await canSeeScorecard(viewer, id))) return null;
  const [person, org, visible] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id }, select: { id: true, name: true } }),
    prisma.organization.findUniqueOrThrow({
      where: { id: viewer.orgId },
      select: { timezone: true, scorecardWeights: true, scorecardMinSample: true },
    }),
    prisma.workspace.findMany({ where: workspaceWhere(viewer.actor), select: { id: true } }),
  ]);
  const tz = org.timezone || "UTC";
  const months = monthsBack(localDate(now, tz), TREND_MONTHS);
  const all = { from: monthPeriod(months[0]!).from, to: monthPeriod(months.at(-1)!).to };
  const workspaceIds = visible.map((w) => w.id);
  // Everyone's completions in those workspaces: the subject's, and the peer median.
  const everyone: Applied = {
    workspaceIds,
    userIds: null,
    projectId: null,
    priority: null,
    label: null,
  };
  const mine: Applied = { ...everyone, userIds: [id] };
  const { start, end } = dayWindow(all.from, all.to, tz);
  const [{ facts }, peerCounts, reopens, follow, notes, people] = await Promise.all([
    taskFacts(viewer.orgId, tz, mine, all, now),
    factCountsByMonth(viewer.orgId, tz, everyone, all, now),
    prisma.$queryRaw<{ month: string; n: number }[]>`
      select to_char(c.at at time zone ${tz}, 'YYYY-MM') as month, count(*)::int as n
      from task_status_changes c join tasks t on t.id = c.task_id join projects p on p.id = t.project_id
      where c.org_id = ${viewer.orgId}::uuid and c.at >= ${start} and c.at < ${end}
        and c.from_category = 'DONE' and c.to_category <> 'DONE' and ${taskConds(mine)}
      group by 1`,
    prisma.$queryRaw<{ month: string; sent: number; answered: number }[]>`
      select to_char(r.sent_at at time zone ${tz}, 'YYYY-MM') as month, count(*)::int as sent,
             count(r.responded_at)::int as answered
      from follow_up_requests r join follow_ups f on f.id = r.follow_up_id
      join tasks t on t.id = f.task_id join projects p on p.id = t.project_id
      where r.org_id = ${viewer.orgId}::uuid and r.assignee_id = ${id}::uuid
        and r.sent_at >= ${start} and r.sent_at < ${end}
        and p.workspace_id = any(${workspaceIds}::uuid[])
      group by 1`,
    prisma.scorecardNote.findMany({
      where: { subjectId: id, orgId: viewer.orgId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    scorecardPeople(viewer),
  ]);
  const authors = new Map(
    (
      await prisma.user.findMany({
        where: { id: { in: [...new Set(notes.map((n) => n.authorId))] } },
        select: { id: true, name: true },
      })
    ).map((u) => [u.id, u.name]),
  );
  const weights = parseWeights(org.scorecardWeights);
  const out: ScorecardMonth[] = months.map((month) => {
    const period = monthPeriod(month);
    const own = facts.filter((f) => f.day.startsWith(month));
    const perPerson = peerCounts.get(month) ?? new Map<string, number>();
    const days = Math.max(
      1,
      Math.round((Date.parse(period.to) - Date.parse(period.from)) / 86_400_000) + 1,
    );
    const peer = median([...perPerson.values()].map((n) => (n * 7) / days));
    const k = delivery({
      facts: own,
      dueDone: 0,
      dueOpen: 0,
      reopens: reopens.find((r) => r.month === month)?.n ?? 0,
      period,
    });
    const fu = follow.find((r) => r.month === month);
    const input = {
      completed: own.length,
      onTimeRate: k.onTimeRate,
      estimateAccuracy: k.estimateAccuracy,
      throughputPerWeek: k.throughputPerWeek,
      peerMedianThroughput: peer,
      reopenRate: k.reopenRate,
      responseRate: fu ? rate(fu.answered, fu.sent) : null,
    };
    return { month, ...input, score: scorecard(input, weights, org.scorecardMinSample) };
  });
  return {
    person,
    self: id === viewer.id,
    months: out,
    weights,
    minSample: org.scorecardMinSample,
    canNote: await canNoteScorecard(viewer, id),
    notes: notes.map((n) => ({
      id: n.id,
      period: n.period,
      body: n.body,
      author: authors.get(n.authorId) ?? "Former member",
      createdAt: n.createdAt.toISOString(),
    })),
    people,
  };
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function addScorecardNote(
  viewer: CurrentUser,
  subjectId: string,
  period: string,
  body: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const text = body.trim();
  if (!MONTH.test(period)) return { ok: false, error: "Pick a month." };
  if (!text) return { ok: false, error: "Write a note first." };
  if (text.length > 2000) return { ok: false, error: "Keep notes under 2,000 characters." };
  if (!(await canNoteScorecard(viewer, subjectId)))
    return { ok: false, error: "You can’t add notes to this scorecard." };
  await prisma.$transaction(async (tx) => {
    const note = await tx.scorecardNote.create({
      data: { orgId: viewer.orgId, subjectId, authorId: viewer.id, period, body: text },
    });
    await recordEvent(tx, {
      orgId: viewer.orgId,
      actorId: viewer.id,
      action: "scorecard.note",
      entityType: "user",
      entityId: subjectId,
      changes: { noteId: note.id, period },
      source: "WEB",
    });
  });
  return { ok: true };
}

/** Admin settings: weights 0–10 per part, minimum sample 1–100. Audited. */
export async function saveScorecardSettings(
  viewer: CurrentUser,
  input: { weights: Partial<Record<ScoreComponent, number>>; minSample: number },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (viewer.orgRole !== "ADMIN" && viewer.orgRole !== "SUPER_ADMIN")
    return { ok: false, error: "Only Admins can change scorecard settings." };
  const weights = {} as Weights;
  for (const k of SCORE_COMPONENTS) {
    const v = Number(input.weights[k]);
    if (!Number.isFinite(v) || v < 0 || v > 10)
      return { ok: false, error: "Weights are numbers from 0 to 10." };
    weights[k] = Math.round(v * 10) / 10;
  }
  if (SCORE_COMPONENTS.every((k) => weights[k] === 0))
    return { ok: false, error: "At least one part needs a weight above 0." };
  const minSample = Math.round(Number(input.minSample));
  if (!Number.isFinite(minSample) || minSample < 1 || minSample > 100)
    return { ok: false, error: "The minimum sample is 1 to 100 completed tasks." };
  await prisma.$transaction(async (tx) => {
    const before = await tx.organization.findUniqueOrThrow({
      where: { id: viewer.orgId },
      select: { scorecardWeights: true, scorecardMinSample: true },
    });
    await tx.organization.update({
      where: { id: viewer.orgId },
      data: { scorecardWeights: weights, scorecardMinSample: minSample },
    });
    await recordEvent(tx, {
      orgId: viewer.orgId,
      actorId: viewer.id,
      action: "org.scorecard",
      entityType: "organization",
      entityId: viewer.orgId,
      changes: {
        before: { weights: before.scorecardWeights, minSample: before.scorecardMinSample },
        after: { weights, minSample },
      },
      source: "WEB",
    });
  });
  return { ok: true };
}
