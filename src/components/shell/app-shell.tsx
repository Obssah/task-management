"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import { LiveProvider } from "@/components/app/live";
import { RealtimeBridge } from "@/components/app/realtime-bridge";
import { StoreProvider } from "@/components/app/store";
import type { CurrentUserView, LinkedTask, NavProject, NavWorkspace } from "@/lib/types";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

// Loaded on first use so they never weigh on the first screen (SPEC.md §12).
const MobileDrawer = dynamic(() => import("./mobile-drawer"), { ssr: false });
const CommandPalette = dynamic(() => import("./command-palette").then((m) => m.CommandPalette), {
  ssr: false,
});

export function AppShell({
  children,
  user,
  workspaces,
  shared,
  favorites,
  recents,
  unread = 0,
  sound = false,
}: {
  children: ReactNode;
  user: CurrentUserView;
  workspaces: NavWorkspace[];
  shared: NavProject[];
  favorites: NavProject[];
  recents: LinkedTask[];
  unread?: number;
  sound?: boolean;
}) {
  const [drawer, setDrawer] = useState(false);
  const [drawerLoaded, setDrawerLoaded] = useState(false);
  const [palette, setPalette] = useState(false);
  const [paletteLoaded, setPaletteLoaded] = useState(false);
  if (drawer && !drawerLoaded) setDrawerLoaded(true);
  if (palette && !paletteLoaded) setPaletteLoaded(true);

  // Cmd/Ctrl+K opens the palette from anywhere (§3.3).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <StoreProvider>
      <LiveProvider initialUnread={unread} sound={sound}>
        <div className="flex h-dvh overflow-hidden">
          <aside className="border-border bg-bg-subtle hidden w-60 shrink-0 border-r lg:block">
            <Sidebar
              user={user}
              workspaces={workspaces}
              shared={shared}
              favorites={favorites}
              recents={recents}
            />
          </aside>
          {drawerLoaded && (
            <MobileDrawer
              open={drawer}
              onOpenChange={setDrawer}
              user={user}
              workspaces={workspaces}
              shared={shared}
              favorites={favorites}
              recents={recents}
            />
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            <Topbar user={user} onMenu={() => setDrawer(true)} onSearch={() => setPalette(true)} />
            <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
          </div>
        </div>
        <RealtimeBridge />
        {paletteLoaded && (
          <CommandPalette open={palette} onOpenChange={setPalette} workspaces={workspaces} />
        )}
      </LiveProvider>
    </StoreProvider>
  );
}
