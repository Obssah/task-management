"use client";

import { CalendarDays, Check, Copy } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { removeCalendarAction, resetCalendarAction } from "./actions";

const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });

export function CalendarFeed({
  exists,
  createdAt,
  lastUsedAt,
}: {
  exists: boolean;
  createdAt: string | null;
  lastUsedAt: string | null;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();
  const make = () => {
    if (
      exists &&
      !confirm("Make a new link? The old one stops working in every calendar using it.")
    )
      return;
    start(async () => {
      const r = await resetCalendarAction();
      if (r.ok) {
        setUrl(r.url);
        setCopied(false);
      } else toast.error(r.error);
    });
  };
  return (
    <div className="space-y-3">
      {url ? (
        <div className="border-border space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">Your calendar link</p>
          <div className="flex gap-2">
            <Input
              readOnly
              value={url}
              aria-label="Calendar link"
              className="font-mono text-xs"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              aria-label="Copy calendar link"
              onClick={async () => {
                await navigator.clipboard.writeText(url).catch(() => {});
                setCopied(true);
              }}
            >
              {copied ? <Check /> : <Copy />}
            </Button>
          </div>
          <p className="text-fg-muted text-xs">
            Copy it now; it isn’t shown again. In Google Calendar choose{" "}
            <b>Other calendars → From URL</b>; in Outlook, <b>Add calendar → Subscribe from web</b>.
            Anyone with the link can see these task titles, so keep it private.
          </p>
        </div>
      ) : exists ? (
        <p className="border-border flex items-start gap-2 rounded-md border p-3 text-sm">
          <CalendarDays className="text-fg-subtle mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            You have a calendar link, made {date.format(new Date(createdAt!))}
            {lastUsedAt ? `, last read ${date.format(new Date(lastUsedAt))}` : ", not used yet"}.
          </span>
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={exists ? "secondary" : "primary"}
          disabled={pending}
          onClick={make}
        >
          {exists ? "Make a new link" : "Create calendar link"}
        </Button>
        {exists && (
          <Button
            size="sm"
            variant="ghost"
            disabled={pending}
            onClick={() =>
              start(async () => {
                await removeCalendarAction();
                setUrl(null);
                toast("Calendar link removed");
              })
            }
          >
            Remove link
          </Button>
        )}
      </div>
    </div>
  );
}
