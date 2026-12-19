import { expect, test } from "vitest";
import { cellDisplayScale, displayZoom, paneAction } from "../src/main/pane-keys.ts";

const none = { ctrl: false, shift: false, alt: false, super: false };
const press = (key: string, mods: Partial<typeof none> = {}) =>
  paneAction({ key, kind: "press", mods: { ...none, ...mods } });

test("ctrl+0 resets the zoom of the page", () => {
  expect(press("0", { ctrl: true })).toBe("reset-zoom");
  expect(press("0")).toBeNull();
});

test("ctrl+c and ctrl+q quit, and cmd+c copies", () => {
  expect(press("c", { ctrl: true })).toBe("quit");
  expect(press("q", { ctrl: true })).toBe("quit");
  expect(press("c", { super: true })).toBe("copy");
});

test("only a key press gives an action", () => {
  expect(paneAction({ key: "0", kind: "release", mods: { ...none, ctrl: true } })).toBeNull();
  expect(paneAction({ key: "0", kind: "repeat", mods: { ...none, ctrl: true } })).toBeNull();
});

test("the zoom makes up for a pane that started with the scale of a different display", () => {
  // Started with the cursor on a 1x display, but the pane is on a 2x display.
  expect(displayZoom(1, 2)).toBe(2);
  expect(displayZoom(2, 1)).toBe(0.5);
  expect(displayZoom(2, 2)).toBe(1);
  expect(displayZoom(0, 2)).toBe(1);
  expect(displayZoom(2, Number.NaN)).toBe(1);
});

test("the height of a cell gives the scale of a display that mdb cannot see", () => {
  // Rex cells are 18 pixels high on a 1x display, and 36 on a 2x display.
  expect(cellDisplayScale(18)).toBe(1);
  expect(cellDisplayScale(36)).toBe(2);
  expect(cellDisplayScale(16)).toBe(1);
  expect(cellDisplayScale(22)).toBe(1);
  expect(cellDisplayScale(30)).toBe(2);
  expect(cellDisplayScale(54)).toBe(3);
  // A terminal that does not tell the cell size.
  expect(cellDisplayScale(0)).toBe(1);
  expect(cellDisplayScale(Number.NaN)).toBe(1);
});
