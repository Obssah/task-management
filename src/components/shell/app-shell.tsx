"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import { LiveProvider } from "@/components/app/live";
import { RealtimeBridge } from "@/components/app/realtime-bridge";
import { StoreProvider } from "@/components/app/store";
import { SHORTCUTS_EVENT, singleKeyOn, typingOrBusy } from "@/lib/shortcuts";
import type { CurrentUserView, LinkedTask, NavProject, NavWorkspace } from "@/lib/types";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

// Loaded on first use so they never weigh on the first screen (SPEC.md §12).
const ShortcutsDialog = dynamic(() => import("./shortcuts-dialog"), { ssr: false });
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
  attendance = false,
  unread = 0,
  sound = false,
}: {
  children: ReactNode;
  user: CurrentUserView;
  workspaces: NavWorkspace[];
  shared: NavProject[];
  favorites: NavProject[];
  recents: LinkedTask[];
  /** §15: attendance is switched on and this person has it. */
  attendance?: boolean;
  unread?: number;
  sound?: boolean;
}) {
  const [drawer, setDrawer] = useState(false);
  const [drawerLoaded, setDrawerLoaded] = useState(false);
  const [palette, setPalette] = useState(false);
  const [paletteLoaded, setPaletteLoaded] = useState(false);
  if (drawer && !drawerLoaded) setDrawerLoaded(true);
  if (palette && !paletteLoaded) setPaletteLoaded(true);
  const [keys, setKeys] = useState(false);
  const [keysLoaded, setKeysLoaded] = useState(false);
  if (keys && !keysLoaded) setKeysLoaded(true);

  // "?" lists the shortcuts; the palette's "Keyboard shortcuts" entry sends the same event.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "?" && singleKeyOn() && !typingOrBusy(e)) {
        e.preventDefault();
        setKeys(true);
      }
    };
    const onOpen = () => setKeys(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(SHORTCUTS_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(SHORTCUTS_EVENT, onOpen);
    };
  }, []);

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
        {/* WCAG 2.4.1: the first Tab stop jumps past the sidebar and top bar. */}
        <a
          href="#main"
          className="bg-bg-elevated text-fg border-border sr-only z-50 rounded-md border px-3 py-2 text-sm font-medium shadow-md focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to content
        </a>
        <div className="flex h-dvh overflow-hidden">
          <aside className="border-border bg-bg-subtle hidden w-60 shrink-0 border-r lg:block">
            <Sidebar
              user={user}
              workspaces={workspaces}
              shared={shared}
              favorites={favorites}
              recents={recents}
              attendance={attendance}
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
              attendance={attendance}
            />
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            <Topbar user={user} onMenu={() => setDrawer(true)} onSearch={() => setPalette(true)} />
            <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">
              {children}
            </main>
          </div>
        </div>
        <RealtimeBridge />
        {paletteLoaded && (
          <CommandPalette
            open={palette}
            onOpenChange={setPalette}
            workspaces={workspaces}
            attendance={attendance}
          />
        )}
        {keysLoaded && <ShortcutsDialog open={keys} onOpenChange={setKeys} />}
      </LiveProvider>
    </StoreProvider>
  );
}
