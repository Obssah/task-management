"use client";

import * as D from "@radix-ui/react-dialog";
import { useState, type ReactNode } from "react";
import { StoreProvider } from "@/components/app/store";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

export function AppShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <StoreProvider>
      <div className="flex h-dvh overflow-hidden">
        <aside className="border-border bg-bg-subtle hidden w-60 shrink-0 border-r lg:block">
          <Sidebar />
        </aside>
        <D.Root open={open} onOpenChange={setOpen}>
          <D.Portal>
            <D.Overlay className="bg-fg/20 fixed inset-0 z-40 lg:hidden" />
            <D.Content className="border-border bg-bg-subtle fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] border-r lg:hidden">
              <D.Title className="sr-only">Navigation</D.Title>
              <D.Description className="sr-only">Workspaces and projects</D.Description>
              <Sidebar onNavigate={() => setOpen(false)} />
            </D.Content>
          </D.Portal>
        </D.Root>
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar onMenu={() => setOpen(true)} />
          <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
        </div>
      </div>
    </StoreProvider>
  );
}
