import type { KeyboardEvent } from "react";

const STOPPED_UNMODIFIED_KEYS = new Set([
  " ",
  "Space",
  "Spacebar",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "Delete",
  "Backspace",
  "Enter",
  "=",
  "-",
  "[",
  "]",
]);

export function stopCliHotkeyPropagation(e: KeyboardEvent): void {
  const mod = e.metaKey || e.ctrlKey;
  if (!mod && !e.altKey) {
    if (STOPPED_UNMODIFIED_KEYS.has(e.key) || e.key.length === 1) {
      e.stopPropagation();
    }
    return;
  }
  const target = e.target as { matches?: (selector: string) => boolean } | null;
  const inTextControl =
    typeof target?.matches === "function" && target.matches("pre, input, textarea");
  if (mod && !e.altKey && inTextControl) {
    const lower = e.key.toLowerCase();
    if (lower === "a" || lower === "c" || lower === "v" || lower === "x") {
      e.stopPropagation();
    }
  }
}

export function stopCliTabHotkeyPropagation(e: KeyboardEvent): void {
  const target = e.target as { closest?: (selector: string) => unknown } | null;
  if (typeof target?.closest === "function" && target.closest("[data-cli-tab]")) {
    stopCliHotkeyPropagation(e);
  }
}

export function stopCliInputHotkeyPropagation(e: KeyboardEvent): void {
  if (e.key !== "Escape") e.stopPropagation();
}
