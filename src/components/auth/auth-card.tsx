import { ListChecks } from "lucide-react";
import type { ReactNode } from "react";

export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="bg-bg-subtle relative flex min-h-dvh items-center justify-center p-4">
      <div className="border-border bg-bg-elevated w-full max-w-sm rounded-md border p-6">
        <span className="bg-accent text-accent-fg mb-4 flex size-8 items-center justify-center rounded-md">
          <ListChecks className="size-5" aria-hidden />
        </span>
        <h1 className="text-xl font-semibold">{title}</h1>
        {subtitle && <p className="text-fg-muted mt-1 text-sm">{subtitle}</p>}
        <div className="mt-5">{children}</div>
      </div>
      <a
        href="/privacy"
        className="text-fg-subtle hover:text-fg absolute bottom-4 text-xs underline"
      >
        Privacy
      </a>
    </main>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="border-danger/30 bg-danger-subtle text-danger rounded-md border px-3 py-2 text-sm"
    >
      {message}
    </p>
  );
}

export async function postAuth(
  path: string,
  body: unknown,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const res = await fetch(`/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, data };
}
