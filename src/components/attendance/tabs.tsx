import Link from "next/link";
import { cn } from "@/lib/utils";
import { reviewQueue } from "@/server/attendance/review";
import { attendanceAccess } from "@/server/attendance/scope";
import type { CurrentUser } from "@/server/session";

type AttendanceTab = "mine" | "phone" | "team" | "review";

/** Moves between the attendance screens. The manager's ones show only for managers and Admins. */
export async function AttendanceTabs({
  current,
  user,
}: {
  current: AttendanceTab;
  user: CurrentUser;
}) {
  const { manages } = await attendanceAccess(user);
  const q = manages ? await reviewQueue(user) : null;
  const waiting = q ? q.punches.length + q.corrections.length + q.devices.length : 0;
  const tabs: { id: AttendanceTab; href: string; label: string }[] = [
    { id: "mine", href: "/attendance", label: "My attendance" },
    { id: "phone", href: "/attendance/phone", label: "My phone" },
    ...(manages
      ? ([
          { id: "team", href: "/attendance/team", label: "Team" },
          { id: "review", href: "/attendance/review", label: "Review" },
        ] as const)
      : []),
  ];
  return (
    <nav
      aria-label="Attendance"
      className="border-border relative flex gap-1 overflow-x-auto border-b px-2 py-1.5 sm:px-4"
    >
      {tabs.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={t.id === current ? "page" : undefined}
          className={cn(
            "text-fg-muted hover:bg-bg-hover hover:text-fg flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-sm",
            t.id === current && "bg-bg-hover text-fg font-medium",
          )}
        >
          {t.label}
          {t.id === "review" && waiting > 0 && (
            <span className="bg-accent text-accent-fg tabular rounded-full px-1.5 text-[11px] leading-4 font-medium">
              {waiting}
              <span className="sr-only"> waiting</span>
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
