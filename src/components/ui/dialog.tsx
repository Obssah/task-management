"use client";

import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";

export interface ModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  /** Action popups that need an answer cannot be closed with Escape or outside click (§8.2). */
  dismissible?: boolean;
  className?: string;
}

const ModalImpl = dynamic(() => import("./dialog-impl"), { ssr: false });

/**
 * Modal dialog. The dialog code (focus trap, scroll lock) loads the first time a modal opens,
 * so it never counts against the first-screen JavaScript budget (SPEC.md §12).
 */
export function Modal(props: ModalProps) {
  const [everOpened, setEverOpened] = useState(props.open);
  if (props.open && !everOpened) setEverOpened(true);
  return everOpened ? <ModalImpl {...props} /> : null;
}
