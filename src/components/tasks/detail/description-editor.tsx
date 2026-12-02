"use client";

/** Tiptap editor for task descriptions. Loaded only when someone starts editing (§12). */
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Bold, Code, Heading2, Italic, List, ListChecks, ListOrdered, Quote } from "lucide-react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export default function DescriptionEditor({
  initial,
  onSave,
  onDone,
}: {
  initial: unknown;
  onSave: (doc: unknown) => void;
  onDone: () => void;
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editor = useEditor({
    immediatelyRender: false,
    autofocus: "end",
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, protocols: ["http", "https", "mailto"] },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
    ],
    content: (initial as object) ?? "",
    editorProps: {
      attributes: {
        class: "prose-task min-h-28 px-3 py-2 outline-none",
        "aria-label": "Description",
        role: "textbox",
        "aria-multiline": "true",
      },
    },
    // Autosave: a short pause after typing (SPEC.md UI/UX: autosave with visible state).
    onUpdate: ({ editor }) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => onSave(editor.getJSON()), 800);
    },
  });

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  if (!editor) return <div className="border-border min-h-28 rounded-md border" />;
  const btn = (label: string, active: boolean, run: () => void, icon: React.ReactNode) => (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
      className={cn(
        "text-fg-muted hover:bg-bg-hover inline-flex size-7 items-center justify-center rounded [&_svg]:size-4",
        active && "bg-bg-hover text-fg",
      )}
    >
      {icon}
    </button>
  );
  return (
    <div className="border-border-strong focus-within:border-accent rounded-md border">
      <div
        role="toolbar"
        aria-label="Formatting"
        className="border-border flex flex-wrap gap-0.5 border-b p-1"
      >
        {btn(
          "Bold",
          editor.isActive("bold"),
          () => editor.chain().focus().toggleBold().run(),
          <Bold />,
        )}
        {btn(
          "Italic",
          editor.isActive("italic"),
          () => editor.chain().focus().toggleItalic().run(),
          <Italic />,
        )}
        {btn(
          "Heading",
          editor.isActive("heading", { level: 2 }),
          () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
          <Heading2 />,
        )}
        {btn(
          "Bulleted list",
          editor.isActive("bulletList"),
          () => editor.chain().focus().toggleBulletList().run(),
          <List />,
        )}
        {btn(
          "Numbered list",
          editor.isActive("orderedList"),
          () => editor.chain().focus().toggleOrderedList().run(),
          <ListOrdered />,
        )}
        {btn(
          "Checklist",
          editor.isActive("taskList"),
          () => editor.chain().focus().toggleTaskList().run(),
          <ListChecks />,
        )}
        {btn(
          "Quote",
          editor.isActive("blockquote"),
          () => editor.chain().focus().toggleBlockquote().run(),
          <Quote />,
        )}
        {btn(
          "Code block",
          editor.isActive("codeBlock"),
          () => editor.chain().focus().toggleCodeBlock().run(),
          <Code />,
        )}
        <button
          type="button"
          onClick={() => {
            if (timer.current) clearTimeout(timer.current);
            onSave(editor.getJSON());
            onDone();
          }}
          className="text-accent-text hover:bg-bg-hover ml-auto h-7 rounded px-2 text-sm font-medium"
        >
          Done
        </button>
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}
