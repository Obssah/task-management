"use client";

import { ThemeProvider } from "next-themes";
import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { TooltipProvider } from "@radix-ui/react-tooltip";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider
      attribute="data-theme"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      <TooltipProvider delayDuration={400}>
        {children}
        {/* §8.2 toasts: bottom-right, 6 s, pause on hover, max 3 visible. */}
        <Toaster
          position="bottom-right"
          duration={6000}
          visibleToasts={3}
          toastOptions={{
            className: "!bg-bg-elevated !text-fg !border-border !shadow-float !rounded-md !text-sm",
          }}
        />
      </TooltipProvider>
    </ThemeProvider>
  );
}
