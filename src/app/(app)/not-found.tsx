import Link from "next/link";

/**
 * Same page for missing and for inaccessible resources (§2.2). Rendered inside the app shell,
 * which already provides the <main> landmark.
 */
export default function NotFound() {
  return (
    <section
      aria-labelledby="nf-h"
      className="flex min-h-full flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <p className="text-fg-subtle tabular text-sm">404</p>
      <h1 id="nf-h" className="text-xl font-semibold">
        This page doesn’t exist
      </h1>
      <p className="text-fg-muted max-w-sm text-sm">Check the link, or go back to your tasks.</p>
      <Link href="/my-tasks" className="text-accent-text text-sm font-medium underline">
        Go to My Tasks
      </Link>
    </section>
  );
}
