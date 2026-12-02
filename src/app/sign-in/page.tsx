import { ListChecks } from "lucide-react";
import type { Metadata } from "next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export const metadata: Metadata = { title: "Sign in" };

export default function SignIn() {
  return (
    <main className="bg-bg-subtle flex min-h-dvh items-center justify-center p-4">
      <div className="border-border bg-bg-elevated w-full max-w-sm rounded-md border p-6">
        <span className="bg-accent text-accent-fg mb-4 flex size-8 items-center justify-center rounded-md">
          <ListChecks className="size-5" aria-hidden />
        </span>
        <h1 className="text-xl font-semibold">Sign in to [COMPANY]</h1>
        <p className="text-fg-muted mt-1 text-sm">Access is by invitation only.</p>
        <div className="mt-5 grid gap-2">
          <Button className="w-full">Continue with Google</Button>
          <Button className="w-full">Continue with Microsoft</Button>
        </div>
        <div className="text-fg-subtle my-4 flex items-center gap-3 text-xs">
          <span className="bg-border h-px flex-1" /> or <span className="bg-border h-px flex-1" />
        </div>
        <form className="grid gap-3">
          <label className="grid gap-1">
            <span className="text-sm font-medium">Work email</span>
            <Input type="email" autoComplete="email" required />
          </label>
          <label className="grid gap-1">
            <span className="text-sm font-medium">Password</span>
            <Input type="password" autoComplete="current-password" required />
          </label>
          <Button type="submit" variant="primary" className="mt-1 w-full">
            Sign in
          </Button>
        </form>
      </div>
    </main>
  );
}
