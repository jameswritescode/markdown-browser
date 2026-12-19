import { expect, test } from "vitest";
import { hasDisplay } from "../src/core/display.ts";

test("a Mac has a display, and a Linux machine has one only when its environment names it", () => {
  expect(hasDisplay({}, "darwin")).toBe(true);
  expect(hasDisplay({}, "linux")).toBe(false);
  expect(hasDisplay({ DISPLAY: ":0" }, "linux")).toBe(true);
  expect(hasDisplay({ WAYLAND_DISPLAY: "wayland-0" }, "linux")).toBe(true);
});
