"use client";

/** Keyboard shortcuts (SPEC.md UI/UX: "shortcuts listed under ?"). Loaded only when opened. */
import { useState } from "react";
import { Modal } from "@/components/ui/dialog";
import { setSingleKey, singleKeyOn } from "@/lib/shortcuts";

const LIST: [keys: string[], what: string][] = [
  [["Ctrl", "K"], "Search and go anywhere (⌘K on Mac)"],
  [["C"], "New task, in a project"],
  [["?"], "This list"],
  [["Tab"], "First press: skip to content"],
  [["Enter"], "Open the focused task"],
  [["Esc"], "Close the task panel, a menu or a dialog"],
  [["Space"], "Select the focused row, for bulk edit"],
  [["Ctrl", "Enter"], "Send a comment (⌘Enter on Mac)"],
  [["↑", "↓"], "Move through menus and search results"],
];

export default function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [on, setOn] = useState(singleKeyOn);
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Keyboard shortcuts">
      <dl className="divide-border divide-y text-sm">
        {LIST.map(([keys, what]) => (
          <div key={what} className="flex items-center justify-between gap-4 py-2">
            <dt className="text-fg-muted">{what}</dt>
            <dd className="flex shrink-0 gap-1">
              {keys.map((k) => (
                <kbd
                  key={k}
                  className="border-border bg-bg-subtle min-w-6 rounded border px-1.5 py-0.5 text-center font-mono text-xs"
                >
                  {k}
                </kbd>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <label className="border-border mt-4 flex items-start gap-3 border-t pt-4 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4"
          checked={on}
          onChange={(e) => {
            setSingleKey(e.target.checked);
            setOn(e.target.checked);
          }}
        />
        <span>
          <span className="block font-medium">Single-key shortcuts</span>
          <span className="text-fg-subtle">
            “C” and “?”. Turn off if you use speech input. On this device only.
          </span>
        </span>
      </label>
    </Modal>
  );
}
