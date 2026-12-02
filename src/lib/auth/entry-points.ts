/**
 * Registry of every entry point and the policy that guards it (SPEC.md §1.3, §13.2 check 3).
 * A route file, server action module or realtime handler that is not listed here fails CI.
 * "public" is allowed only for health checks and sign-in.
 * "sample-data" marks phase-0 design screens; each must move to a real policy when wired.
 */
export type Guard = "public" | "sample-data" | { policy: string };

export const ENTRY_POINTS: Record<string, Guard> = {
  "src/app/page.tsx": "public",
  "src/app/sign-in/page.tsx": "public",
  "src/app/api/health/route.ts": "public",
  "src/app/(app)/my-tasks/page.tsx": "sample-data",
  "src/app/(app)/inbox/page.tsx": "sample-data",
  "src/app/(app)/gallery/page.tsx": "sample-data",
  "src/app/(app)/timesheet/page.tsx": "sample-data",
  "src/app/(app)/attention/page.tsx": "sample-data",
  "src/app/(app)/dashboard/page.tsx": "sample-data",
  "src/app/(app)/admin/page.tsx": "sample-data",
  "src/app/(app)/projects/[projectId]/page.tsx": "sample-data",
  "src/app/(app)/tasks/[taskId]/page.tsx": "sample-data",
  "src/server/realtime-server.ts": {
    policy: "realtime.connect (token) + subscribe denied by default",
  },
};
