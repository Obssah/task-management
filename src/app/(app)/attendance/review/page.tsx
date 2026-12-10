import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LiveRefresh } from "@/components/attendance/live-refresh";
import { CorrectionItem, FlaggedPunchItem, PhoneItem } from "@/components/attendance/review-items";
import { AttendanceTabs } from "@/components/attendance/tabs";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { clock, dayLabel, deviceKind, flagText } from "@/lib/attendance-view";
import { PUNCH_LABEL } from "@/lib/domain/attendance";
import { localDate } from "@/lib/domain/timer";
import { reviewQueue } from "@/server/attendance/review";
import { attendanceAccess } from "@/server/attendance/scope";
import { requireUser } from "@/server/session";

export const metadata: Metadata = { title: "Attendance review" };

const metres = (m: number | null) => `${Math.round(m ?? 0)} m`;

function place(p: {
  office: string | null;
  distanceM: number | null;
  accuracyM: number | null;
  latitude: number | null;
  longitude: number | null;
}): string {
  if (p.office)
    return `${metres(p.distanceM)} from the pin of ${p.office}, accurate to ${metres(p.accuracyM)}`;
  return p.latitude === null || p.longitude === null
    ? "No location"
    : `Field work at ${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}, accurate to ${metres(p.accuracyM)}`;
}

/** §15.6 everything waiting for this manager: phones, correction requests, flagged punches. */
export default async function AttendanceReviewPage() {
  const user = await requireUser();
  if (!(await attendanceAccess(user)).manages) notFound();
  const q = await reviewQueue(user);
  const list = "divide-border border-border divide-y rounded-md border";

  return (
    <div>
      <PageHeader title="Attendance review" />
      <AttendanceTabs current="review" user={user} />
      <LiveRefresh />
      {q.devices.length + q.corrections.length + q.punches.length === 0 && (
        <EmptyState title="Nothing is waiting for you." />
      )}
      <div className="max-w-3xl space-y-8 px-4 py-6 empty:hidden sm:px-6">
        {q.devices.length > 0 && (
          <section aria-labelledby="devices-h">
            <h2 id="devices-h" className="text-base font-semibold">
              New phones
            </h2>
            <p className="text-fg-muted mb-2 text-sm">
              Approve only after the person has shown you the phone. Whoever can unlock it can clock
              in as them.
            </p>
            <ul className={list}>
              {q.devices.map((d) => {
                const kind = deviceKind(d.userAgent);
                return (
                  <PhoneItem
                    key={d.id}
                    id={d.id}
                    person={d.person}
                    label={d.label}
                    detail={`${kind.name}, registered ${dayLabel(localDate(d.createdAt, user.timezone))} at ${clock(d.createdAt, user.timezone)}`}
                    warnings={[
                      ...(kind.phone ? [] : ["This doesn’t look like a phone."]),
                      ...(d.synced
                        ? [
                            "Its passkey is backed up, so the owner’s other devices may have it too.",
                          ]
                        : []),
                    ]}
                  />
                );
              })}
            </ul>
          </section>
        )}
        {q.corrections.length > 0 && (
          <section aria-labelledby="corrections-h">
            <h2 id="corrections-h" className="mb-2 text-base font-semibold">
              Correction requests
            </h2>
            <ul className={list}>
              {q.corrections.map((c) => (
                <CorrectionItem
                  key={c.id}
                  id={c.id}
                  person={c.person}
                  what={`${PUNCH_LABEL[c.type]} on ${dayLabel(c.date)} at ${clock(c.at, c.timezone)}`}
                  reason={c.reason}
                />
              ))}
            </ul>
          </section>
        )}
        {q.punches.length > 0 && (
          <section aria-labelledby="flagged-h">
            <h2 id="flagged-h" className="text-base font-semibold">
              Flagged punches
            </h2>
            <p className="text-fg-muted mb-2 text-sm">
              These count already. Reject one and it stops counting; the person can then ask for a
              correction.
            </p>
            <ul className={list}>
              {q.punches.map((p) => (
                <FlaggedPunchItem
                  key={p.id}
                  id={p.id}
                  person={p.person}
                  timezone={p.timezone}
                  what={`${PUNCH_LABEL[p.type]} on ${dayLabel(p.date)} at ${clock(p.at, p.timezone)}`}
                  flags={p.flags.map(flagText)}
                  place={place(p)}
                  hasPhoto={p.hasPhoto}
                />
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
