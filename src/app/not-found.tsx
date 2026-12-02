import Link from "next/link";

/** Same page for missing and for restricted resources the viewer cannot see (§2.2). */
export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-fg-subtle tabular text-sm">404</p>
      <h1 className="text-xl font-semibold">This page doesn’t exist</h1>
      <p className="text-fg-muted max-w-sm text-sm">Check the link, or go back to your tasks.</p>
      <Link href="/my-tasks" className="text-accent-text text-sm font-medium hover:underline">
        Go to My Tasks
      </Link>
    </main>
  );
}
