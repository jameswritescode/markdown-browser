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

// Rex cells are 18 pixels high on a display of scale 1, with the font size that Rex starts with.
const CELL_HEIGHT = 17;

/**
 * The scale of the display that shows the terminal, from the height of a cell in pixels. mdb uses
 * it when it cannot see the display, for example on a server.
 */
export function cellDisplayScale(cellHeight: number): number {
  const scale = Math.round(cellHeight / CELL_HEIGHT);
  return scale >= 1 ? scale : 1;
}
