import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LiveRefresh } from "@/components/attendance/live-refresh";
import { Permits } from "@/components/attendance/permits";
import { AttendanceTabs } from "@/components/attendance/tabs";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { clock, mins } from "@/lib/attendance-view";
import { localDate } from "@/lib/domain/timer";
import { cn } from "@/lib/utils";
import { attendanceBoard, type BoardRow, type BoardStatus } from "@/server/attendance/board";
import { listPermits } from "@/server/attendance/permits";
import { attendanceAccess } from "@/server/attendance/scope";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Team attendance" };

/** In the order a manager looks for them: who is missing first. */
const STATUS: { id: BoardStatus; label: string; dot: string }[] = [
  { id: "late", label: "Not in yet", dot: "bg-danger" },
  { id: "absent", label: "Absent", dot: "bg-danger" },
  { id: "in", label: "At work", dot: "bg-success" },
  { id: "lunch", label: "At lunch", dot: "bg-warning" },
  { id: "expected", label: "Expected", dot: "bg-border-strong" },
  { id: "out", label: "Gone home", dot: "bg-border-strong" },
  { id: "off", label: "Day off", dot: "bg-border-strong" },
];

const notes = (p: BoardRow) =>
  [p.late && `late by ${mins(p.lateMin)}`, p.field && "field work", p.incomplete && "no clock out"]
    .filter(Boolean)
    .join(", ");

/** §15.7 the live board: direct reports, or everyone for Admins. */
export default async function TeamAttendancePage() {
  const user = await requireUser();
  if (!(await attendanceAccess(user)).manages) notFound();
  const [board, permits] = await Promise.all([attendanceBoard(user), listPermits(user)]);
  if (!board.ok) notFound();
  const rank = new Map(STATUS.map((s, i) => [s.id, i]));
  const people = [...board.people].sort((a, b) => rank.get(a.status)! - rank.get(b.status)!);

  return (
    <div>
      <PageHeader title="Team attendance" meta={`Now ${clock(board.serverNow, user.timezone)}`} />
      <AttendanceTabs current="team" user={user} />
      <LiveRefresh />
      {people.length === 0 ? (
        <EmptyState title="Nobody reports to you yet." />
      ) : (
        <>
          <dl className="flex flex-wrap gap-x-8 gap-y-3 px-4 py-4 sm:px-6">
            {STATUS.map((s) => {
              const n = people.filter((p) => p.status === s.id).length;
              return (
                <div key={s.id} className={n === 0 ? "text-fg-subtle" : undefined}>
                  <dt className="flex items-center gap-1.5 text-xs">
                    <span className={cn("size-2 rounded-full", s.dot)} aria-hidden /> {s.label}
                  </dt>
                  <dd className="tabular text-xl font-semibold">{n}</dd>
                </div>
              );
            })}
          </dl>
          <div
            tabIndex={0}
            role="region"
            aria-label="People"
            className="border-border relative overflow-x-auto border-t"
          >
            <table className="w-full text-sm">
              <thead>
                <tr className="border-border text-fg-subtle h-9 border-b text-xs">
                  <th scope="col" className="px-4 text-left font-medium sm:px-6">
                    Person
                  </th>
                  <th scope="col" className="px-2 text-left font-medium">
                    Now
                  </th>
                  <th scope="col" className="px-2 text-right font-medium">
                    Since
                  </th>
                  <th scope="col" className="px-4 text-left font-medium sm:px-6">
                    Today
                  </th>
                </tr>
              </thead>
              <tbody>
                {people.map((p) => {
                  const s = STATUS[rank.get(p.status)!]!;
                  return (
                    <tr key={p.userId} className="border-border hover:bg-bg-subtle h-11 border-b">
                      <th scope="row" className="px-4 text-left font-normal sm:px-6">
                        <Link
                          href={
                            p.userId === user.id ? "/attendance" : `/attendance/team/${p.userId}`
                          }
                          className="hover:underline"
                        >
                          {p.name}
                        </Link>
                      </th>
                      <td className="px-2 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span className={cn("size-2 rounded-full", s.dot)} aria-hidden />
                          {s.label}
                        </span>
                      </td>
                      <td className="tabular text-fg-muted px-2 text-right">
                        {p.since ? clock(p.since, user.timezone) : ""}
                      </td>
                      <td className="text-fg-muted px-4 sm:px-6">{notes(p)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Permits
            permits={permits.team}
            today={localDate(new Date(), user.timezone)}
            people={people
              .filter((p) => p.userId !== user.id || user.orgRole === "SUPER_ADMIN")
              .map((p) => ({ id: p.userId, name: p.name }))
              .sort((a, b) => a.name.localeCompare(b.name))}
          />
        </>
      )}
    </div>
  );
}
