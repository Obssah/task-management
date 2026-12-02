"use client";

import * as D from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({
  title,
  description,
  children,
  dismissible = true,
  className,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  /** Action popups that need an answer cannot be closed with Escape or outside click (§8.2). */
  dismissible?: boolean;
  className?: string;
}) {
  return (
    <D.Portal>
      <D.Overlay className="bg-fg/20 data-[state=open]:animate-in fixed inset-0 z-50" />
      <D.Content
        onEscapeKeyDown={(e) => !dismissible && e.preventDefault()}
        onPointerDownOutside={(e) => !dismissible && e.preventDefault()}
        className={cn(
          "border-border bg-bg-elevated shadow-float fixed top-1/2 left-1/2 z-50 w-[calc(100vw-32px)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-md border p-5",
          className,
        )}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <D.Title className="text-lg font-semibold">{title}</D.Title>
            {description ? (
              <D.Description className="text-fg-muted mt-1 text-sm">{description}</D.Description>
            ) : (
              <D.Description className="sr-only">{title}</D.Description>
            )}
          </div>
          {dismissible && (
            <D.Close
              className="text-fg-subtle hover:bg-bg-hover hover:text-fg rounded p-1"
              aria-label="Close"
            >
              <X className="size-4" />
            </D.Close>
          )}
        </div>
        {children}
      </D.Content>
    </D.Portal>
  );
}
