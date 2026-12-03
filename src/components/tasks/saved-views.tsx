"use client";

import { Bookmark, Share2, Trash2 } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "@/lib/toast";
import { deleteViewAction, saveViewAction } from "@/app/actions/tasks";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export interface SavedViewItem {
  id: string;
  name: string;
  query: string;
  shared: boolean;
  mine: boolean;
}

/** Saved views (§3.3). A shared view stores filters only; each viewer still sees only what they may. */
export function SavedViews({ views, projectId }: { views: SavedViewItem[]; projectId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const query = (() => {
    const p = new URLSearchParams(params.toString());
    p.delete("task");
    return p.toString();
  })();
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        <Bookmark /> Views{views.length ? ` · ${views.length}` : ""}
      </Button>
      <Modal open={open} onOpenChange={setOpen} title="Saved views">
        <ul className="divide-border border-border mb-4 divide-y rounded-md border">
          {views.length === 0 && (
            <li className="text-fg-muted px-3 py-3 text-sm">
              No saved views yet. Set filters and save them here.
            </li>
          )}
          {views.map((v) => (
            <li key={v.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <Link
                href={`${pathname}${v.query ? `?${v.query}` : ""}`}
                onClick={() => setOpen(false)}
                className="flex-1 truncate hover:underline"
              >
                {v.name}
              </Link>
              {v.shared && (
                <Share2 className="text-fg-subtle size-3.5" aria-label="Shared with the project" />
              )}
              {v.mine && (
                <button
                  type="button"
                  aria-label={`Delete view ${v.name}`}
                  onClick={async () => {
                    const r = await deleteViewAction(v.id);
                    if (r.ok) router.refresh();
                    else toast.error(r.error);
                  }}
                >
                  <Trash2 className="text-fg-subtle size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
        <form
          className="grid gap-2"
          action={async (f) => {
            setSaving(true);
            const r = await saveViewAction({
              name: String(f.get("name")),
              projectId,
              query,
              shared: f.get("shared") === "on",
            });
            setSaving(false);
            if (r.ok) {
              toast("View saved");
              router.refresh();
            } else toast.error(r.error);
          }}
        >
          <p className="text-sm font-medium">Save the current filters and layout</p>
          <div className="flex gap-2">
            <Input
              name="name"
              required
              maxLength={60}
              placeholder="View name"
              aria-label="View name"
            />
            <Button type="submit" disabled={saving}>
              Save
            </Button>
          </div>
          <label className="text-fg-muted flex items-center gap-2 text-sm">
            <input type="checkbox" name="shared" /> Share with everyone in this project
          </label>
        </form>
      </Modal>
    </>
  );
}
