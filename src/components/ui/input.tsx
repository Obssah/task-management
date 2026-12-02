import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return (
      <input
        ref={ref}
        className={cn(
          "border-border-strong bg-bg-elevated text-fg placeholder:text-fg-subtle focus-visible:border-accent focus-visible:ring-accent-subtle aria-[invalid=true]:border-danger h-8 w-full rounded-md border px-2.5 text-sm focus-visible:ring-2 focus-visible:outline-none",
          className,
        )}
        {...props}
      />
    );
  },
);
