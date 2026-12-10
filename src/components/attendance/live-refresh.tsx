"use client";

/**
 * Keeps a manager's attendance screen current: at once when one of their reports punches or
 * asks for something, and every minute for what no event announces (someone becoming late).
 */
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { TASK_EVENT } from "@/components/app/live";

const EVERY_MS = 60_000;

export function LiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    let soon: number | undefined;
    const onEvent = (e: Event) => {
      const type = (e as CustomEvent<{ entityType?: string }>).detail?.entityType ?? "";
      if (!type.startsWith("attendance") && type !== "field_permit") return;
      window.clearTimeout(soon);
      soon = window.setTimeout(() => router.refresh(), 300);
    };
    const tick = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, EVERY_MS);
    window.addEventListener(TASK_EVENT, onEvent);
    return () => {
      window.clearTimeout(soon);
      window.clearInterval(tick);
      window.removeEventListener(TASK_EVENT, onEvent);
    };
  }, [router]);
  return null;
}
