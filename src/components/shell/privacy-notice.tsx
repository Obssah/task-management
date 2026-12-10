/**
 * Onboarding privacy notice (SPEC.md §6.2): shown on every page until the person acknowledges
 * it. A server component with a plain form, so it adds no JavaScript to any page (§12).
 * Non-blocking: it sits at the bottom and never covers the work.
 */
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { acknowledgePrivacyAction } from "@/app/actions/activity";
import { Button } from "@/components/ui/button";

export function PrivacyNotice({
  signals,
  attendance = false,
}: {
  signals: string[];
  /** §15.9: with attendance on, location is read at the moment of a punch. */
  attendance?: boolean;
}) {
  return (
    <section
      aria-labelledby="privacy-notice-h"
      className="border-border bg-bg-elevated fixed inset-x-3 bottom-3 z-40 mx-auto max-w-xl rounded-md border p-4 shadow-lg"
    >
      <h2 id="privacy-notice-h" className="flex items-center gap-2 text-sm font-semibold">
        <ShieldCheck className="text-accent-text size-4" aria-hidden /> What this app records
      </h2>
      <p className="text-fg-muted mt-1 text-sm">
        Your tasks, comments, time you track and changes you make are recorded
        {signals.length ? `, along with ${signals.join(", ")}` : ""}. Activity is visible only to
        Admins, your workspaces’ managers and your reporting line. No screenshots or keystrokes,
        ever.{" "}
        {attendance ? "Your location is read only when you clock in or out." : "No location, ever."}
      </p>
      <form
        action={acknowledgePrivacyAction}
        className="mt-3 flex flex-wrap items-center justify-end gap-2"
      >
        <Link
          href="/settings/my-data"
          className="text-fg-muted hover:text-fg mr-auto text-sm underline"
        >
          See what’s recorded about you
        </Link>
        <Button type="submit" size="sm" variant="primary">
          Got it
        </Button>
      </form>
    </section>
  );
}
