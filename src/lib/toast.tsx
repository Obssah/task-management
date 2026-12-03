"use client";

/**
 * Toasts (§8.2) without putting the toast library in every page's first load (§12 JS budget).
 * Same calls as sonner's `toast`; the library and its <Toaster> load on the person's first
 * click or key press, or on the first toast, whichever comes first. Calls made before it is
 * ready are queued and shown as soon as it is. Ids are chosen here so `loading` can return one
 * synchronously for a later `dismiss`.
 */
import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import type { ExternalToast, ToasterProps } from "sonner";

type Sonner = (typeof import("sonner"))["toast"];
type Id = string | number;

let markReady: (t: Sonner) => void = () => {};
const ready = new Promise<Sonner>((r) => (markReady = r));
let requestMount: (() => void) | null = null;
let wanted = false;
let n = 0;

function show(run: (t: Sonner, o: ExternalToast) => unknown, opts?: ExternalToast): Id {
  const id = opts?.id ?? `toast-${++n}`;
  if (requestMount) requestMount();
  else wanted = true;
  void ready.then((t) => run(t, { ...opts, id }));
  return id;
}

export const toast = Object.assign(
  (message: ReactNode, opts?: ExternalToast) => show((t, o) => t(message, o), opts),
  {
    error: (message: ReactNode, opts?: ExternalToast) => show((t, o) => t.error(message, o), opts),
    success: (message: ReactNode, opts?: ExternalToast) =>
      show((t, o) => t.success(message, o), opts),
    loading: (message: ReactNode, opts?: ExternalToast) =>
      show((t, o) => t.loading(message, o), opts),
    dismiss: (id?: Id) => void ready.then((t) => t.dismiss(id)),
  },
);

// Resolves only once the Toaster has mounted and subscribed, so no queued toast is lost.
const Loaded = dynamic(
  () =>
    import("sonner").then((m) => {
      function Toaster(props: ToasterProps) {
        useEffect(() => markReady(m.toast), []);
        return <m.Toaster {...props} />;
      }
      return Toaster;
    }),
  { ssr: false },
);

export function LazyToaster(props: ToasterProps) {
  const [on, setOn] = useState(wanted);
  useEffect(() => {
    const first = () => setOn(true);
    requestMount = first;
    window.addEventListener("pointerdown", first, { once: true, capture: true });
    window.addEventListener("keydown", first, { once: true, capture: true });
    return () => {
      requestMount = null;
      window.removeEventListener("pointerdown", first, { capture: true });
      window.removeEventListener("keydown", first, { capture: true });
    };
  }, []);
  return on ? <Loaded {...props} /> : null;
}
