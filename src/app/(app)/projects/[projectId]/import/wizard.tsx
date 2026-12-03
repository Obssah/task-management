"use client";

/**
 * Import wizard (SPEC.md §10): pick a file, check how its columns, statuses and people map to
 * this workspace, see the first rows as they will be created, then import. The file is read in
 * the browser; only the resulting rows are sent, and the server checks each value again.
 */
import { CheckCircle2, FileUp, Loader2, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import {
  FIELDS,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  parseCsv,
  parseDue,
  parsePriority,
  rowsFromTable,
  rowsFromTrello,
  suggestMapping,
  type Field,
  type ImportSourceName,
  type Mapping,
  type SourceRow,
} from "@/lib/domain/imports";
import { cn } from "@/lib/utils";
import { startImportAction } from "./actions";

type Status = { id: string; name: string; category: string };
type Person = { id: string; name: string; email: string };
type Job = {
  id: string;
  fileName: string;
  source: string;
  state: string;
  created: number;
  failed: number;
  errors: { row: number; error: string }[];
  createdAt: string;
};

const FIELD_LABEL: Record<Field, string> = {
  title: "Title",
  description: "Description",
  status: "Status",
  priority: "Priority",
  due: "Due date",
  assignees: "Assignees",
  labels: "Labels",
};
const SOURCE_LABEL: Record<ImportSourceName, string> = {
  CSV: "CSV",
  NOTION: "Notion (CSV export)",
  TRELLO: "Trello (JSON export)",
};
const sel = "h-8 w-full rounded-md border border-border-strong bg-bg-elevated px-2 text-sm text-fg";
const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
/** Server actions accept about 1 MB; leave room for the envelope. */
const MAX_PAYLOAD = 900_000;

interface Loaded {
  fileName: string;
  source: ImportSourceName;
  header: string[] | null;
  table: string[][] | null;
  trello: SourceRow[] | null;
}

export function ImportWizard({
  projectId,
  statuses,
  people,
  jobs,
}: {
  projectId: string;
  statuses: Status[];
  people: Person[];
  jobs: Job[];
}) {
  const router = useRouter();
  const [file, setFile] = useState<Loaded | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [statusMap, setStatusMap] = useState<Record<string, string>>({});
  const [peopleMap, setPeopleMap] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [dragging, setDragging] = useState(false);

  // While an import runs, refresh its progress.
  const running = jobs.some((j) => j.state === "QUEUED" || j.state === "RUNNING");
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => router.refresh(), 2500);
    return () => clearInterval(t);
  }, [running, router]);

  const defaultStatus =
    statuses.find((s) => s.category === "NOT_STARTED")?.id ?? statuses[0]?.id ?? "";

  const source: SourceRow[] = useMemo(() => {
    if (!file) return [];
    if (file.trello) return file.trello;
    return file.table ? rowsFromTable(file.table, mapping) : [];
  }, [file, mapping]);

  // Suggestions for every distinct status and person, by name or email.
  const statusValues = useMemo(
    () => [...new Set(source.map((r) => r.status).filter(Boolean))].slice(0, 50),
    [source],
  );
  const personValues = useMemo(
    () => [...new Set(source.flatMap((r) => r.assignees))].slice(0, 100),
    [source],
  );
  const statusFor = (v: string) =>
    statusMap[v] ??
    statuses.find((s) => s.name.toLowerCase() === v.toLowerCase())?.id ??
    (/^(done|complete|completed|closed)$/i.test(v)
      ? statuses.find((s) => s.category === "DONE")?.id
      : undefined) ??
    defaultStatus;
  const personFor = (v: string) =>
    peopleMap[v] ??
    people.find(
      (p) => p.email.toLowerCase() === v.toLowerCase() || p.name.toLowerCase() === v.toLowerCase(),
    )?.id ??
    "";

  const resolved = useMemo(
    () =>
      source
        .filter((r) => r.title)
        .map((r) => ({
          title: r.title,
          description: r.description,
          statusId: r.status ? statusFor(r.status) : defaultStatus,
          priority: parsePriority(r.priority),
          due: parseDue(r.due),
          assigneeIds: [...new Set(r.assignees.map(personFor).filter(Boolean))],
          labels: r.labels,
        })),
    // statusFor/personFor read the maps listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, statusMap, peopleMap, statuses, people],
  );

  const warnings = useMemo(() => {
    const w: string[] = [];
    const noTitle = source.length - resolved.length;
    if (noTitle)
      w.push(`${noTitle} ${noTitle === 1 ? "row has" : "rows have"} no title and will be skipped.`);
    const badDue = source.filter((r) => r.title && r.due && !parseDue(r.due)).length;
    if (badDue)
      w.push(
        `${badDue} due ${badDue === 1 ? "date isn’t" : "dates aren’t"} in a format we can read safely (use 2026-12-31); ${badDue === 1 ? "it" : "they"} will be left empty.`,
      );
    const badPriority = source.filter(
      (r) => r.title && r.priority && !parsePriority(r.priority),
    ).length;
    if (badPriority)
      w.push(`${badPriority} priorities aren’t recognised and will be left as Medium.`);
    const unmatched = personValues.filter((v) => !personFor(v)).length;
    if (unmatched)
      w.push(
        `${unmatched} ${unmatched === 1 ? "person isn’t" : "people aren’t"} a member of this workspace; those tasks stay unassigned unless you pick someone.`,
      );
    if (resolved.length > MAX_IMPORT_ROWS)
      w.push(`Only ${MAX_IMPORT_ROWS} rows can be imported at once. Split the file.`);
    return w;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, resolved, personValues, peopleMap]);

  const load = async (f: File) => {
    setError(null);
    if (f.size > MAX_IMPORT_BYTES) return setError("That file is larger than 5 MB.");
    const text = await f.text();
    setStatusMap({});
    setPeopleMap({});
    if (/\.json$/i.test(f.name) || text.trimStart().startsWith("{")) {
      let rows: SourceRow[] | null = null;
      try {
        rows = rowsFromTrello(JSON.parse(text));
      } catch {
        rows = null;
      }
      if (!rows) return setError("This isn’t a Trello board export. Use Export as JSON in Trello.");
      setFile({ fileName: f.name, source: "TRELLO", header: null, table: null, trello: rows });
      return;
    }
    const table = parseCsv(text);
    if (table.length < 2) return setError("The file needs a header row and at least one task.");
    const header = table[0]!;
    // Notion's export has a "Name" title column, often with "Tags" and "Assign".
    const notion =
      header[0]?.trim() === "Name" &&
      header.some((h) => /^(Tags|Assign|Assignee|Status|Date|Due)$/i.test(h.trim()));
    setFile({ fileName: f.name, source: notion ? "NOTION" : "CSV", header, table, trello: null });
    setMapping(suggestMapping(header));
  };

  const submit = () =>
    start(async () => {
      setError(null);
      if (JSON.stringify(resolved).length > MAX_PAYLOAD)
        return setError(
          "This file has too much text to import at once. Split it into smaller files.",
        );
      const r = await startImportAction({
        projectId,
        fileName: file!.fileName,
        source: file!.source,
        rows: resolved,
      });
      if (!r.ok) return setError(r.error);
      toast(`Importing ${r.count} tasks. We’ll let you know when it’s done.`);
      setFile(null);
      router.refresh();
    });

  const statusName = (id: string | null) => statuses.find((s) => s.id === id)?.name ?? "";
  const personName = (id: string) => people.find((p) => p.id === id)?.name ?? "";

  return (
    <div className="space-y-10">
      {!file ? (
        <section aria-labelledby="pick-h" className="space-y-3">
          <h2 id="pick-h" className="text-base font-semibold">
            Choose a file
          </h2>
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const f = e.dataTransfer.files[0];
              if (f) void load(f);
            }}
            className={cn(
              "border-border-strong hover:bg-bg-hover flex cursor-pointer flex-col items-center gap-2 rounded-md border border-dashed px-4 py-10 text-center text-sm",
              dragging && "border-accent bg-accent-subtle",
            )}
          >
            <FileUp className="text-fg-subtle size-6" aria-hidden />
            <span className="font-medium">Drop a file here, or choose one</span>
            <span className="text-fg-muted text-xs">
              CSV (from a spreadsheet or Notion) or a Trello board’s JSON export · up to 5 MB and{" "}
              {MAX_IMPORT_ROWS.toLocaleString()} tasks
            </span>
            <input
              type="file"
              accept=".csv,.json,text/csv,application/json"
              className="sr-only"
              onChange={(e) => {
                const f = e.currentTarget.files?.[0];
                if (f) void load(f);
                e.currentTarget.value = "";
              }}
            />
          </label>
          {error && (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          )}
        </section>
      ) : (
        <>
          <section aria-labelledby="file-h" className="space-y-1">
            <h2 id="file-h" className="text-base font-semibold">
              {file.fileName}
            </h2>
            <p className="text-fg-muted text-sm">
              {SOURCE_LABEL[file.source]} · {resolved.length.toLocaleString()}{" "}
              {resolved.length === 1 ? "task" : "tasks"} ·{" "}
              <button
                type="button"
                className="text-accent-text underline underline-offset-2"
                onClick={() => setFile(null)}
              >
                Choose another file
              </button>
            </p>
          </section>

          {file.header && (
            <section aria-labelledby="map-h" className="space-y-3">
              <div>
                <h2 id="map-h" className="text-base font-semibold">
                  Columns
                </h2>
                <p className="text-fg-muted text-sm">
                  Which column holds what. We guessed from the headings.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {FIELDS.map((f) => (
                  <label key={f} className="grid gap-1 text-sm">
                    <span className="font-medium">
                      {FIELD_LABEL[f]}
                      {f === "title" && <span className="text-danger"> *</span>}
                    </span>
                    <select
                      className={sel}
                      value={mapping[f] ?? ""}
                      onChange={(e) => {
                        const v = e.currentTarget.value;
                        setMapping((m) => ({ ...m, [f]: v === "" ? null : Number(v) }));
                      }}
                    >
                      <option value="">— Don’t import —</option>
                      {file.header!.map((h, i) => (
                        <option key={i} value={i}>
                          {h || `Column ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </section>
          )}

          {statusValues.length > 0 && (
            <section aria-labelledby="st-h" className="space-y-3">
              <div>
                <h2 id="st-h" className="text-base font-semibold">
                  Statuses
                </h2>
                <p className="text-fg-muted text-sm">
                  Where each status in the file goes in this workspace. Tasks start in a not-started
                  or active status and move on only where your workflow allows it.
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {statusValues.map((v) => (
                  <label key={v} className="grid grid-cols-[1fr_1fr] items-center gap-2 text-sm">
                    <span className="truncate" title={v}>
                      {v}
                    </span>
                    <select
                      className={sel}
                      aria-label={`Status for “${v}”`}
                      value={statusFor(v)}
                      onChange={(e) => {
                        const id = e.currentTarget.value;
                        setStatusMap((m) => ({ ...m, [v]: id }));
                      }}
                    >
                      {statuses.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </section>
          )}

          {personValues.length > 0 && (
            <section aria-labelledby="pp-h" className="space-y-3">
              <div>
                <h2 id="pp-h" className="text-base font-semibold">
                  People
                </h2>
                <p className="text-fg-muted text-sm">
                  Matched by email or name to members of this workspace.
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {personValues.map((v) => (
                  <label key={v} className="grid grid-cols-[1fr_1fr] items-center gap-2 text-sm">
                    <span className="truncate" title={v}>
                      {v}
                    </span>
                    <select
                      className={sel}
                      aria-label={`Person for “${v}”`}
                      value={personFor(v)}
                      onChange={(e) => {
                        const id = e.currentTarget.value;
                        setPeopleMap((m) => ({ ...m, [v]: id }));
                      }}
                    >
                      <option value="">Leave unassigned</option>
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </section>
          )}

          <section aria-labelledby="pv-h" className="space-y-3">
            <h2 id="pv-h" className="text-base font-semibold">
              Preview
            </h2>
            {warnings.length > 0 && (
              <ul className="border-warning/40 bg-warning-subtle space-y-1 rounded-md border px-3 py-2 text-sm">
                {warnings.map((w) => (
                  <li key={w} className="flex gap-2">
                    <TriangleAlert className="text-warning mt-0.5 size-4 shrink-0" aria-hidden />
                    {w}
                  </li>
                ))}
              </ul>
            )}
            <div className="border-border overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <caption className="sr-only">First tasks as they will be created</caption>
                <thead className="text-fg-muted text-left text-xs">
                  <tr className="border-border border-b">
                    {["Title", "Status", "Priority", "Due", "Assignees", "Labels"].map((h) => (
                      <th key={h} scope="col" className="px-3 py-2 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {resolved.slice(0, 5).map((r, i) => (
                    <tr key={i}>
                      <td className="max-w-64 truncate px-3 py-2">{r.title}</td>
                      <td className="px-3 py-2">{statusName(r.statusId)}</td>
                      <td className="px-3 py-2">
                        {r.priority
                          ? r.priority.charAt(0) + r.priority.slice(1).toLowerCase()
                          : "Medium"}
                      </td>
                      <td className="tabular px-3 py-2">{r.due ?? "—"}</td>
                      <td className="px-3 py-2">
                        {r.assigneeIds.map(personName).join(", ") || "—"}
                      </td>
                      <td className="px-3 py-2">{r.labels.join(", ") || "—"}</td>
                    </tr>
                  ))}
                  {resolved.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-fg-muted px-3 py-6 text-center">
                        No tasks yet. Pick the column that holds the titles.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {resolved.length > 5 && (
              <p className="text-fg-subtle text-xs">
                and {(resolved.length - 5).toLocaleString()} more
              </p>
            )}
            {error && (
              <p role="alert" className="text-danger text-sm">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="text-fg-subtle mr-auto text-xs">
                Tasks are created as you. People aren’t notified about each one.
              </span>
              <Button variant="ghost" onClick={() => setFile(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={pending || resolved.length === 0 || resolved.length > MAX_IMPORT_ROWS}
                onClick={submit}
              >
                {pending
                  ? "Starting…"
                  : `Import ${resolved.length.toLocaleString()} ${resolved.length === 1 ? "task" : "tasks"}`}
              </Button>
            </div>
          </section>
        </>
      )}

      {jobs.length > 0 && (
        <section aria-labelledby="jobs-h" className="space-y-3">
          <h2 id="jobs-h" className="text-base font-semibold">
            Your recent imports
          </h2>
          <ul className="divide-border border-border divide-y rounded-md border" aria-live="polite">
            {jobs.map((j) => (
              <li key={j.id} className="space-y-1 px-3 py-2.5 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  {j.state === "DONE" ? (
                    <CheckCircle2 className="text-success size-4" aria-hidden />
                  ) : j.state === "FAILED" ? (
                    <TriangleAlert className="text-danger size-4" aria-hidden />
                  ) : (
                    <Loader2 className="text-fg-subtle size-4 animate-spin" aria-hidden />
                  )}
                  <span className="font-medium">{j.fileName}</span>
                  <span className="text-fg-subtle text-xs">
                    {when.format(new Date(j.createdAt))}
                  </span>
                  <span className="text-fg-muted ml-auto text-xs">
                    {j.state === "QUEUED"
                      ? "Waiting to start"
                      : j.state === "RUNNING"
                        ? `${j.created + j.failed} done so far`
                        : `${j.created} added${j.failed ? `, ${j.failed} skipped` : ""}`}
                  </span>
                </p>
                {j.errors.length > 0 && (
                  <details className="text-xs">
                    <summary className="text-fg-muted hover:text-fg cursor-pointer">
                      Notes on some rows
                    </summary>
                    <ul className="mt-1 space-y-0.5">
                      {j.errors.map((e) => (
                        <li key={e.row}>
                          Row {e.row}: {e.error}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
