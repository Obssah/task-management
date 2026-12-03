"use client";

import { ThemeProvider } from "next-themes";
import type { ReactNode } from "react";
import { LazyToaster } from "@/lib/toast";

export function Providers({ children, nonce }: { children: ReactNode; nonce?: string }) {
  return (
    <ThemeProvider
      attribute="data-theme"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      // The theme script runs before paint; under the CSP it needs this request's nonce.
      nonce={nonce}
    >
      {children}
      {/* §8.2 toasts: bottom-right, 6 s, pause on hover, max 3 visible. */}
      <LazyToaster
        position="bottom-right"
        duration={6000}
        visibleToasts={3}
        toastOptions={{
          className: "!bg-bg-elevated !text-fg !border-border !shadow-float !rounded-md !text-sm",
        }}
      />
    </ThemeProvider>
  );
}
