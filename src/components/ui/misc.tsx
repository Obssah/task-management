import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { userById } from "@/lib/sample/data";

export function Avatar({
  userId,
  size = "md",
  className,
}: {
  userId: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const u = userById(userId);
  return (
    <span
      title={u?.name}
      className={cn(
        "bg-bg-muted text-fg-muted ring-bg inline-flex shrink-0 items-center justify-center rounded-full font-medium ring-2",
        size === "sm" ? "size-6 text-[10px]" : "size-7 text-[11px]",
        className,
      )}
    >
      {u?.initials ?? "?"}
      <span className="sr-only">{u?.name}</span>
    </span>
  );
}

export function AvatarStack({ ids }: { ids: string[] }) {
  return (
    <span className="flex -space-x-1">
      {ids.slice(0, 3).map((id) => (
        <Avatar key={id} userId={id} size="sm" />
      ))}
      {ids.length > 3 && <span className="text-fg-subtle pl-2 text-xs">+{ids.length - 3}</span>}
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
