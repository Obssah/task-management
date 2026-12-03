"use client";

/**
 * A task's History (SPEC.md §6.3) and, for those allowed, its activity signals (§6.1).
 * Loaded only when someone opens it, so it adds nothing to the task's first paint (§12).
 */
import { AlertTriangle, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "@/lib/toast";
import { restoreDescriptionAction } from "@/app/actions/activity";
import { TASK_EVENT } from "@/components/app/live";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { STALE_LABEL, type HistoryType } from "@/lib/domain/activity";
import { cn } from "@/lib/utils";
import type { TaskActivityView } from "@/server/activity";
import type { DescriptionVersion, HistoryRow } from "@/server/history";

const TYPES: { id: HistoryType; label: string }[] = [
  { id: "all", label: "All" },
  { id: "changes", label: "Changes" },
  { id: "status", label: "Status" },
  { id: "comments", label: "Comments" },
  { id: "time", label: "Time" },
  { id: "approvals", label: "Approvals" },
];

const when = (iso: string) =>
  new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));

const SOURCE: Record<string, string> = {
  API: "via API",
  AUTOMATION: "by automation",
  SYSTEM: "automatically",
};

export function TaskHistory({
  taskId,
  version,
  canEdit,
}: {
  taskId: string;
  version: number;
  canEdit: boolean;
}) {
  const [type, setType] = useState<HistoryType>("all");
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [activity, setActivity] = useState<TaskActivityView | null>(null);
  const [tick, setTick] = useState(0);

  const fetchPage = useCallback(
    async (before?: string) => {
      const q = new URLSearchParams({ type, ...(before ? { before } : {}) });
      const r = await fetch(`/api/tasks/${taskId}/history?${q}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      return r.ok ? ((await r.json()) as { rows: HistoryRow[]; more: boolean }) : null;
    },
    [taskId, type],
  );

  useEffect(() => {
    let live = true;
    void fetchPage().then((p) => {
      if (!live || !p) return;
      setRows(p.rows);
      setMore(p.more);
    });
    // Signals are only for Admins, managers and reporting managers; others get a 404.
    void fetch(`/api/tasks/${taskId}/activity`, { cache: "no-store", credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<TaskActivityView>) : null))
      .then((a) => live && setActivity(a))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [fetchPage, taskId, version, tick]);

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ entityId?: string }>).detail;
      if (d?.entityId === taskId) setTick((n) => n + 1);
    };
    window.addEventListener(TASK_EVENT, on);
    return () => window.removeEventListener(TASK_EVENT, on);
  }, [taskId]);

  return (
    <div className="space-y-4">
      {activity && <ActivityCard a={activity} />}

      <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
        {TYPES.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={type === t.id}
            onClick={() => {
              setRows(null);
              setType(t.id);
            }}
            className={cn(
              "text-fg-muted hover:bg-bg-hover h-7 rounded-md px-2 text-xs",
              type === t.id && "bg-bg-hover text-fg font-medium",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {!rows ? (
        <div className="min-h-16" aria-busy="true" />
      ) : rows.length === 0 ? (
        <p className="text-fg-subtle text-sm">
          {type === "all" ? "No recorded changes yet." : "Nothing of this kind yet."}
        </p>
      ) : (
        <ol className="border-border space-y-2.5 border-l pl-4 text-sm" aria-label="History">
          {rows.map((r) => (
            <li key={r.id} className="relative">
              <span
                className="bg-border-strong absolute top-1.5 -left-[1.29rem] size-2 rounded-full"
                aria-hidden
              />
              <p>
                <span className="font-medium">{r.actor ?? "System"}</span>{" "}
                <span className="text-fg-muted">{lower(r.text)}</span>
              </p>
              <p className="text-fg-subtle text-xs">
                <time dateTime={r.at}>{when(r.at)}</time>
                {SOURCE[r.source] ? ` · ${SOURCE[r.source]}` : ""}
                {r.ip ? ` · ${r.ip}` : ""}
                {r.device ? (
                  <span className="hidden sm:inline" title={r.device}>
                    {" "}
                    · {device(r.device)}
                  </span>
                ) : null}
              </p>
            </li>
          ))}
        </ol>
      )}
      {more && rows && (
        <Button
          size="sm"
          variant="ghost"
          onClick={async () => {
            const p = await fetchPage(rows.at(-1)!.at);
            if (!p) return;
            setRows([...rows, ...p.rows]);
            setMore(p.more);
          }}
        >
          Show older
        </Button>
      )}

      <DescriptionVersions taskId={taskId} version={version} canEdit={canEdit} />
    </div>
  );
}

/** "Changed title" reads better after a name as "changed title". */
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function device(ua: string) {
  const b = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${b} on ${os}` : b;
}

function ActivityCard({ a }: { a: TaskActivityView }) {
  return (
    <section
      aria-label="Activity"
      className="border-border bg-bg-subtle space-y-2 rounded-md border p-3 text-sm"
    >
      {a.stale.length > 0 && (
        <ul className="text-warning space-y-0.5">
          {a.stale.map((f) => (
            <li key={f.kind} className="flex items-center gap-1.5">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
              {STALE_LABEL[f.kind](f.days)}
            </li>
          ))}
        </ul>
      )}
      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1">
        <dt className="text-fg-subtle">Last update</dt>
        <dd>
          {a.lastUpdate ? (
            <>
              {when(a.lastUpdate.at)} · {a.lastUpdate.by ?? "System"}:{" "}
              <span className="text-fg-muted">{lower(a.lastUpdate.what)}</span>
            </>
          ) : (
            "—"
          )}
        </dd>
        <dt className="text-fg-subtle">Last time logged</dt>
        <dd>{a.lastTimeAt ? when(a.lastTimeAt) : "—"}</dd>
        {a.assignees?.map((p) => (
          <div key={p.id} className="contents">
            <dt className="text-fg-subtle">{p.name} last opened</dt>
            <dd>{p.lastOpenedAt ? when(p.lastOpenedAt) : "Not yet"}</dd>
          </div>
        ))}
        {a.latestComment && (
          <>
            <dt className="text-fg-subtle">Latest comment seen by</dt>
            <dd>{a.latestComment.seenBy.join(", ") || "Nobody yet"}</dd>
          </>
        )}
        {a.seenBy && a.seenBy.length > 0 && (
          <>
            <dt className="text-fg-subtle">Seen by</dt>
            <dd className="text-fg-muted">
              {a.seenBy
                .slice(0, 8)
                .map((s) => s.name)
                .join(", ")}
              {a.seenBy.length > 8 ? ` and ${a.seenBy.length - 8} more` : ""}
            </dd>
          </>
        )}
      </dl>
    </section>
  );
}

function DescriptionVersions({
  taskId,
  version,
  canEdit,
}: {
  taskId: string;
  version: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<DescriptionVersion[] | null>(null);
  const [preview, setPreview] = useState<DescriptionVersion | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void fetch(`/api/tasks/${taskId}/description-history`, {
      cache: "no-store",
      credentials: "same-origin",
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ versions: DescriptionVersion[] }>) : null))
      .then((d) => live && d && setList(d.versions));
    return () => {
      live = false;
    };
  }, [open, taskId, version]);

  return (
    <div>
      <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? "Hide description versions" : "Description versions"}
      </Button>
      {open &&
        (!list ? (
          <div className="min-h-10" aria-busy="true" />
        ) : list.length === 0 ? (
          <p className="text-fg-subtle px-2 text-sm">No earlier versions.</p>
        ) : (
          <ul className="divide-border mt-1 divide-y text-sm">
            {list.map((v) => (
              <li key={v.id} className="flex items-center gap-2 py-1.5">
                <span className="w-32 shrink-0 text-xs">
                  <time dateTime={v.at}>{when(v.at)}</time>
                  <span className="text-fg-subtle block truncate">{v.author ?? "Earlier"}</span>
                </span>
                <span className="text-fg-muted min-w-0 flex-1 truncate">{v.text || "(empty)"}</span>
                {v.current ? (
                  <span className="text-fg-subtle text-xs">Current</span>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setPreview(v)}>
                    View
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ))}
      <Modal
        open={!!preview}
        onOpenChange={(o) => !o && setPreview(null)}
        title="Earlier description"
        description={preview ? `Saved ${when(preview.at)} by ${preview.author ?? "someone"}.` : ""}
      >
        <p className="border-border bg-bg-subtle max-h-72 overflow-auto rounded-md border p-3 text-sm whitespace-pre-wrap">
          {preview?.text || "(empty)"}
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={() => setPreview(null)}>Close</Button>
          {canEdit && (
            <Button
              variant="primary"
              onClick={async () => {
                if (!preview) return;
                const r = await restoreDescriptionAction(taskId, preview.id, version);
                if (!r.ok) return void toast.error(r.error);
                toast("Description restored. The replaced text is kept as a version.");
                setPreview(null);
                setOpen(false);
                router.refresh();
              }}
            >
              <RotateCcw /> Restore this version
            </Button>
          )}
        </div>
      </Modal>
    </div>
  );
}
