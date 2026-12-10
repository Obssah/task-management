"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/lib/toast";
import { call } from "./api";

/** A manager removes a lost or stolen phone; it can't be used from the next punch on. */
export function RemovePhone({ id, label, person }: { id: string; label: string; person: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={busy}
      onClick={async () => {
        if (!window.confirm(`Remove ${label}? ${person} can’t clock in until a phone is approved.`))
          return;
        setBusy(true);
        const r = await call("/review", { step: "revoke-device", id });
        setBusy(false);
        if (!r.ok) return void toast.error(r.error);
        toast("Phone removed.");
        router.refresh();
      }}
    >
      Remove<span className="sr-only"> {label}</span>
    </Button>
  );
}
