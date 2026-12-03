"use client";

/**
 * Timer popups (SPEC.md §5.4, §5.5, §8.2): "Still working?", end of the working day,
 * keep-or-discard after an automatic pause, and the overrun reason. Loaded only when one of
 * them is due, so they never weigh on first load (§12).
 */
import { useState } from "react";
import { toast } from "@/lib/toast";
import {
  answerPromptAction,
  resolveReviewAction,
  setOverrunReasonAction,
} from "@/app/actions/time";
import { useStore, type TimerView } from "@/components/app/store";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatDuration } from "@/lib/utils";

const REASON: Record<NonNullable<TimerView["autoPauseReason"]>, string> = {
  IDLE: "we didn’t see any activity",
  LONG_RUN: "“Still working?” wasn’t answered",
  END_OF_DAY: "your working day ended",
  MAX_RUN: "it reached the longest allowed run",
};

const time = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export default function TimerPopups() {
  const { timers, skew, overrun, clearOverrun, setTimers } = useStore();
  const prompt = timers.find((t) => t.state === "RUNNING" && t.promptKind);
  const review = timers.find((t) => t.reviewPending);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");

  const answer = async (keepGoing: boolean) => {
    if (!prompt) return;
    setBusy(true);
    const r = await answerPromptAction(prompt.taskId, keepGoing).catch(() => null);
    setBusy(false);
    if (r?.ok) setTimers(r.timers);
    else toast.error(r?.error ?? "You’re offline. Try again.");
  };
  const resolve = async (keep: boolean) => {
    if (!review) return;
    setBusy(true);
    const r = await resolveReviewAction(review.taskId, keep).catch(() => null);
    setBusy(false);
    if (r?.ok) {
      setTimers(r.timers);
      toast(keep ? "Time kept." : "Unconfirmed time discarded.");
    } else toast.error(r?.error ?? "You’re offline. Try again.");
  };

  // Time the person may discard: from their last confirmation to the automatic pause.
  const unconfirmedMs =
    review?.autoPausedAt && review.lastConfirmedAt
      ? Math.max(0, Date.parse(review.autoPausedAt) - Date.parse(review.lastConfirmedAt))
      : 0;

  return (
    <>
      {/* §5.4: "Still working?" and the end of the working day. */}
      <Modal
        open={!!prompt && !review}
        onOpenChange={() => {}}
        dismissible={false}
        title={
          prompt?.promptKind === "END_OF_DAY" ? "Your working day has ended" : "Still working?"
        }
        description={
          prompt
            ? `${prompt.key} ${prompt.title}: the timer is still running. If you don’t answer, it pauses ${
                prompt.promptAt
                  ? `at ${time(new Date(Date.parse(prompt.promptAt) - skew).toISOString())}`
                  : "soon"
              }, and you can choose whether to keep the time.`
            : undefined
        }
      >
        <div className="flex justify-end gap-2">
          <Button disabled={busy} onClick={() => void answer(false)}>
            Stop timer
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void answer(true)} autoFocus>
            Keep going
          </Button>
        </div>
      </Modal>

      {/* §5.4: after an automatic pause, keep or discard the unconfirmed time. */}
      <Modal
        open={!!review}
        onOpenChange={() => {}}
        dismissible={false}
        title="Your timer was paused"
        description={
          review
            ? `${review.key} ${review.title}: paused${
                review.autoPausedAt ? ` at ${time(review.autoPausedAt)}` : ""
              } because ${review.autoPauseReason ? REASON[review.autoPauseReason] : "of inactivity"}.`
            : undefined
        }
      >
        <p className="text-fg-muted mb-4 text-sm">
          {unconfirmedMs > 0
            ? `${formatDuration(unconfirmedMs)} ran after your last activity at ${time(review!.lastConfirmedAt)}. Keep it if you were working.`
            : "No unconfirmed time ran before the pause."}
        </p>
        <div className="flex justify-end gap-2">
          <Button disabled={busy} onClick={() => void resolve(false)}>
            Discard {unconfirmedMs > 0 ? formatDuration(unconfirmedMs) : "it"}
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void resolve(true)} autoFocus>
            Keep time
          </Button>
        </div>
      </Modal>

      {/* §5.5: over estimate, ask why while it's fresh. */}
      <Modal
        open={!!overrun}
        onOpenChange={(o) => {
          if (!o) {
            clearOverrun();
            setReason("");
          }
        }}
        title="This task is over its estimate"
        description={`${overrun?.key ?? ""} needs an overrun reason before it can go to review or be done.`}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!overrun || !reason.trim()) return;
            setBusy(true);
            const r = await setOverrunReasonAction(overrun.id, reason).catch(() => null);
            setBusy(false);
            if (!r?.ok) return void toast.error(r?.error ?? "You’re offline. Try again.");
            toast("Reason saved.");
            clearOverrun();
            setReason("");
          }}
        >
          <label htmlFor="overrun-reason" className="mb-1 block text-sm font-medium">
            Why is it taking longer?
          </label>
          <Input
            id="overrun-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. The API changed under us"
            autoFocus
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button
              type="button"
              onClick={() => {
                clearOverrun();
                setReason("");
              }}
            >
              Later
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !reason.trim()}>
              Save reason
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
