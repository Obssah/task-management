import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CorrectionButton } from "@/components/attendance/correction-dialog";
import { MonthRecord } from "@/components/attendance/month-record";
import { AttendanceTabs } from "@/components/attendance/tabs";
import { TodayCard } from "@/components/attendance/today-card";
import { PageHeader } from "@/components/ui/misc";
import { clock, dayLabel, MONTH } from "@/lib/attendance-view";
import { PUNCH_LABEL } from "@/lib/domain/attendance";
import { localDate } from "@/lib/domain/timer";
import { attendanceRecord } from "@/server/attendance/board";
import { listCorrections } from "@/server/attendance/corrections";
import { myAttendance } from "@/server/attendance/me";
import { listPermits } from "@/server/attendance/permits";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Attendance" };

const REQUEST = {
  PENDING: { text: "Waiting", tone: "text-info" },
  APPROVED: { text: "Approved", tone: "text-success" },
  REJECTED: { text: "Rejected", tone: "text-danger" },
} as const;

/** §15.7 a person's own attendance: today, the month, their requests and field permits. */
export default async function AttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const user = await requireUser();
  const mine = await myAttendance(user);
  if (!mine.ok) notFound();
  const today = localDate(new Date(), user.timezone);
  const thisMonth = today.slice(0, 7);
  const { month: asked } = await searchParams;
  const month = asked && MONTH.test(asked) && asked <= thisMonth ? asked : thisMonth;
  const [record, corrections, permits] = await Promise.all([
    attendanceRecord(user, user.id, month),
    listCorrections(user),
    listPermits(user),
  ]);

  return (
    <div>
      <PageHeader
        title="Attendance"
        actions={
          <CorrectionButton
            label="Ask for a correction"
            timezone={user.timezone}
            date={today}
            maxDate={today}
          />
        }
      />
      <AttendanceTabs current="mine" manages={false} />
      <TodayCard me={mine.me} />

      {permits.mine.length > 0 && (
        <section aria-labelledby="permits-h" className="px-4 pb-2 sm:px-6">
          <h2 id="permits-h" className="mb-2 text-base font-semibold">
            Field work
          </h2>
          <ul className="divide-border border-border divide-y rounded-md border text-sm">
            {permits.mine.map((p) => (
              <li key={p.id} className="px-3 py-2.5">
                <p className="font-medium">
                  {p.startDate === p.endDate
                    ? dayLabel(p.startDate)
                    : `${dayLabel(p.startDate)} to ${dayLabel(p.endDate)}`}
                </p>
                <p className="text-fg-muted">{p.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <MonthRecord
        days={record.ok ? record.days : []}
        month={month}
        thisMonth={thisMonth}
        href="/attendance"
        person={user.name}
      />

      {corrections.mine.length > 0 && (
        <section aria-labelledby="requests-h" className="px-4 py-5 sm:px-6">
          <h2 id="requests-h" className="mb-2 text-base font-semibold">
            My correction requests
          </h2>
          <ul className="divide-border border-border divide-y rounded-md border text-sm">
            {corrections.mine.map((c) => (
              <li key={c.id} className="flex items-start gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {PUNCH_LABEL[c.type]} on {dayLabel(c.date)} at{" "}
                    <span className="tabular">{clock(c.at, user.timezone)}</span>
                  </p>
                  <p className="text-fg-muted">{c.reason}</p>
                  {c.comment && <p className="text-fg-muted">Answer: {c.comment}</p>}
                </div>
                <span className={`${REQUEST[c.state].tone} shrink-0 text-xs font-medium`}>
                  {REQUEST[c.state].text}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
