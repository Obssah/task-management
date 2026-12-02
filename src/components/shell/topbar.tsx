"use client";

import { Bell, Menu, Monitor, Moon, Search, Sun } from "lucide-react";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Avatar, Kbd } from "@/components/ui/misc";
import { ME, notifications } from "@/lib/sample/data";
import { MiniTimer } from "./mini-timer";

function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- standard hydration guard for next-themes
  useEffect(() => setMounted(true), []);
  const order = ["light", "dark", "system"] as const;
  const current = mounted ? ((theme as (typeof order)[number]) ?? "system") : "system";
  const next = order[(order.indexOf(current) + 1) % order.length]!;
  const Icon = current === "light" ? Sun : current === "dark" ? Moon : Monitor;
  return (
    <Button
      size="icon"
      variant="ghost"
      onClick={() => setTheme(next)}
      aria-label={`Theme: ${current}. Switch to ${next}`}
    >
      <Icon />
    </Button>
  );
}

export function Topbar({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const unread = notifications.filter((n) => n.unread).length;
  return (
    <header className="border-border flex h-12 shrink-0 items-center gap-2 border-b px-2 sm:px-4">
      <Button
        size="icon"
        variant="ghost"
        className="lg:hidden"
        onClick={onMenu}
        aria-label="Open navigation"
      >
        <Menu />
      </Button>
      <button
        type="button"
        onClick={onSearch}
        aria-keyshortcuts="Control+K Meta+K"
        className="border-border bg-bg-subtle text-fg-subtle hover:border-border-strong flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border px-2.5 text-sm sm:w-80 sm:flex-none"
      >
        <Search className="size-4" aria-hidden />
        <span className="flex-1 truncate text-left">
          <span className="sm:hidden">Search</span>
          <span className="hidden sm:inline">Search tasks, projects, people</span>
        </span>
        <span className="hidden gap-0.5 sm:flex">
          <Kbd>⌘</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>
      <div className="ml-auto flex items-center gap-1">
        <MiniTimer />
        <ThemeToggle />
        <Link
          href="/inbox"
          className="text-fg-muted hover:bg-bg-hover hover:text-fg relative inline-flex size-8 items-center justify-center rounded-md"
          aria-label={`Inbox, ${unread} unread`}
        >
          <Bell className="size-4" />
          {unread > 0 && (
            <span
              className="bg-accent absolute top-1.5 right-1.5 size-2 rounded-full"
              aria-hidden
            />
          )}
        </Link>
        <Avatar userId={ME} className="ml-1" />
      </div>
    </header>
  );
}
