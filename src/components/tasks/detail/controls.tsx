"use client";

/** Small, accessible inline-edit controls used by the task panel. */
import { useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const fieldClass =
  "h-7 w-full max-w-56 rounded-md border border-transparent bg-transparent px-1.5 text-sm text-fg hover:border-border focus-visible:border-accent focus-visible:outline-none disabled:opacity-100 disabled:hover:border-transparent";

export function Row({
  icon,
  label,
  children,
  htmlFor,
}: {
  icon?: ReactNode;
  label: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="grid grid-cols-[120px_1fr] items-center gap-2 py-0.5 text-sm">
      <label htmlFor={htmlFor} className="text-fg-subtle flex items-center gap-2 [&_svg]:size-4">
        {icon ?? <span className="size-4" />}
        {label}
      </label>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Text that turns into an input on click; saves on Enter or blur, Escape cancels. */
export function InlineText({
  value,
  onSave,
  disabled,
  placeholder,
  label,
  className,
  id,
}: {
  value: string;
  onSave: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
  label: string;
  className?: string;
  id?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return (
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => setDraft(value)}
        className={cn(
          "hover:bg-bg-hover w-full rounded-md px-1.5 text-left disabled:cursor-default disabled:hover:bg-transparent",
          !value && "text-fg-subtle",
          className,
        )}
      >
        {/* Name = hidden label + the visible text, so what is spoken includes what is seen. */}
        <span className="sr-only">{label}: </span>
        {value || placeholder || "—"}
      </button>
    );
  }
  const commit = () => {
    const v = draft.trim();
    setDraft(null);
    if (v !== value) onSave(v);
  };
  return (
    <Input
      autoFocus
      aria-label={label}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setDraft(null);
      }}
      className={className}
    />
  );
}
