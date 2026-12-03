"use client";

/**
 * Org audit log for Admins (SPEC.md §6.3): search, filters, CSV export. Filters live in the URL
 * (a plain GET form), so a filtered view can be bookmarked or shared with another Admin.
 */
import { Download, Search } from "lucide-react";
import { useState, useTransition } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AuditRow } from "@/server/audit-log";
import { moreAuditAction } from "./actions";

export type AuditFilterView = {
  q?: string;
  actor?: string;
  action?: string;
  type?: string;
  source?: string;
  from?: string;
  to?: string;
};

const ACTIONS: { value: string; label: string }[] = [
  { value: "", label: "All actions" },
  { value: "task.", label: "Tasks" },
  { value: "comment.", label: "Comments" },
  { value: "timer.", label: "Timers" },
  { value: "time.", label: "Time entries" },
  { value: "approval.", label: "Approvals" },
  { value: "follow_up.", label: "Follow-ups" },
  { value: "workspace.", label: "Workspaces" },
  { value: "user.", label: "People" },
  { value: "auth.", label: "Sign-in and security" },
  { value: "settings.", label: "Settings" },
  { value: "audit.", label: "Audit log" },
];

const SUBJECT: Record<string, string> = {
  organization: "Organization",
  comment: "Comment",
  time_entry: "Time entry",
  approval: "Approval",
  follow_up: "Follow-up",
  follow_up_request: "Follow-up",
  timesheet: "Timesheet",
  invitation: "Invitation",
};

const fmt = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

export function AuditSection({
  initial,
  filter,
  people,
  pageSize,
}: {
  initial: AuditRow[];
  filter: AuditFilterView;
  people: { id: string; name: string }[];
  pageSize: number;
}) {
  const [rows, setRows] = useState(initial);
  const [more, setMore] = useState(initial.length === pageSize);
  const [pending, start] = useTransition();
  const qs = new URLSearchParams(
    Object.entries(filter).filter((e): e is [string, string] => !!e[1]),
  ).toString();

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Audit log</h2>
          <p className="text-fg-muted text-sm">
            Every change, sign-in, export and settings change. Entries can’t be edited or deleted;
            they are removed only when they pass the retention period.
          </p>
        </div>
        <a
          href={`/api/admin/audit/export${qs ? `?${qs}` : ""}`}
          className={buttonVariants({ size: "sm" })}
          download
        >
          <Download /> Export CSV
        </a>
      </div>

      <form method="get" action="/admin" className="space-y-2">
        <input type="hidden" name="section" value="audit" />
        <div className="flex gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Search</span>
            <span className="relative block">
              <Search
                className="text-fg-subtle pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2"
                aria-hidden
              />
              <Input
                name="q"
                defaultValue={filter.q}
                placeholder="Search by person, task key (WEB-101) or action"
                className="pl-8"
              />
            </span>
          </label>
          <Button type="submit" size="sm" variant="primary" className="h-8">
            Apply
          </Button>
          {qs && (
            <a
              href="/admin?section=audit"
              className={buttonVariants({ size: "sm", variant: "ghost", className: "h-8" })}
            >
              Clear
            </a>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <Select name="actor" label="Person" value={filter.actor}>
            <option value="">Anyone</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <Select name="action" label="Action" value={filter.action}>
            {ACTIONS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </Select>
          <Select name="source" label="Source" value={filter.source}>
            <option value="">Any source</option>
            <option value="WEB">Web</option>
            <option value="API">API</option>
            <option value="AUTOMATION">Automation</option>
            <option value="SYSTEM">System</option>
          </Select>
          <label className="text-fg-muted text-xs">
            From
            <Input type="date" name="from" defaultValue={filter.from} className="mt-0.5" />
          </label>
          <label className="text-fg-muted text-xs">
            To
            <Input type="date" name="to" defaultValue={filter.to} className="mt-0.5" />
          </label>
        </div>
      </form>

      <div className="border-border overflow-x-auto rounded-md border">
        <table className="w-full min-w-[56rem] text-sm">
          <caption className="sr-only">Audit log entries, newest first</caption>
          <thead className="text-fg-subtle bg-bg-subtle text-left text-xs">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Time
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Person
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                What
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Subject
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Source
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                IP and device
              </th>
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {rows.map((r) => (
              <tr key={r.id} className="align-top">
                <td className="text-fg-muted tabular px-3 py-2 whitespace-nowrap">
                  <time dateTime={r.at}>{fmt.format(new Date(r.at))}</time>
                </td>
                <td className="px-3 py-2 whitespace-nowrap">{r.actor ?? "System"}</td>
                <td className="px-3 py-2">
                  <details>
                    <summary className="marker:text-fg-subtle cursor-pointer">{r.summary}</summary>
                    <p className="text-fg-subtle mt-1 font-mono text-xs">{r.action}</p>
                    {r.changes != null && (
                      <pre className="bg-bg-subtle mt-1 max-w-md overflow-auto rounded p-2 text-xs whitespace-pre-wrap">
                        {JSON.stringify(r.changes, null, 2)}
                      </pre>
                    )}
                  </details>
                </td>
                <td className="text-fg-muted px-3 py-2">
                  {r.entityType === "task" && r.subject ? (
                    <a className="hover:text-fg underline" href={`/tasks/${r.entityId}`}>
                      {r.subject}
                    </a>
                  ) : (
                    (r.subject ?? SUBJECT[r.entityType] ?? r.entityType)
                  )}
                </td>
                <td className="text-fg-muted px-3 py-2">{r.source.toLowerCase()}</td>
                <td
                  className="text-fg-subtle max-w-56 truncate px-3 py-2 text-xs"
                  title={r.userAgent ?? ""}
                >
                  {r.ip ?? "—"}
                  {r.userAgent ? ` · ${r.userAgent}` : ""}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="text-fg-muted px-3 py-8 text-center">
                  No entries match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {more && (
        <Button
          size="sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const next = await moreAuditAction(filter, rows.at(-1)!.id);
              setRows((r) => [...r, ...next]);
              setMore(next.length === 100);
            })
          }
        >
          {pending ? "Loading…" : "Load older entries"}
        </Button>
      )}
    </div>
  );
}

function Select({
  name,
  label,
  value,
  children,
}: {
  name: string;
  label: string;
  value?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="text-fg-muted text-xs">
      {label}
      <select
        name={name}
        defaultValue={value ?? ""}
        className="border-border bg-bg text-fg mt-0.5 block h-8 w-full rounded-md border px-2 text-sm"
      >
        {children}
      </select>
    </label>
  );
}
