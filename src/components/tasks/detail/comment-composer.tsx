"use client";

/**
 * Comment composer: rich text with @mentions (SPEC.md §7.1). Loaded the first time someone
 * starts writing, so the editor never counts against the task panel's first paint (§12).
 */
import Mention from "@tiptap/extension-mention";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import type { SuggestionKeyDownProps, SuggestionProps } from "@tiptap/suggestion";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Person = { id: string; name: string };

interface MenuState {
  items: Person[];
  index: number;
  pick: (p: Person) => void;
}

export default function CommentComposer({
  people,
  initial,
  placeholder = "Write a comment… Type @ to mention someone",
  submitLabel = "Comment",
  onSubmit,
  onCancel,
  extra,
  label = "Comment",
}: {
  people: Person[];
  initial?: unknown;
  placeholder?: string;
  submitLabel?: string;
  /** Resolve true to clear the editor. */
  onSubmit: (doc: unknown) => Promise<boolean>;
  onCancel?: () => void;
  extra?: ReactNode;
  label?: string;
}) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [busy, setBusy] = useState(false);
  const [empty, setEmpty] = useState(!initial);
  const menuRef = useRef<MenuState | null>(null);
  const peopleRef = useRef(people);
  const submitRef = useRef<() => void>(() => {});
  const listId = useId();
  useEffect(() => {
    menuRef.current = menu;
    peopleRef.current = people;
  });

  const editor = useEditor({
    immediatelyRender: false,
    autofocus: "end",
    extensions: [
      StarterKit.configure({
        heading: false,
        horizontalRule: false,
        link: { openOnClick: false, protocols: ["http", "https", "mailto"] },
      }),
      // The suggestion callbacks read the refs from editor events, never during render.
      // eslint-disable-next-line react-hooks/refs
      Mention.configure({
        HTMLAttributes: { class: "mention" },
        renderText: ({ node }) => `@${node.attrs.label ?? ""}`,
        suggestion: {
          char: "@",
          items: ({ query }) => {
            const q = query.toLowerCase();
            return peopleRef.current
              .filter((p) => p.name.toLowerCase().includes(q))
              .slice(0, 6)
              .map((p) => ({ id: p.id, label: p.name }));
          },
          render: () => {
            const show = (p: SuggestionProps<{ id: string; label: string }>) =>
              setMenu((m) => ({
                items: p.items.map((i) => ({ id: i.id, name: i.label })),
                index: Math.min(m?.index ?? 0, Math.max(0, p.items.length - 1)),
                pick: (person) => p.command({ id: person.id, label: person.name }),
              }));
            return {
              onStart: show,
              onUpdate: show,
              onExit: () => setMenu(null),
              onKeyDown: ({ event }: SuggestionKeyDownProps) => {
                const m = menuRef.current;
                if (!m || m.items.length === 0) return false;
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  const d = event.key === "ArrowDown" ? 1 : -1;
                  setMenu({ ...m, index: (m.index + d + m.items.length) % m.items.length });
                  return true;
                }
                if (event.key === "Enter" || event.key === "Tab") {
                  m.pick(m.items[m.index]!);
                  return true;
                }
                if (event.key === "Escape") {
                  setMenu(null);
                  return true;
                }
                return false;
              },
            };
          },
        },
      }),
    ],
    content: (initial as object) ?? "",
    onUpdate: ({ editor }) => setEmpty(editor.isEmpty),
    editorProps: {
      attributes: {
        class: "prose-task min-h-16 max-h-72 overflow-y-auto px-3 py-2 outline-none",
        "aria-label": label,
        role: "textbox",
        "aria-multiline": "true",
        "data-placeholder": placeholder,
      },
      handleKeyDown: (_view, event) => {
        // Cmd/Ctrl+Enter sends; plain Enter is a new line.
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          submitRef.current();
          return true;
        }
        if (event.key === "Escape" && onCancel && !menuRef.current) {
          onCancel();
          return true;
        }
        return false;
      },
    },
  });

  const submit = async (ed: Editor | null) => {
    if (!ed || ed.isEmpty || busy) return;
    setBusy(true);
    // Plain JSON: editor attrs can carry values that don't cross to a server action.
    const ok = await onSubmit(JSON.parse(JSON.stringify(ed.getJSON()))).finally(() =>
      setBusy(false),
    );
    if (ok) {
      ed.commands.clearContent(true);
      setEmpty(true);
    }
  };
  useEffect(() => {
    submitRef.current = () => void submit(editor);
  });

  return (
    <div className="border-border-strong focus-within:border-accent bg-bg relative rounded-md border">
      {editor ? (
        <div className="relative">
          {empty && (
            <span className="text-fg-subtle pointer-events-none absolute top-2 left-3 text-sm">
              {placeholder}
            </span>
          )}
          <EditorContent editor={editor} />
        </div>
      ) : (
        <div className="min-h-16" aria-busy="true" />
      )}
      {menu && menu.items.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label="People to mention"
          className="border-border bg-bg absolute top-full left-2 z-20 mt-1 w-56 rounded-md border p-1 shadow-lg"
        >
          {menu.items.map((p, i) => (
            <li
              key={p.id}
              role="option"
              aria-selected={i === menu.index}
              onMouseDown={(e) => {
                e.preventDefault();
                menu.pick(p);
              }}
              className={cn(
                "cursor-pointer rounded px-2 py-1 text-sm",
                i === menu.index && "bg-bg-hover",
              )}
            >
              {p.name}
            </li>
          ))}
        </ul>
      )}
      <div className="border-border flex flex-wrap items-center gap-2 border-t px-2 py-1.5">
        {extra}
        <span className="text-fg-subtle ml-auto hidden text-xs sm:inline">⌘/Ctrl + Enter</span>
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button
          size="sm"
          variant="primary"
          disabled={empty || busy}
          onClick={() => void submit(editor)}
        >
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}
