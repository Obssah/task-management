"use client";

/** §9 scorecard settings: the weight of each part and the minimum sample. Admins only. */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveScorecardSettingsAction } from "@/app/actions/reports";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { COMPONENT_LABEL, SCORE_COMPONENTS, type Weights } from "@/lib/domain/kpi";
import { toast } from "@/lib/toast";

const HELP: Record<keyof Weights, string> = {
  onTime: "Completed on or before the due date.",
  accuracy: "Time logged close to the baseline estimate.",
  throughput: "Tasks done per week against the typical person in the same workspaces.",
  reopen: "Completed work that stays done.",
  responsiveness: "Follow-ups answered.",
};

export function ScorecardSection({ weights, minSample }: { weights: Weights; minSample: number }) {
  const router = useRouter();
  const [w, setW] = useState(
    () =>
      Object.fromEntries(SCORE_COMPONENTS.map((k) => [k, String(weights[k])])) as Record<
        keyof Weights,
        string
      >,
  );
  const [min, setMin] = useState(String(minSample));
  const [pending, start] = useTransition();
  const nums = SCORE_COMPONENTS.map((k) => Math.max(0, Number(w[k]) || 0));
  const total = nums.reduce((a, b) => a + b, 0);

  return (
    <div className="max-w-3xl space-y-6 p-4 md:p-6">
      <div>
        <h2 className="text-base font-semibold">Scorecards</h2>
        <p className="text-fg-muted text-sm">
          A scorecard mixes five parts into a monthly score from 0 to 100. People see their own,
          with every part and their managers’ notes; it is never shown as a ranking. Set a weight to
          0 to leave a part out.
        </p>
      </div>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await saveScorecardSettingsAction({
              weights: Object.fromEntries(SCORE_COMPONENTS.map((k) => [k, Number(w[k])])),
              minSample: Number(min),
            });
            if (!r.ok) return void toast.error(r.error);
            toast("Scorecard settings saved.");
            router.refresh();
          });
        }}
      >
        <table className="w-full text-sm">
          <caption className="sr-only">Weights</caption>
          <thead>
            <tr className="border-border text-fg-subtle border-b text-xs">
              <th scope="col" className="py-2 text-left font-medium">
                Part
              </th>
              <th scope="col" className="w-28 py-2 text-left font-medium">
                Weight
              </th>
              <th scope="col" className="w-24 py-2 text-right font-medium">
                Share
              </th>
            </tr>
          </thead>
          <tbody>
            {SCORE_COMPONENTS.map((k, i) => (
              <tr key={k} className="border-border border-b">
                <th scope="row" className="py-2 text-left font-normal">
                  <label htmlFor={`w-${k}`} className="font-medium">
                    {COMPONENT_LABEL[k]}
                  </label>
                  <p className="text-fg-subtle text-xs">{HELP[k]}</p>
                </th>
                <td className="py-2">
                  <Input
                    id={`w-${k}`}
                    type="number"
                    min={0}
                    max={10}
                    step={0.5}
                    className="w-20"
                    value={w[k]}
                    onChange={(e) => setW((x) => ({ ...x, [k]: e.target.value }))}
                  />
                </td>
                <td className="tabular text-fg-muted py-2 text-right">
                  {total ? `${Math.round((nums[i]! / total) * 100)}%` : "–"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">Minimum sample</span>
          <Input
            type="number"
            min={1}
            max={100}
            className="w-20"
            value={min}
            onChange={(e) => setMin(e.target.value)}
          />
          <span className="text-fg-subtle text-xs">
            completed tasks in a month before a score is shown
          </span>
        </label>
        <Button type="submit" variant="primary" disabled={pending}>
          Save
        </Button>
      </form>
    </div>
  );
}
