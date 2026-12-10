/**
 * Exactly what the app records and who sees it (SPEC.md §6.2). One source for the privacy page
 * and the "My data" page, driven by the organisation's switches, so the notice can never claim
 * less (or more) than what is actually recorded.
 */
export interface RecordingSwitches {
  viewTracking: boolean;
  readReceipts: boolean;
  loginActivity: boolean;
  auditRetentionDays: number;
  activityRetentionDays: number;
  /** §15.9, where attendance is switched on: how long punch photos are kept. */
  attendancePhotoDays?: number | null;
}

const years = (d: number) =>
  d % 365 === 0 ? `${d / 365} year${d === 365 ? "" : "s"}` : `${d} days`;

export function WhatWeRecord({ s }: { s: RecordingSwitches }) {
  const attendance = s.attendancePhotoDays ?? null;
  const rows: { what: string; detail: string; on: boolean }[] = [
    {
      what: "Your work",
      detail:
        "Tasks, comments, checklists, files you attach, and every change to them, with who made it and when.",
      on: true,
    },
    {
      what: "Time you track",
      detail:
        "Timer starts, pauses and stops, time you log by hand, and corrections with their reason. Only where time tracking is on for you.",
      on: true,
    },
    {
      what: "When you open a task",
      detail: "The last time you opened each task (at most once every 5 minutes).",
      on: s.viewTracking,
    },
    {
      what: "“Seen by”",
      detail: "Whether you have opened a task since its latest comment.",
      on: s.readReceipts,
    },
    {
      what: "Sign-in activity",
      detail: "When you last signed in and when you last had the app open.",
      on: s.loginActivity,
    },
    ...(attendance === null
      ? []
      : [
          {
            what: "Attendance",
            detail: `Each time you clock in or out or take lunch: the time, your phone’s location at that moment, a photo from its front camera, the phone and its IP address. Photos are deleted after ${attendance} days.`,
            on: true,
          },
        ]),
    {
      what: "Audit log",
      detail:
        "A record of changes, sign-ins, exports and settings changes, with the time and, for Admins only, the IP address and device.",
      on: true,
    },
  ];
  return (
    <div className="space-y-6 text-sm">
      <section aria-labelledby="rec-h">
        <h2 id="rec-h" className="mb-2 text-base font-semibold">
          What is recorded
        </h2>
        <ul className="divide-border border-border divide-y rounded-md border">
          {rows.map((r) => (
            <li key={r.what} className="flex gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{r.what}</p>
                <p className="text-fg-muted">{r.detail}</p>
              </div>
              <span
                className={
                  r.on
                    ? "text-success shrink-0 text-xs font-medium"
                    : "text-fg-subtle shrink-0 text-xs"
                }
              >
                {r.on ? "Recorded" : "Off"}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="not-h">
        <h2 id="not-h" className="mb-2 text-base font-semibold">
          What is never recorded
        </h2>
        <p className="text-fg-muted">
          No screenshots, no keystrokes or mouse movement,{" "}
          {attendance === null ? "no location" : "no location except at the moment you punch"}, and
          nothing outside this app.
        </p>
      </section>
      <section aria-labelledby="who-h">
        <h2 id="who-h" className="mb-2 text-base font-semibold">
          Who sees it
        </h2>
        <ul className="text-fg-muted list-disc space-y-1 pl-5">
          <li>
            You see everything recorded about you on your “My data” page, and can download it.
          </li>
          <li>
            Activity (when you opened a task, “seen by”, sign-in activity) is shown only to Admins,
            the managers of workspaces you belong to, and people above you in the reporting line.
          </li>
          {attendance !== null && (
            <li>
              Attendance, including punch photos and locations, is shown only to you, your reporting
              manager and Admins.
            </li>
          )}
          <li>
            Nobody sees anything from a restricted workspace unless they are a member of it, Admins
            included.
          </li>
          <li>The audit log is for Admins, with the same restricted-workspace rule.</li>
        </ul>
      </section>
      <section aria-labelledby="keep-h">
        <h2 id="keep-h" className="mb-2 text-base font-semibold">
          How long it is kept
        </h2>
        <p className="text-fg-muted">
          Activity signals for {years(s.activityRetentionDays)}; the audit log for{" "}
          {years(s.auditRetentionDays)}. If you leave and ask to be erased, your name and email are
          replaced with a pseudonym; the record of work stays.
        </p>
      </section>
    </div>
  );
}
