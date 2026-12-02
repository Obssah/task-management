import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { userById } from "@/lib/sample/data";
import type { Person } from "@/lib/types";

/** Pass a real `person`; `userId` resolves only the phase-0 sample people. */
export function Avatar({
  userId,
  person,
  size = "md",
  className,
}: {
  userId?: string;
  person?: Person;
  size?: "sm" | "md";
  className?: string;
}) {
  const sample = userId ? userById(userId) : undefined;
  const name = person?.name ?? sample?.name;
  const initials = person?.initials ?? sample?.initials ?? "?";
  return (
    <span
      title={name}
      className={cn(
        "bg-bg-muted text-fg-muted ring-bg inline-flex shrink-0 items-center justify-center rounded-full font-medium ring-2",
        size === "sm" ? "size-6 text-[10px]" : "size-7 text-[11px]",
        className,
      )}
    >
      <span aria-hidden>{initials}</span>
      <span className="sr-only">{name}</span>
    </span>
  );
}

export function AvatarStack({ ids, people }: { ids?: string[]; people?: Person[] }) {
  const items: Array<{ key: string; person?: Person; userId?: string }> = people
    ? people.map((p) => ({ key: p.id, person: p }))
    : (ids ?? []).map((id) => ({ key: id, userId: id }));
  return (
    <span className="flex -space-x-1">
      {items.slice(0, 3).map((i) => (
        <Avatar key={i.key} person={i.person} userId={i.userId} size="sm" />
      ))}
      {items.length > 3 && <span className="text-fg-subtle pl-2 text-xs">+{items.length - 3}</span>}
    </span>
  );
}

export function Label({ children }: { children: ReactNode }) {
  return (
    <span className="border-border text-fg-muted inline-flex h-5 items-center rounded border px-1.5 text-xs">
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="border-border bg-bg-subtle text-fg-subtle inline-flex h-5 min-w-5 items-center justify-center rounded border px-1 font-sans text-[11px]">
      {children}
    </kbd>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("bg-bg-muted animate-pulse rounded", className)} />;
}

export function EmptyState({
  icon,
  title,
  action,
}: {
  icon?: ReactNode;
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-4 py-16 text-center">
      {icon && <div className="text-fg-subtle [&_svg]:size-6">{icon}</div>}
      <p className="text-fg-muted text-sm">{title}</p>
      {action}
    </div>
  );
}

export function PageHeader({
  title,
  meta,
  actions,
}: {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="border-border flex min-h-12 flex-wrap items-center justify-between gap-2 border-b px-4 py-2 sm:px-6">
      <div className="flex min-w-0 items-baseline gap-3">
        <h1 className="truncate text-lg font-semibold">{title}</h1>
        {meta && <span className="text-fg-subtle tabular text-sm">{meta}</span>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Shown on screens that still run on the approved phase-0 sample data. */
export function SampleDataNotice({ phase }: { phase: string }) {
  return (
    <p className="border-border bg-bg-subtle text-fg-muted border-b px-4 py-1.5 text-xs sm:px-6">
      Preview with sample data. This screen connects to real data in {phase}.
    </p>
  );
}
