"use client";

import * as D from "@radix-ui/react-dialog";
import type { CurrentUserView, LinkedTask, NavProject, NavWorkspace } from "@/lib/types";
import { Sidebar } from "./sidebar";

/** Navigation drawer for phones. Loaded the first time it opens (see app-shell.tsx). */
export default function MobileDrawer({
  open,
  onOpenChange,
  user,
  workspaces,
  shared,
  favorites,
  recents,
  attendance,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  user: CurrentUserView;
  workspaces: NavWorkspace[];
  shared: NavProject[];
  favorites: NavProject[];
  recents: LinkedTask[];
  attendance?: boolean;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="bg-fg/20 fixed inset-0 z-40 lg:hidden" />
        <D.Content className="border-border bg-bg-subtle fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] border-r lg:hidden">
          <D.Title className="sr-only">Navigation</D.Title>
          <D.Description className="sr-only">Workspaces and projects</D.Description>
          <Sidebar
            user={user}
            workspaces={workspaces}
            shared={shared}
            favorites={favorites}
            recents={recents}
            attendance={attendance}
            onNavigate={() => onOpenChange(false)}
          />
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
