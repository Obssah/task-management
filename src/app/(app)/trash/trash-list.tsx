"use client";

import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "@/lib/toast";
import { restoreTaskAction } from "@/app/actions/tasks";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { StatusIcon } from "@/components/ui/status";
import type { LinkedTask } from "@/lib/types";

/** §3.3 Trash: restore within 30 days; after that the content is erased automatically. */
export function TrashList({
  items,
}: {
  items: Array<
    LinkedTask & { deletedAt: string; projectName: string; count: number; daysLeft: number }
  >;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div>
      <PageHeader title="Trash" meta={`${items.length} item${items.length === 1 ? "" : "s"}`} />
      <p className="border-border text-fg-muted border-b px-4 py-2 text-sm sm:px-6">
        Tasks stay here for 30 days, then their content is erased. Time logged on them is kept.
      </p>
      {items.length === 0 ? (
        <EmptyState icon={<Trash2 />} title="Trash is empty." />
      ) : (
        <ul className="divide-border divide-y">
          {items.map((t) => {
            const left = t.daysLeft;
            return (
              <li
                key={t.id}
                className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm sm:px-6"
              >
                <StatusIcon status={t.status} category={t.statusCategory} />
                <Link href={`/tasks/${t.id}`} className="min-w-0 flex-1 truncate hover:underline">
                  <span className="text-fg-subtle tabular text-xs">{t.key}</span> {t.title}
                  {t.count > 1 && (
                    <span className="text-fg-subtle">
                      {" "}
                      · with {t.count - 1} subtask{t.count === 2 ? "" : "s"}
                    </span>
                  )}
                </Link>
                <span className="text-fg-subtle text-xs">{t.projectName}</span>
                <span className="text-fg-subtle tabular w-32 text-right text-xs">
                  {left} day{left === 1 ? "" : "s"} left
                </span>
                <Button
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const r = await restoreTaskAction(t.id);
                      if (r.ok) {
                        toast(
                          r.toRoot
                            ? `${t.key} restored to the project (its parent is gone)`
                            : `${t.key} restored`,
                        );
                        router.refresh();
                      } else toast.error(r.error);
                    })
                  }
                >
                  Restore
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
