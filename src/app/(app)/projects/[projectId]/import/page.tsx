import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/ui/misc";
import { importContext } from "@/server/integrations/imports";
import { requireUser } from "@/server/session";
import { ImportWizard } from "./wizard";

export const metadata: Metadata = { title: "Import tasks" };

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const user = await requireUser();
  const ctx = await importContext(user, projectId);
  // Can't create tasks here looks the same as missing (§2.2).
  if (!ctx) notFound();
  return (
    <div>
      <PageHeader
        title={`Import into ${ctx.project.name}`}
        actions={
          <Link
            href={`/projects/${projectId}`}
            className="text-fg-muted hover:text-fg inline-flex items-center gap-1 text-sm"
          >
            <ArrowLeft className="size-4" aria-hidden /> Back to project
          </Link>
        }
      />
      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        {ctx.on ? (
          <ImportWizard
            projectId={ctx.project.id}
            statuses={ctx.statuses}
            people={ctx.people}
            jobs={ctx.jobs}
          />
        ) : (
          <p className="border-border text-fg-muted rounded-md border p-3 text-sm">
            Imports aren’t turned on for this workspace. An Admin can turn them on in Admin →
            Integrations.
          </p>
        )}
      </div>
    </div>
  );
}
