import type { EngineKeyEvent } from "@zenbu-labs/pixel";

export type PaneAction = "quit" | "copy" | "reset-zoom";

/** The action of a key that the main process handles before the page gets the key. */
export function paneAction(event: EngineKeyEvent): PaneAction | null {
  if (event.kind !== "press") return null;
  const { key, mods } = event;
  if (mods.ctrl && (key === "c" || key === "q")) return "quit";
  if (mods.ctrl && key === "0") return "reset-zoom";
  if (mods.super && key === "c") return "copy";
  return null;
}

/**
 * The page zoom for a pane that pixel started with the scale of one display (`started`), but that
 * is on a display with a different scale (`current`).
 */
export function displayZoom(started: number, current: number): number {
  const zoom = current / started;
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}
