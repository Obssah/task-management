"use client";

import * as D from "@radix-ui/react-dialog";
import { CornerDownLeft, FileText, Folder, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { searchTasksAction, type SearchHit } from "@/app/actions/search";
import { Kbd } from "@/components/ui/misc";
import { StatusIcon } from "@/components/ui/status";
import type { StatusCategory } from "@/lib/domain/workflow";
import type { NavWorkspace } from "@/lib/types";
import { cn } from "@/lib/utils";
import { SHORTCUTS_EVENT } from "@/lib/shortcuts";

interface Item {
  id: string;
  group: "Tasks" | "Projects" | "Go to";
  label: string;
  hint?: string;
  href: string;
  icon: React.ReactNode;
}

const PAGES: [string, string][] = [
  ["My Tasks", "/my-tasks"],
  ["Inbox", "/inbox"],
  ["Needs attention", "/attention"],
  ["Timesheet", "/timesheet"],
  ["Dashboard", "/dashboard"],
  ["Notification settings", "/settings/notifications"],
  ["Security settings", "/settings/security"],
  ["My data", "/settings/my-data"],
  ["Developer settings and API tokens", "/settings/developer"],
  ["API documentation", "/developers"],
  ["Admin settings", "/admin"],
  ["Component gallery", "/gallery"],
  ["Keyboard shortcuts", "#shortcuts"],
];

/**
 * Cmd/Ctrl+K palette (SPEC.md §3.3). In-memory filtering here; in phase 2 the task results
 * come from permission-filtered full-text search, still within the 300 ms budget (§12).
 */
export function CommandPalette({
  open,
  onOpenChange,
  workspaces,
  attendance = false,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  workspaces: NavWorkspace[];
  attendance?: boolean;
}) {
  const router = useRouter();
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  // Server search, debounced; stale responses are ignored.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const t = setTimeout(() => {
      void searchTasksAction(q)
        .then((r) => !cancelled && setHits(r))
        .catch(() => !cancelled && setHits([]));
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, open]);

  const items = useMemo<Item[]>(() => {
    const needle = q.trim().toLowerCase();
    const match = (s: string) => !needle || s.toLowerCase().includes(needle);
    const taskItems: Item[] = hits.slice(0, needle ? 8 : 5).map((t) => ({
      id: t.id,
      group: "Tasks",
      label: t.title,
      hint: t.key,
      href: `/tasks/${t.id}`,
      icon: <StatusIcon status={t.status} category={t.statusCategory as StatusCategory} />,
    }));
    const projectItems: Item[] = workspaces
      .flatMap((w) => w.projects.map((p) => ({ ...p, ws: w.name })))
      .filter((p) => match(`${p.name} ${p.ws}`))
      .map((p) => ({
        id: p.id,
        group: "Projects",
        label: p.name,
        hint: p.ws,
        href: `/projects/${p.id}`,
        icon: <Folder className="text-fg-subtle size-4" />,
      }));
    const pageItems: Item[] = [
      ...PAGES,
      ...(attendance ? ([["Attendance", "/attendance"]] as [string, string][]) : []),
    ]
      .filter(([l]) => match(l))
      .map(([label, href]) => ({
        id: href,
        group: "Go to",
        label,
        href,
        icon: <FileText className="text-fg-subtle size-4" />,
      }));
    return [...taskItems, ...projectItems, ...pageItems];
  }, [q, hits, workspaces, attendance]);

  const go = (item: Item | undefined) => {
    if (!item) return;
    onOpenChange(false);
    if (item.href === "#shortcuts") window.dispatchEvent(new Event(SHORTCUTS_EVENT));
    else router.push(item.href);
  };

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  let index = -1;
  return (
    <D.Root
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setQ("");
          setActive(0);
        }
      }}
    >
      <D.Portal>
        <D.Overlay className="bg-fg/20 fixed inset-0 z-50" />
        <D.Content
          aria-describedby={undefined}
          className="border-border bg-bg-elevated shadow-float fixed top-[12vh] left-1/2 z-50 w-[calc(100vw-32px)] max-w-xl -translate-x-1/2 overflow-hidden rounded-md border"
        >
          <D.Title className="sr-only">Search and go to</D.Title>
          <div className="border-border flex items-center gap-2 border-b px-3">
            <Search className="text-fg-subtle size-4" aria-hidden />
            <input
              autoFocus
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((a) => Math.min(a + 1, items.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((a) => Math.max(a - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  go(items[active]);
                }
              }}
              placeholder="Search tasks, projects, pages"
              aria-label="Search tasks, projects, pages"
              role="combobox"
              aria-expanded="true"
              aria-controls="palette-list"
              aria-activedescendant={
                items[active] ? `palette-${items[active]!.group}-${items[active]!.id}` : undefined
              }
              className="placeholder:text-fg-subtle h-12 flex-1 bg-transparent text-base outline-none"
            />
            <Kbd>Esc</Kbd>
          </div>
          <div
            ref={listRef}
            id="palette-list"
            role="listbox"
            aria-label="Results"
            className="max-h-[50vh] overflow-y-auto p-1"
          >
            {items.length === 0 && (
              <p className="text-fg-muted px-3 py-6 text-center text-sm">No results for “{q}”.</p>
            )}
            {(["Tasks", "Projects", "Go to"] as const).map((group) => {
              const groupItems = items.filter((i) => i.group === group);
              if (groupItems.length === 0) return null;
              return (
                <div key={group} role="group" aria-label={group}>
                  <p className="text-fg-subtle px-2 pt-2 pb-1 text-xs font-medium">{group}</p>
                  {groupItems.map((item) => {
                    index += 1;
                    const i = index;
                    return (
                      <div
                        key={item.id}
                        id={`palette-${item.group}-${item.id}`}
                        data-index={i}
                        role="option"
                        aria-selected={i === active}
                        onMouseMove={() => setActive(i)}
                        onClick={() => go(item)}
                        className={cn(
                          "flex h-9 cursor-default items-center gap-2 rounded px-2 text-sm",
                          i === active && "bg-bg-hover",
                        )}
                      >
                        {item.icon}
                        {item.hint && item.group === "Tasks" && (
                          <span className="text-fg-subtle tabular text-xs">{item.hint}</span>
                        )}
                        <span className="flex-1 truncate">{item.label}</span>
                        {item.hint && item.group !== "Tasks" && (
                          <span className="text-fg-subtle text-xs">{item.hint}</span>
                        )}
                        {i === active && (
                          <CornerDownLeft className="text-fg-subtle size-3.5" aria-hidden />
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          <div className="border-border text-fg-subtle flex items-center gap-3 border-t px-3 py-2 text-xs">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> to move
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> to open
            </span>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
