// Single-key shortcuts that stay out of the way while typing; Mod+Enter works everywhere.
import { useEffect, useLayoutEffect, useRef } from "react";

export type Hotkeys = Record<string, (e: KeyboardEvent) => void>; // "j", "1", "mod+enter", "escape"

export function useHotkeys(keys: Hotkeys) {
  const ref = useRef(keys);
  useLayoutEffect(() => {
    ref.current = keys;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const el = document.activeElement;
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
      const mod = e.metaKey || e.ctrlKey;
      const name = mod && e.key === "Enter" ? "mod+enter" : e.key.toLowerCase();
      if (typing && name !== "mod+enter" && name !== "escape") return;
      if (el instanceof HTMLElement && el.closest('[role="menu"]')) return;
      // Enter belongs to the focused control, not the page-level confirmation shortcut.
      if (name === "enter" && el !== document.body && el !== document.documentElement) return;
      if (!mod && (e.altKey || e.metaKey || e.ctrlKey)) return;
      if (mod && name !== "mod+enter") return;
      const handler = ref.current[name];
      if (!handler) return;
      e.preventDefault();
      handler(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
