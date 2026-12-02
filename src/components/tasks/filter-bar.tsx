"use client";

import { Filter, Search, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Person, StatusOption } from "@/lib/types";

const PRIORITIES = [
  ["URGENT", "Urgent"],
  ["HIGH", "High"],
  ["MEDIUM", "Medium"],
  ["LOW", "Low"],
] as const;
const SORTS = [
  ["number", "Number"],
  ["due", "Due date"],
  ["priority", "Priority"],
  ["updated", "Recently updated"],
  ["title", "Title"],
] as const;

/** Filters live in the URL, so a filtered view can be shared or saved (§3.3). */
export function FilterBar({
  statuses,
  members,
  labels,
}: {
  statuses: StatusOption[];
  members: Person[];
  labels: string[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(params.get("q") ?? "");
  const list = (k: string) => params.getAll(k);
  const set = (mutateFn: (p: URLSearchParams) => void) => {
    const p = new URLSearchParams(params.toString());
    mutateFn(p);
    p.delete("task");
    router.replace(`${pathname}${p.size ? `?${p}` : ""}`, { scroll: false });
  };
  const active =
    ["status", "priority", "assignee", "label"].reduce((n, k) => n + list(k).length, 0) +
    (params.get("closed") ? 1 : 0) +
    (params.get("archived") ? 1 : 0);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          set((p) => (q.trim() ? p.set("q", q.trim()) : p.delete("q")));
        }}
        className="relative"
      >
        <Search
          className="text-fg-subtle pointer-events-none absolute top-1.5 left-2 size-4"
          aria-hidden
        />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Filter by text"
          aria-label="Filter by text"
          className="h-7 w-44 pl-7"
        />
      </form>
      <Button
        size="sm"
        variant={active ? "secondary" : "ghost"}
        onClick={() => setOpen(true)}
        aria-label={`Filters${active ? `, ${active} active` : ""}`}
      >
        <Filter /> Filters{active ? ` · ${active}` : ""}
      </Button>
      <label className="text-fg-muted flex items-center gap-1 text-sm">
        Sort
        <select
          value={params.get("sort") ?? "number"}
          onChange={(e) =>
            set((p) =>
              e.target.value === "number" ? p.delete("sort") : p.set("sort", e.target.value),
            )
          }
          className="border-border-strong bg-bg-elevated text-fg h-7 rounded-md border px-1.5 text-sm"
        >
          {SORTS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      {(active > 0 || params.get("q")) && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setQ("");
            set((p) =>
              ["q", "status", "priority", "assignee", "label", "closed", "archived"].forEach((k) =>
                p.delete(k),
              ),
            );
          }}
        >
          <X /> Clear
        </Button>
      )}

      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Filters"
        description="Applied instantly. They’re part of the address, so you can share or save this view."
      >
        <div className="grid max-h-[60vh] gap-4 overflow-y-auto">
          <Group title="Status">
            {statuses.map((s) => (
              <Check
                key={s.id}
                label={s.name}
                on={list("status").includes(s.name)}
                toggle={() => set((p) => toggle(p, "status", s.name))}
              />
            ))}
          </Group>
          <Group title="Priority">
            {PRIORITIES.map(([v, l]) => (
              <Check
                key={v}
                label={l}
                on={list("priority").includes(v)}
                toggle={() => set((p) => toggle(p, "priority", v))}
              />
            ))}
          </Group>
          <Group title="Assignee">
            <Check
              label="Unassigned"
              on={list("assignee").includes("none")}
              toggle={() => set((p) => toggle(p, "assignee", "none"))}
            />
            {members.map((m) => (
              <Check
                key={m.id}
                label={m.name}
                on={list("assignee").includes(m.id)}
                toggle={() => set((p) => toggle(p, "assignee", m.id))}
              />
            ))}
          </Group>
          {labels.length > 0 && (
            <Group title="Label">
              {labels.map((l) => (
                <Check
                  key={l}
                  label={l}
                  on={list("label").includes(l)}
                  toggle={() => set((p) => toggle(p, "label", l))}
                />
              ))}
            </Group>
          )}
          <Group title="Also show">
            <Check
              label="Done and cancelled"
              on={params.get("closed") === "1"}
              toggle={() =>
                set((p) => (p.get("closed") ? p.delete("closed") : p.set("closed", "1")))
              }
            />
            <Check
              label="Archived"
              on={params.get("archived") === "1"}
              toggle={() =>
                set((p) => (p.get("archived") ? p.delete("archived") : p.set("archived", "1")))
              }
            />
          </Group>
        </div>
        <div className="mt-4 flex justify-end">
          <Button variant="primary" onClick={() => setOpen(false)}>
            Done
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function toggle(p: URLSearchParams, key: string, value: string) {
  const values = p.getAll(key);
  p.delete(key);
  for (const v of values.includes(value) ? values.filter((x) => x !== value) : [...values, value])
    p.append(key, v);
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">{title}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">{children}</div>
    </fieldset>
  );
}

function Check({ label, on, toggle: t }: { label: string; on: boolean; toggle: () => void }) {
  return (
    <label className="flex items-center gap-1.5 text-sm">
      {/* Uncontrolled so it flips at once; the URL (and results) follow. */}
      <input type="checkbox" defaultChecked={on} onChange={t} /> {label}
    </label>
  );
}
