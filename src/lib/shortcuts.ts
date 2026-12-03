/**
 * Single-key shortcuts ("C", "?") can be switched off per device (WCAG 2.1.4): speech input
 * can type letters that would otherwise fire them. Modifier shortcuts (Ctrl/Cmd+K) stay on.
 */
const KEY = "tm.single-key-shortcuts";
export const SHORTCUTS_EVENT = "tm:shortcuts";

export function singleKeyOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSingleKey(on: boolean) {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "off");
  } catch {
    // Private mode: the choice lasts for this page only.
  }
}

/** True when a plain key press should be left to whatever has focus (typing, a menu, a dialog). */
export function typingOrBusy(e: KeyboardEvent): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return true;
  const t = e.target as HTMLElement | null;
  if (t?.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]"))
    return true;
  return !!document.querySelector("[role=dialog], [role=menu]");
}
