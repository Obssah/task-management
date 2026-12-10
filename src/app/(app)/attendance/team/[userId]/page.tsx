import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CorrectionButton } from "@/components/attendance/correction-dialog";
import { MonthRecord } from "@/components/attendance/month-record";
import { RemovePhone } from "@/components/attendance/remove-phone";
import { AttendanceTabs } from "@/components/attendance/tabs";
import { PageHeader } from "@/components/ui/misc";
import { dayLabel, MONTH } from "@/lib/attendance-view";
import { localDate } from "@/lib/domain/timer";
import { attendanceRecord } from "@/server/attendance/board";
import { phonesOf } from "@/server/attendance/devices";
import { attendanceAccess, managedPeople } from "@/server/attendance/scope";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Attendance record" };

/** §15.7 one person's record, for their reporting manager and Admins. */
export default async function PersonAttendancePage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ month?: string }>;
}) {
  const user = await requireUser();
  const { userId } = await params;
  if (!(await attendanceAccess(user)).manages) notFound();
  if (userId === user.id) redirect("/attendance");
  const person = (await managedPeople(user)).find((p) => p.id === userId);
  if (!person) notFound();

  const today = localDate(new Date(), person.timezone);
  const thisMonth = today.slice(0, 7);
  const { month: asked } = await searchParams;
  const month = asked && MONTH.test(asked) && asked <= thisMonth ? asked : thisMonth;
  const [record, phones] = await Promise.all([
    attendanceRecord(user, userId, month),
    phonesOf(user, userId),
  ]);
  if (!record.ok) notFound();

  return (
    <div>
      <PageHeader
        title={person.name}
        actions={
          <CorrectionButton
            label="Record a punch"
            timezone={person.timezone}
            date={today}
            maxDate={today}
            person={{ id: person.id, name: person.name }}
          />
        }
      />
      <AttendanceTabs current="team" user={user} />
      <MonthRecord
        days={record.days}
        month={month}
        thisMonth={thisMonth}
        href={`/attendance/team/${userId}`}
        person={person.name}
      />
      <section aria-labelledby="phone-h" className="space-y-2 px-4 py-6 sm:px-6">
        <h2 id="phone-h" className="text-base font-semibold">
          Attendance phone
        </h2>
        {phones.length === 0 ? (
          <p className="text-fg-muted text-sm">
            No phone registered. {person.name} can register one under Attendance, My phone.
          </p>
        ) : (
          <ul className="divide-border border-border divide-y rounded-md border text-sm">
            {phones.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{d.label}</p>
                  <p className="text-fg-muted">
                    {d.state === "PENDING"
                      ? "Waiting for approval on the review list"
                      : d.lastUsedAt
                        ? `Approved. Last used ${dayLabel(localDate(d.lastUsedAt, person.timezone))}`
                        : "Approved. Not used yet"}
                  </p>
                </div>
                <RemovePhone id={d.id} label={d.label} person={person.name} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
