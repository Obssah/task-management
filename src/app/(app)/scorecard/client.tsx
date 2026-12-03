"use client";

import { FileDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { addScorecardNoteAction, requestExportAction } from "@/app/actions/reports";
import { Button } from "@/components/ui/button";
import { fmtMonth } from "@/lib/kpi-format";
import { toast } from "@/lib/toast";
import { selectClass } from "../dashboard/filters";

export function PersonPicker({
  people,
  value,
}: {
  people: { id: string; name: string }[];
  value: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="text-fg-muted flex items-center gap-1.5 text-sm" aria-busy={pending}>
      <span>Person</span>
      <select
        className={selectClass}
        value={value}
        onChange={(e) => start(() => router.push(`/scorecard?user=${e.target.value}`))}
      >
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ScorecardExport({ userId }: { userId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="md"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await requestExportAction("PDF", { kind: "scorecard", userId });
          if (!r.ok) return void toast.error(r.error);
          toast.success("Building the PDF. Find it under Export on the dashboard.", {
            action: { label: "Open", onClick: () => router.push("/dashboard#reports-h") },
          });
        })
      }
    >
      <FileDown className="size-4" aria-hidden /> Export PDF
    </Button>
  );
}

export function NoteForm({ subjectId, months }: { subjectId: string; months: string[] }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [period, setPeriod] = useState(months.at(-1)!);
  const [pending, start] = useTransition();
  return (
    <form
      className="mt-4 max-w-xl space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await addScorecardNoteAction(subjectId, period, body);
          if (!r.ok) return void toast.error(r.error);
          setBody("");
          router.refresh();
        });
      }}
    >
      <label className="text-fg-muted flex items-center gap-1.5 text-sm">
        <span>Month</span>
        <select className={selectClass} value={period} onChange={(e) => setPeriod(e.target.value)}>
          {[...months].reverse().map((m) => (
            <option key={m} value={m}>
              {fmtMonth(m)}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        <span className="text-fg-muted">Note</span>
        <textarea
          className="border-border-strong bg-bg-elevated focus-visible:border-accent mt-1 block min-h-20 w-full rounded-md border px-2 py-1.5 text-sm"
          value={body}
          maxLength={2000}
          onChange={(e) => setBody(e.target.value)}
          placeholder="For example: on leave for two weeks; picked up the migration mid-month."
          required
        />
      </label>
      <Button type="submit" variant="primary" disabled={pending || !body.trim()}>
        Add note
      </Button>
    </form>
  );
}
