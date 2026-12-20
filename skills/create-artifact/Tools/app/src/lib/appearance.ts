import { useCallback, useEffect, useState } from "react";
import type { TextSize } from "../../sdk/protocol";

const STORAGE = "artifacts-text-size";
const CHANGED = "artifacts-text-size-changed";
export function textSizeValue(value: unknown): TextSize | null {
  return value === 14 || value === 16 || value === 18 || value === 20 ? value : null;
}
function storedSize(): TextSize | null {
  try { return textSizeValue(Number(localStorage.getItem(STORAGE))); }
  catch { return null; } // blocked browser storage: sizing still works for this visit
}
export function useTextSize(defaultSize: TextSize) {
  const [size, setSize] = useState(() => storedSize() ?? defaultSize);
  useEffect(() => {
    const update = (event: Event) => {
      const value = event instanceof CustomEvent ? textSizeValue(event.detail) : storedSize();
      setSize(value ?? defaultSize);
    };
    window.addEventListener(CHANGED, update); window.addEventListener("storage", update);
    return () => { window.removeEventListener(CHANGED, update); window.removeEventListener("storage", update); };
  }, [defaultSize]);
  useEffect(() => {
    // The incumbent host body uses .875rem. Preserve 14px until explicitly changed.
    document.documentElement.style.fontSize = `${size / .875}px`;
  }, [size]);
  const change = useCallback((value: TextSize) => {
    try { localStorage.setItem(STORAGE, String(value)); } catch { /* Apply without persistence when storage is blocked. */ }
    window.dispatchEvent(new CustomEvent(CHANGED, { detail: value }));
  }, []);
  return { textSize: size, changeTextSize: change };
}
