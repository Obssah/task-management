import { Skeleton } from "@/components/ui/misc";

/** Loading state: skeleton in the final layout, not a spinner (SPEC.md UI/UX). */
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading tasks">
      <div className="border-border flex h-12 items-center border-b px-6">
        <Skeleton className="h-5 w-40" />
      </div>
      <div className="border-border h-10 border-b" />
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="border-border flex h-11 items-center gap-3 border-b px-6">
          <Skeleton className="size-4 rounded-full" />
          <Skeleton className="h-4 w-14" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="hidden h-4 w-20 md:block" />
        </div>
      ))}
    </div>
  );
}
